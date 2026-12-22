"""Glyph removal for text edits, true redaction, and OCR background repaint.

Every public function works on a page whose /Rotate the caller has already set
to 0 (the apply orchestrator does this per page and restores it afterwards),
so U-space, the edit geometry and PyMuPDF page coordinates are one frame.

How MuPDF decides what text a redaction removes (PyMuPDF 1.27 docs): a
character goes if its bbox has a non-empty overlap with a redaction rect. The
bbox is font-level (ascender to descender, the same box rawdict reports), so
under tight leading the boxes of adjacent lines overlap and a rect the size of
a character box also removes characters on the lines above and below. Text
removal therefore uses rects shrunk to the central band of each character box:
it still overlaps every character of the span (punctuation and descenders
included, since the box does not depend on the glyph) and nothing on the
neighbouring lines. Measured with helv, tiro, cour, Georgia, Arial, Verdana
and Arial Unicode: neighbouring lines survive with a band inset of 0.2 or more
per side at 11pt/11.5pt, and 0.3 still survives at leading equal to the font
size. 0.3 (the central 40%) leaves margin for fonts with taller boxes. The 10%
horizontal inset keeps kerned neighbours on the same line out of the rect.
The bands of a run of adjacent characters on one line are merged into one rect.

apply_redactions also deletes every link overlapping a rect, and applies every
pending Redact annotation on the page. Text edits must keep the page's links
and an existing document's unapplied redaction marks, so those are held out
of the apply by temporarily renaming their /Subtype.
"""

import unicodedata
from contextlib import contextmanager

from pdfedit_common import hex_to_rgb, load_fitz, rect, require_unrotated, warning
from pdfedit_fonts import CJK_SCRIPTS, script_of

BAND_INSET = 0.3
WIDTH_INSET = 0.1
SPAN_MATCH_OVERLAP = 0.6
_HELD_SUBTYPE = "/PdfEditHeld"


def _assert_unrotated(page):
    require_unrotated(page, "pdfedit_redact")


def _text_flags(fitz):
    # Matches doc_editor_inspect, so span text and bboxes agree with the client.
    return fitz.TEXT_PRESERVE_WHITESPACE | fitz.TEXT_MEDIABOX_CLIP


def _band(box, horizontal=True):
    """The central band of a character (or span) box: BAND_INSET off each side
    across the text direction, WIDTH_INSET off each side along it."""
    fitz = load_fitz()
    r = fitz.Rect(box)
    w, h = r.width, r.height
    if horizontal:
        return fitz.Rect(
            r.x0 + WIDTH_INSET * w, r.y0 + BAND_INSET * h, r.x1 - WIDTH_INSET * w, r.y1 - BAND_INSET * h
        )
    return fitz.Rect(
        r.x0 + BAND_INSET * w, r.y0 + WIDTH_INSET * h, r.x1 - BAND_INSET * w, r.y1 - WIDTH_INSET * h
    )


def _run_band(boxes, horizontal):
    """One removal rect for a run of adjacent characters on one line: the
    union of their bands. One rect per run instead of per character keeps
    apply_redactions fast (its cost grows with rects times characters)."""
    fitz = load_fitz()
    band = fitz.Rect()
    for box in boxes:
        band |= _band(box, horizontal)
    return band


def _is_horizontal(direction):
    return abs(direction[0]) >= abs(direction[1])


def _overlap(a, b):
    inter = a & b
    if inter.is_empty:
        return 0.0
    biggest = max(a.get_area(), b.get_area())
    return inter.get_area() / biggest if biggest > 0 else 0.0


@contextmanager
def _held_out(page, annot_types):
    """Keep annotations of these PDF_ANNOT_* types out of apply_redactions.

    MuPDF reads /Subtype when it applies, so an unknown subtype is skipped
    without reloading the page."""
    doc = page.parent
    held = []
    for xref, annot_type, _ in page.annot_xrefs():
        if annot_type in annot_types:
            held.append((xref, doc.xref_get_key(xref, "Subtype")[1]))
            doc.xref_set_key(xref, "Subtype", _HELD_SUBTYPE)
    try:
        yield
    finally:
        for xref, subtype in held:
            doc.xref_set_key(xref, "Subtype", subtype)


def _raw_lines(page):
    fitz = load_fitz()
    for block in page.get_text("rawdict", flags=_text_flags(fitz))["blocks"]:
        yield from block.get("lines", [])


def _find_span(lines, edit, used):
    """The rawdict span an edit targets: same text (strip-compared) and a bbox
    overlapping the edit's by at least SPAN_MATCH_OVERLAP of the larger box."""
    fitz = load_fitz()
    want = edit["originalText"].strip()
    if not want:
        return None
    target = rect(edit["bbox"])
    best = None
    for li, line in enumerate(lines):
        for si, span in enumerate(line["spans"]):
            if (li, si) in used:
                continue
            if "".join(c["c"] for c in span["chars"]).strip() != want:
                continue
            score = _overlap(fitz.Rect(span["bbox"]), target)
            if score >= SPAN_MATCH_OVERLAP and (best is None or score > best[0]):
                best = (score, (li, si), span, line["dir"])
    return best


def _background(page, box):
    """Median color of the border of the box grown by 2pt, rendered at 2x."""
    fitz = load_fitz()
    clip = (fitz.Rect(box) + (-2, -2, 2, 2)) & page.rect
    pix = page.get_pixmap(clip=clip, matrix=fitz.Matrix(2, 2), alpha=False, colorspace=fitz.csRGB)
    w, h = pix.width, pix.height
    border = {(x, y) for x in range(w) for y in (0, h - 1)}
    border |= {(x, y) for y in range(h) for x in (0, w - 1)}
    pixels = [pix.pixel(x, y) for x, y in border]
    median = []
    for channel in range(3):
        values = sorted(p[channel] for p in pixels)
        median.append(values[len(values) // 2] / 255)
    return tuple(median)


def apply_text_edit_removals(page, edits):
    """Remove the original glyphs of each text edit; return (found, warnings).

    found lists the edits whose span was located and removed, for the caller
    to re-insert. Images and vector graphics are left alone. For edits with
    ocr set (the span is an invisible OCR layer over a scan), the image under
    the span is then repainted with the surrounding background color so the
    old word does not show through the new text.

    Precondition: page.rotation == 0.
    """
    _assert_unrotated(page)
    fitz = load_fitz()
    lines = list(_raw_lines(page))
    used = set()
    found, warnings, bands, repaint = [], [], [], []
    for edit in edits:
        match = _find_span(lines, edit, used)
        if match is None:
            warnings.append(
                warning("SPAN_NOT_FOUND", edit.get("id"), "the original text was not found")
            )
            continue
        _, key, span, direction = match
        used.add(key)
        found.append(edit)
        band = _run_band([c["bbox"] for c in span["chars"]], _is_horizontal(direction))
        if not band.is_empty:
            bands.append(band)
        if edit.get("ocr"):
            box = fitz.Rect(span["bbox"])
            repaint.append((box, _background(page, box)))

    hold = {fitz.PDF_ANNOT_LINK, fitz.PDF_ANNOT_REDACT}
    if bands:
        with _held_out(page, hold):
            for band in bands:
                page.add_redact_annot(band, fill=False, cross_out=False)
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_NONE,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                text=fitz.PDF_REDACT_TEXT_REMOVE,
            )
    if repaint:
        with _held_out(page, hold):
            for box, color in repaint:
                page.add_redact_annot(box, fill=color, cross_out=False)
            # Text is already gone; TEXT_NONE keeps the neighbouring OCR lines,
            # whose boxes the full span box can touch.
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                text=fitz.PDF_REDACT_TEXT_NONE,
            )
    return found, warnings


_HYPHENS = {"-", "\u00ad", "\u2010"}


def _is_word_char(c):
    """Word characters for whole-word matching. CJK, Kana and Hangul are
    written without spaces, so each of their characters is its own boundary;
    combining marks belong to the word they sit on."""
    if unicodedata.category(c).startswith("M"):
        return True
    return (c.isalnum() or c == "_") and script_of(c) not in CJK_SCRIPTS


def _fold(text, case_sensitive):
    """Comparison form: NFD, plus full case folding when case does not matter.

    Folding can expand (ß to ss), so callers keep their own index map. The
    dotted capital I folds to i plus a combining dot and the dotless i stays
    apart from i; both are mapped to plain i so Turkish names match."""
    if case_sensitive:
        return unicodedata.normalize("NFD", text)
    folded = unicodedata.normalize("NFD", text.casefold())
    return folded.replace("i\u0307", "i").replace("\u0131", "i")


def _page_chars(page):
    """The page's characters in reading order, plus the line-break entries a
    hyphenated break can drop.

    Entries are (char, bbox, line id, dir). Whitespace runs collapse to one
    space and lines are joined by a synthetic space with no bbox. When a line
    ends in a hyphen after a letter, that hyphen and the following synthetic
    space are listed in `breaks`, so "confiden-" + "tial" can also be read as
    "confidential"."""
    seq = []
    breaks = set()
    for line_id, line in enumerate(_raw_lines(page)):
        if seq and not seq[-1][0].isspace():
            if (
                seq[-1][0] in _HYPHENS
                and seq[-1][1] is not None
                and len(seq) > 1
                and seq[-2][0].isalpha()
            ):
                breaks.update((len(seq) - 1, len(seq)))
            seq.append((" ", None, None, None))
        for span in line["spans"]:
            for char in span["chars"]:
                c = char["c"]
                if c.isspace():
                    if seq and seq[-1][0].isspace():
                        continue
                    c = " "
                seq.append((c, char["bbox"], line_id, line["dir"]))
    return seq, breaks


def _haystack(seq, case_sensitive, dropped):
    """The searchable string and, per position, the seq index it came from."""
    parts, owner = [], []
    for index, entry in enumerate(seq):
        if index in dropped:
            continue
        folded = _fold(entry[0], case_sensitive)
        parts.append(folded)
        owner.extend([index] * len(folded))
    return "".join(parts), owner


def _spans_of(hay, needle, whole_word):
    start = hay.find(needle)
    while start != -1:
        end = start + len(needle)
        ok = not whole_word or (
            not (_is_word_char(needle[0]) and start > 0 and _is_word_char(hay[start - 1]))
            and not (_is_word_char(needle[-1]) and end < len(hay) and _is_word_char(hay[end]))
        )
        if ok:
            yield start, end
            start = hay.find(needle, end)
        else:
            start = hay.find(needle, start + 1)


def match_ranges(text, query, case_sensitive=False, whole_word=False):
    """[(start, end)] index ranges into `text` of each non-overlapping match
    of query, with the same folding, whitespace and word-boundary rules as
    find_text (but no line breaks: the text is one line)."""
    needle = _fold(" ".join(query.split()), case_sensitive)
    if not needle:
        return []
    seq, positions = [], []
    for index, c in enumerate(text):
        if c.isspace():
            if seq and seq[-1][0] == " ":
                continue
            c = " "
        seq.append((c,))
        positions.append(index)
    hay, owner = _haystack(seq, case_sensitive, set())
    return [
        (positions[owner[start]], positions[owner[end - 1]] + 1)
        for start, end in _spans_of(hay, needle, whole_word)
    ]


def find_text(page, query, case_sensitive=False, whole_word=False):
    """Every match of query on the page, each a list of per-line groups of
    (char bbox, line dir).

    Matching is literal text, never a pattern. It ignores whitespace
    differences, runs across line breaks, uses full Unicode case folding
    unless case_sensitive, and also reads a hyphenated line break as joined
    (the hyphen is then part of the match, so it is removed too)."""
    needle = _fold(" ".join(query.split()), case_sensitive)
    if not needle:
        return []
    seq, breaks = _page_chars(page)
    found = {}
    for dropped in (set(), breaks) if breaks else (set(),):
        hay, owner = _haystack(seq, case_sensitive, dropped)
        for start, end in _spans_of(hay, needle, whole_word):
            found.setdefault((owner[start], owner[end - 1]), None)
    matches = []
    for first, last in sorted(found):
        groups = {}
        for _, bbox, line_id, direction in seq[first : last + 1]:
            if bbox is not None:
                groups.setdefault(line_id, []).append((bbox, direction))
        matches.append(list(groups.values()))
    return matches


def no_match_warnings(search_specs, hit_totals):
    """REDACT_NO_MATCH for every redactSearch entry with no hit on any of its
    pages; hit_totals is parallel to search_specs, summed over pages."""
    return [
        warning("REDACT_NO_MATCH", None, f'no text matched the redaction search "{spec["query"]}"')
        for spec, total in zip(search_specs, hit_totals)
        if total == 0
    ]


def _contrast(rgb):
    luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    return (1, 1, 1) if luminance < 0.5 else (0, 0, 0)


def _delete_overlapping(page, rects):
    """Delete annotations, form widgets and links touching any rect: their
    contents, values and URLs can carry the redacted text."""

    def touches(r):
        return any(r.intersects(x) for x in rects)

    annot_xrefs = [a.xref for a in page.annots() if touches(a.rect)]
    for xref in annot_xrefs:
        page.delete_annot(page.load_annot(xref))
    widgets = [w for w in page.widgets() if touches(w.rect)]
    for widget in widgets:
        page.delete_widget(widget)
    links = [link for link in page.get_links() if touches(link["from"])]
    for link in links:
        page.delete_link(link)
    return len(annot_xrefs) + len(widgets) + len(links)


@contextmanager
def _whole_media_box(page):
    """Widen the CropBox to the MediaBox for the duration, yielding the shift
    that turns a rect in the page's own U-space into the widened one.

    Text outside the CropBox is invisible but still in the content stream, and
    extraction (so search) only sees the CropBox, so the redaction pass must
    look at the whole MediaBox. The original CropBox is restored afterwards."""
    fitz = load_fitz()
    crop = page.cropbox
    mb = page.mediabox
    media = fitz.Rect(mb.x0, 0, mb.x1, mb.height)
    if crop == media:
        yield fitz.Point(0, 0)
        return
    page.set_cropbox(media)
    try:
        yield crop.tl - media.tl
    finally:
        page.set_cropbox(crop)


def _text_mark_bands(page, box):
    """Removal bands for the characters a text-selection mark covers (their
    centre inside the box), one per run on each line."""
    fitz = load_fitz()
    bands = []
    for line in _raw_lines(page):
        boxes = []
        for span in line["spans"]:
            for char in span["chars"]:
                r = fitz.Rect(char["bbox"])
                if box.contains((r.tl + r.br) / 2):
                    boxes.append(r)
        if boxes:
            band = _run_band(boxes, _is_horizontal(line["dir"]))
            if not band.is_empty:
                bands.append(band)
    return bands


def apply_redactions(page, redaction_objects, search_specs):
    """True redaction of the page's redaction objects and search matches.

    redaction_objects: redaction edit objects for this page (rects in the
    page's U-space, fill, overlayText, source). search_specs:
    documentOps.redactSearch entries that target this page (query,
    caseSensitive, wholeWord, fill).

    The pass runs on the whole MediaBox, so text hidden outside the CropBox is
    found and removed too. Under every redaction rect, text is removed, image
    pixels are blanked and touched vector graphics are removed. Annotations,
    widgets and links that overlap a rect are deleted. An area mark (source
    "area", the default) removes every character it touches. A text mark
    (source "text") and a search match remove exactly their own characters
    (through the central band, see the module docstring) and then paint the
    full box without removing more text, so lines around them survive.
    Unrelated pending Redact annotations on the page stay unapplied.

    Returns (rects, hits, removed): the redaction rects in the page's U-space
    (areas, then text marks, then search match boxes, one per matched line)
    for filter_redacted_edits; the match count per search spec, for
    no_match_warnings once every page is done; and how many annotations,
    widgets and links were deleted.

    Precondition: page.rotation == 0.
    """
    _assert_unrotated(page)
    fitz = load_fitz()
    with _whole_media_box(page) as shift:
        rects, hits, removed = _redact(fitz, page, redaction_objects, search_specs, shift)
    return [r - (shift.x, shift.y, shift.x, shift.y) for r in rects], hits, removed


def _redact(fitz, page, redaction_objects, search_specs, shift):
    offset = (shift.x, shift.y, shift.x, shift.y)
    areas, bands, boxes, hits = [], [], [], []
    for obj in redaction_objects:
        fill = hex_to_rgb(obj.get("fill") or "#000000")
        overlay = obj.get("overlayText") or ""
        for r in obj["rects"]:
            box = rect(r) + offset
            if obj.get("source") == "text":
                bands.extend(_text_mark_bands(page, box))
                boxes.append((box, fill, overlay))
            else:
                areas.append((box, fill, overlay))

    for spec in search_specs:
        fill = hex_to_rgb(spec.get("fill") or "#000000")
        matches = find_text(
            page,
            spec["query"],
            case_sensitive=bool(spec.get("caseSensitive")),
            whole_word=bool(spec.get("wholeWord")),
        )
        hits.append(len(matches))
        for match in matches:
            for group in match:
                box = fitz.Rect()
                for bbox, _ in group:
                    box |= fitz.Rect(bbox)
                band = _run_band([b for b, _ in group], _is_horizontal(group[0][1]))
                if not band.is_empty:
                    bands.append(band)
                boxes.append((box, fill, ""))

    rects = [r for r, _, _ in areas] + [b for b, _, _ in boxes]
    if not rects:
        return [], hits, 0
    removed = _delete_overlapping(page, rects)

    def mark(box, fill, overlay):
        page.add_redact_annot(
            box,
            text=overlay or None,
            fontsize=max(4, min(11, box.height * 0.8)),
            fill=fill,
            text_color=_contrast(fill),
            cross_out=False,
        )

    with _held_out(page, {fitz.PDF_ANNOT_REDACT}):
        for r, fill, overlay in areas:
            mark(r, fill, overlay)
        for band in bands:
            page.add_redact_annot(band, fill=False, cross_out=False)
        page.apply_redactions(
            images=fitz.PDF_REDACT_IMAGE_PIXELS,
            graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
            text=fitz.PDF_REDACT_TEXT_REMOVE,
        )
        if boxes:
            for box, fill, overlay in boxes:
                mark(box, fill, overlay)
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                text=fitz.PDF_REDACT_TEXT_NONE,
            )
    return rects, hits, removed


def filter_redacted_edits(edits, rects):
    """Split text edits into (kept, warnings): an edit whose glyph band
    overlaps a redaction rect is dropped with TEXT_EDIT_REDACTED, so new text
    is never written over a redaction."""
    kept, warnings = [], []
    for edit in edits:
        band = _band(rect(edit["bbox"]), _is_horizontal(edit.get("dir") or (1, 0)))
        if any(band.intersects(r) for r in rects):
            warnings.append(
                warning("TEXT_EDIT_REDACTED", edit.get("id"), "the edited text is under a redaction")
            )
        else:
            kept.append(edit)
    return kept, warnings
