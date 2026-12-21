"""Write the replacement text of span edits, and expand replace-all into span edits.

insert_text_edits runs after pdfedit_redact.apply_text_edit_removals has taken
the original glyphs out, on the edits that were found and not redacted. Like
pdfedit_redact it needs the page at rotation 0, so the edit geometry (U-space
at rotation 0) and PyMuPDF page coordinates are one frame.

Text that needs shaping (Arabic, Hebrew, Indic, Thai) goes through
insert_htmlbox, whose Story layout runs HarfBuzz and the bidi algorithm.
insert_text writes code points one glyph each, which is right for everything
else and keeps the baseline exact.
"""

import html
import math
import unicodedata

from doc_editor_inspect import font_entries, is_invisible, match_font, trace_boxes
from pdfedit_common import (
    hex_to_rgb,
    int_to_hex,
    load_fitz,
    point,
    point_dict,
    rect,
    rect_dict,
    warning,
)
from pdfedit_fonts import has_all_glyphs, needs_shaping
from pdfedit_redact import match_ranges

# PyMuPDF span flags (TEXT_FONT_*).
FLAG_ITALIC = 2
FLAG_SERIF = 4
FLAG_MONO = 8
FLAG_BOLD = 16

_BASE14 = {
    "helv": ("sans-serif", False, False),
    "hebo": ("sans-serif", True, False),
    "heit": ("sans-serif", False, True),
    "hebi": ("sans-serif", True, True),
    "tiro": ("serif", False, False),
    "tibo": ("serif", True, False),
    "tiit": ("serif", False, True),
    "tibi": ("serif", True, True),
    "cour": ("monospace", False, False),
    "cobo": ("monospace", True, False),
    "coit": ("monospace", False, True),
    "cobi": ("monospace", True, True),
}
_HORIZONTAL_EPS = 1e-3


def _assert_unrotated(page):
    assert page.rotation == 0, "pdfedit_text needs the page at rotation 0"


def _fallback_family(flags):
    if flags & FLAG_MONO:
        return "noto-sans-mono"
    if flags & FLAG_SERIF:
        return "noto-serif"
    return "noto-sans"


def _style(edit):
    """(bold, italic): the edit's choice, plus the original span's flags when
    the original font is kept or stood in for."""
    spec = edit["font"]
    bold, italic = bool(spec.get("bold")), bool(spec.get("italic"))
    if spec["family"] == "original":
        flags = int(edit["originalFont"].get("flags") or 0)
        bold = bold or bool(flags & FLAG_BOLD)
        italic = italic or bool(flags & FLAG_ITALIC)
    return bold, italic


def _original_font(doc, edit, text):
    """(fitz.Font, buffer) for the span's embedded font when it can draw
    `text`, else None. Type3 and non-embedded fonts cannot be reused."""
    xref = edit["originalFont"].get("xref")
    if xref is None:
        return None
    fitz = load_fitz()
    try:
        _, ext, subtype, buffer = doc.extract_font(xref)
        if ext == "n/a" or not buffer or subtype == "Type3":
            return None
        font = fitz.Font(fontbuffer=buffer)
    except Exception:  # noqa: BLE001
        return None
    return (font, buffer) if has_all_glyphs(font, text) else None


class _PageFonts:
    """Registers each font once per page and hands back its resource name."""

    def __init__(self, page):
        self.page = page
        self.names = set()

    def register(self, name, buffer=None, file=None):
        if name in _BASE14 or name in self.names:
            return name
        if file:
            self.page.insert_font(fontname=name, fontfile=file)
        else:
            self.page.insert_font(fontname=name, fontbuffer=buffer)
        self.names.add(name)
        return name


def _runs(edit, text, fonts, doc, warnings):
    """[(run_text, fitz.Font, resource name, buffer, file)] covering `text`.

    The original font is used for the whole text when it has every glyph.
    Otherwise the text is segmented over the catalog font (the one named by
    the edit, or for "original" the catalog font of the same class)."""
    family = edit["font"]["family"]
    bold, italic = _style(edit)
    if family == "original":
        original = _original_font(doc, edit, text)
        if original is not None:
            font, buffer = original
            return [(text, font, f"E{edit['originalFont']['xref']}", buffer, None)]
        warnings.append(
            warning(
                "FONT_FALLBACK",
                edit.get("id"),
                f'the original font "{edit["originalFont"].get("name", "")}" cannot draw the new '
                "text; a similar font was used",
            )
        )
        family = _fallback_family(int(edit["originalFont"].get("flags") or 0))
    runs = []
    for run_text, key in fonts.segment(text, family, bold, italic):
        font, insert_name, file, builtin = fonts.font_by_key(key)
        if file is None and insert_name not in _BASE14:
            # PyMuPDF's built-in CJK face: embedded from its buffer.
            runs.append((run_text, font, "pe" + insert_name, font.buffer, None))
        elif file is None:
            runs.append((run_text, font, builtin, None, None))
        else:
            runs.append((run_text, font, insert_name, None, file))
    return runs


def _direction(edit):
    dx, dy = (float(v) for v in (edit.get("dir") or (1, 0)))
    length = math.hypot(dx, dy)
    return (1.0, 0.0) if length == 0 else (dx / length, dy / length)


def _is_horizontal(direction):
    return abs(direction[1]) < _HORIZONTAL_EPS and direction[0] > 0


def _insert_plain(page, edit, runs, page_fonts):
    fitz = load_fitz()
    size = float(edit["size"])
    color = hex_to_rgb(edit["color"])
    dx, dy = _direction(edit)
    origin = point(edit["origin"])
    # morph matrices act in PDF space (y up), so the y-down direction is
    # mirrored here: this maps the text's x axis onto (dx, dy) on the page.
    morph_matrix = None if _is_horizontal((dx, dy)) else fitz.Matrix(dx, -dy, dy, dx, 0, 0)
    at = fitz.Point(origin)
    for run_text, font, name, buffer, file in runs:
        resource = page_fonts.register(name, buffer=buffer, file=file)
        page.insert_text(
            at,
            run_text,
            fontsize=size,
            fontname=resource,
            color=color,
            morph=None if morph_matrix is None else (fitz.Point(at), morph_matrix),
        )
        advance = font.text_length(run_text, fontsize=size)
        at = fitz.Point(at.x + dx * advance, at.y + dy * advance)


def _is_rtl(text):
    for c in text:
        kind = unicodedata.bidirectional(c)
        if kind in ("R", "AL"):
            return True
        if kind == "L":
            return False
    return False


def _story_source(runs, size, color, rtl):
    """(html, css, archive) laying the runs out on one unwrapped line."""
    fitz = load_fitz()
    archive = fitz.Archive()
    faces, parts, seen = [], [], set()
    for run_text, _font, name, buffer, file in runs:
        if name in _BASE14:
            family, bold, italic = _BASE14[name]
            style = f"font-family: {family};"
            style += " font-weight: bold;" if bold else " font-weight: normal;"
            style += " font-style: italic;" if italic else " font-style: normal;"
        else:
            member = f"{name}.font"
            if name not in seen:
                archive.add((file if file else buffer, member))
                faces.append(f"@font-face {{font-family: {name}; src: url({member});}}")
                seen.add(name)
            style = f"font-family: {name}; font-weight: normal; font-style: normal;"
        parts.append(f'<span style="{style}">{html.escape(run_text)}</span>')
    direction = ' dir="rtl"' if rtl else ""
    source = f"<body{direction}><p>{''.join(parts)}</p></body>"
    r, g, b = (round(v * 255) for v in color)
    css = "\n".join(faces) + (
        f"\n* {{margin: 0; padding: 0;}}"
        f"\nbody {{font-size: {size}px; line-height: 1.2; white-space: pre;"
        f" color: rgb({r}, {g}, {b});}}"
    )
    return source, css, archive


def _laid_out_line(page_rect, source, css, archive):
    """Lay the story out on a scratch page; return (doc, union bbox, baseline y),
    or None when nothing visible came out.

    The scratch page is wide enough for the line at full size; scale_low=0 is
    only a guard so an unexpectedly wide line shrinks instead of vanishing
    (with scale_low=1, a story that does not fit is not written at all)."""
    fitz = load_fitz()
    scratch = fitz.open()
    sp = scratch.new_page(width=page_rect.width, height=page_rect.height)
    sp.insert_htmlbox(sp.rect, source, css=css, archive=archive, scale_low=0)
    box, baseline = fitz.Rect(), None
    for block in sp.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                if not span["text"].strip():
                    continue
                box |= fitz.Rect(span["bbox"])
                if baseline is None:
                    baseline = span["origin"][1]
    if baseline is None or box.is_empty:
        scratch.close()
        return None
    return scratch, box, baseline


def _line_extent(edit, direction):
    """How far the original span reaches past its origin along its direction."""
    box, origin = rect(edit["bbox"]), point(edit["origin"])
    dx, dy = direction
    corners = (box.tl, box.tr, box.bl, box.br)
    return max(0.0, max((c.x - origin.x) * dx + (c.y - origin.y) * dy for c in corners))


def _insert_shaped(page, edit, runs):
    """Shaped text: laid out by a Story on a scratch page, then placed so its
    baseline start (or end, right to left) sits on the edit's line."""
    fitz = load_fitz()
    text = "".join(r[0] for r in runs)
    size = float(edit["size"])
    rtl = _is_rtl(text)
    source, css, archive = _story_source(runs, size, hex_to_rgb(edit["color"]), rtl)
    width = size * (len(text) + 4) * 2 + 100
    laid = _laid_out_line(fitz.Rect(0, 0, width, size * 4), source, css, archive)
    if laid is None:
        return
    scratch, box, baseline = laid
    direction = _direction(edit)
    dx, dy = direction
    origin = point(edit["origin"])
    if rtl:
        reach = _line_extent(edit, direction)
        anchor_page = fitz.Point(origin.x + dx * reach, origin.y + dy * reach)
        anchor_src = fitz.Point(box.x1, baseline)
    else:
        anchor_page = origin
        anchor_src = fitz.Point(box.x0, baseline)
    try:
        if _is_horizontal(direction):
            shift = anchor_page - anchor_src
            page.insert_htmlbox(
                scratch[0].rect + (shift.x, shift.y, shift.x, shift.y),
                source,
                css=css,
                archive=archive,
                scale_low=0,
            )
            return
        # A rotated line: show the laid-out line as a form XObject turned onto
        # the edit's direction. show_pdf_page turns its content so that the x
        # axis points at (cos a, -sin a) and centers it in the target rect,
        # which is sized to the turned clip so the scale stays 1.
        clip = box + (-1, -1, 1, 1)
        angle = math.degrees(math.atan2(-dy, dx))
        center = (clip.tl + clip.br) / 2
        vx, vy = anchor_src.x - center.x, anchor_src.y - center.y
        turned = fitz.Point(dx * vx - dy * vy, dy * vx + dx * vy)
        target_center = anchor_page - turned
        half_w = (abs(dx) * clip.width + abs(dy) * clip.height) / 2
        half_h = (abs(dy) * clip.width + abs(dx) * clip.height) / 2
        target = fitz.Rect(
            target_center.x - half_w,
            target_center.y - half_h,
            target_center.x + half_w,
            target_center.y + half_h,
        )
        page.show_pdf_page(target, scratch, 0, clip=clip, rotate=angle)
    finally:
        scratch.close()


def insert_text_edits(page, edits, fonts, warnings):
    """Write each edit's new text where its original span was.

    fonts is a pdfedit_fonts.FontResolver; warnings is appended to
    (FONT_FALLBACK when the original font cannot be reused). Empty text means the span was only
    removed. Returns the number of edits written.

    Precondition: page.rotation == 0.
    """
    _assert_unrotated(page)
    page_fonts = _PageFonts(page)
    written = 0
    for edit in edits:
        text = edit.get("text") or ""
        if not text.strip():
            continue
        runs = _runs(edit, text, fonts, page.parent, warnings)
        if needs_shaping(text):
            _insert_shaped(page, edit, runs)
        else:
            _insert_plain(page, edit, runs, page_fonts)
        written += 1
    return written


def _page_lines(page):
    """Lines of the page as inspect reports them: [(dir, [span dict])]."""
    fitz = load_fitz()
    flags = fitz.TEXT_PRESERVE_WHITESPACE | fitz.TEXT_MEDIABOX_CLIP
    for block in page.get_text("dict", flags=flags)["blocks"]:
        if block.get("type") != 0:
            continue
        for line in block["lines"]:
            spans = [s for s in line["spans"] if s["text"]]
            if spans:
                yield line["dir"], spans


def _apply_spec(texts, spec):
    """Apply one replace spec to a line's span texts in place; return the
    count of matches that cross a span boundary (left untouched)."""
    line = "".join(texts)
    starts = []
    offset = 0
    for t in texts:
        starts.append(offset)
        offset += len(t)
    skipped = 0
    edits_by_span = {}
    for start, end in match_ranges(
        line,
        spec["find"],
        case_sensitive=bool(spec.get("caseSensitive")),
        whole_word=bool(spec.get("wholeWord")),
    ):
        index = max(i for i, s in enumerate(starts) if s <= start)
        if end > starts[index] + len(texts[index]):
            skipped += 1
            continue
        edits_by_span.setdefault(index, []).append((start - starts[index], end - starts[index]))
    replacement = spec.get("replace") or ""
    for index, ranges in edits_by_span.items():
        t = texts[index]
        for a, b in reversed(ranges):
            t = t[:a] + replacement + t[b:]
        texts[index] = t
    return skipped


def _span_edit(edit_id, page_id, span, direction, new_text, fonts, invisible, visible):
    fitz = load_fitz()
    xref, _ = match_font(fonts, span["font"])
    flags = int(span["flags"])
    bbox = span["bbox"]
    return {
        "id": edit_id,
        "pageId": page_id,
        "type": "textEdit",
        "bbox": rect_dict(fitz.Rect(bbox)),
        "origin": point_dict(fitz.Point(span["origin"])),
        "dir": [float(direction[0]), float(direction[1])],
        "originalText": span["text"],
        "text": new_text,
        "font": {"family": "original", "bold": False, "italic": False},
        "originalFont": {"name": span["font"], "xref": xref, "flags": flags},
        "size": float(span["size"]),
        "color": int_to_hex(span["color"]),
        "ocr": is_invisible(bbox, invisible, visible),
    }


def expand_replace_all(doc, page_map, replace_specs):
    """Turn documentOps.replaceAll into textEdit dicts, one per changed span.

    Works on the built document's current text (get_text("dict") with each
    page at rotation 0, restored afterwards), so the edits match what
    pdfedit_redact will look for. Specs apply in order, each on the result of
    the ones before. Matching follows the redaction search (pdfedit_redact):
    literal text, full case folding unless caseSensitive, whole words when
    wholeWord, whitespace runs equal. A match is looked for within one line;
    a match that crosses two spans of a line is not replaced and is counted.

    Returns (edits, replace_skipped).
    """
    if not replace_specs:
        return [], 0
    edits, skipped = [], 0
    for page_id, index in sorted(page_map.items(), key=lambda item: item[1]):
        page = doc[index]
        rotation = page.rotation
        if rotation:
            page.set_rotation(0)
        try:
            fonts = font_entries(page)
            invisible, visible = trace_boxes(page)
            for direction, spans in _page_lines(page):
                texts = [s["text"] for s in spans]
                for spec in replace_specs:
                    skipped += _apply_spec(texts, spec)
                for span, new_text in zip(spans, texts):
                    if new_text == span["text"]:
                        continue
                    edits.append(
                        _span_edit(
                            f"replace-all-{len(edits) + 1}",
                            page_id,
                            span,
                            direction,
                            new_text,
                            fonts,
                            invisible,
                            visible,
                        )
                    )
        finally:
            if rotation:
                page.set_rotation(rotation)
    return edits, skipped
