"""Remove redaction search terms from everything that is not page content.

apply_redactions removes a term from what the pages draw. The same term can
also sit in annotation text, link URIs, form values, bookmarks, attachments
and the document metadata, all of which survive in the saved file and are
one click (or one `strings` call) away. redact_terms runs after every other
step that can write those, so a value filled or carried in the same save is
covered too, and removes the term from each of them:

- annotations: /Contents, /T, /Subj lose the matched text and /RC (rich
  text) is dropped when it contains the term; an annotation whose appearance
  shows the term (FreeText, Stamp...) or whose embedded file carries it is
  deleted with its replies, since its appearance cannot be edited safely;
- links whose URI or file target contains the term are deleted;
- form fields whose value contains the term are cleared (the value is the
  sensitive datum, so nothing of it is kept) and redrawn; /DV and /TU lose the
  matched text and matching choice options are dropped;
- bookmark titles, Info dictionary strings and XMP text lose the matched text;
- attachments whose name, description or content (UTF-8 or UTF-16) contain the
  term are deleted.

Matching uses the redaction search rules (match_ranges: case folding, whole
word, whitespace runs). Removing a match cuts it out of the string.
"""

import re

from pdfedit_common import load_fitz, warning
from pdfedit_redact import match_ranges

_TEXT_KEYS = ("Contents", "T", "Subj")
_XMP_TAG = re.compile(r"(<[^>]*>)")
_XMP_ATTR = re.compile(r"""(=\s*)(["'])(.*?)\2""", re.S)


class _Terms:
    def __init__(self, specs):
        self.specs = [s for s in specs if " ".join(str(s.get("query", "")).split())]

    def _ranges(self, spec, text):
        return match_ranges(
            text,
            spec["query"],
            case_sensitive=bool(spec.get("caseSensitive")),
            whole_word=bool(spec.get("wholeWord")),
        )

    def found_in(self, text):
        return bool(text) and any(self._ranges(spec, text) for spec in self.specs)

    def cut(self, text):
        """text without any match, or None when nothing matched."""
        if not text:
            return None
        changed = False
        for spec in self.specs:
            for start, end in reversed(self._ranges(spec, text)):
                text = text[:start] + text[end:]
                changed = True
        return text if changed else None

    def found_in_bytes(self, data):
        if not data:
            return False
        for codec in ("utf-8", "utf-16-le", "utf-16-be", "latin-1"):
            if self.found_in(data.decode(codec, errors="ignore").replace("\x00", "")):
                return True
        return False


def _string(doc, xref, key):
    kind, value = doc.xref_get_key(xref, key)
    return value if kind == "string" else None


def _cut_key(doc, xref, key, terms):
    cut = terms.cut(_string(doc, xref, key))
    if cut is None:
        return False
    doc.xref_set_key(xref, key, load_fitz().get_pdf_str(cut))
    return True


def _rich_text_plain(value):
    return re.sub(r"<[^>]*>", "", value or "")


def _descendants(doc, page, xref):
    """xref and every annotation on the page that replies to it, directly or
    through a chain."""
    out = {xref}
    grew = True
    while grew:
        grew = False
        for child, _, _ in page.annot_xrefs():
            kind, value = doc.xref_get_key(child, "IRT")
            if child not in out and kind == "xref" and int(value.split()[0]) in out:
                out.add(child)
                grew = True
    return out


def _delete_annots(page, xrefs):
    # Deleting an annotation also deletes its popup (and PyMuPDF may take its
    # replies along), so each xref is checked against the page first.
    for xref in xrefs:
        if xref in {x for x, _, _ in page.annot_xrefs()}:
            page.delete_annot(page.load_annot(xref))


def _shows_term(fitz, page, xref, terms):
    """True when the annotation's appearance or embedded file carries a term."""
    annot = page.load_annot(xref)
    if annot is None:
        return False
    try:
        if terms.found_in(annot.get_text()):
            return True
    except Exception:  # noqa: BLE001
        pass
    if annot.type[0] == fitz.PDF_ANNOT_FILE_ATTACHMENT:
        try:
            info = annot.file_info
            if any(terms.found_in(str(info.get(k) or "")) for k in ("filename", "description")):
                return True
            return terms.found_in_bytes(annot.get_file())
        except Exception:  # noqa: BLE001
            return False
    return False


def _redact_annots(fitz, doc, page, terms):
    """Returns how many annotations were deleted or changed."""
    count = 0
    skip = {fitz.PDF_ANNOT_WIDGET, fitz.PDF_ANNOT_LINK, fitz.PDF_ANNOT_POPUP}
    entries = [(x, t) for x, t, _ in page.annot_xrefs() if t not in skip]
    doomed = set()
    for xref, _ in entries:
        if xref not in doomed and _shows_term(fitz, page, xref, terms):
            doomed |= _descendants(doc, page, xref)
    if doomed:
        count += len(doomed)
        _delete_annots(page, sorted(doomed))
    for xref, _ in entries:
        if xref in doomed:
            continue
        changed = False
        for key in _TEXT_KEYS:
            changed |= _cut_key(doc, xref, key, terms)
        rich = _string(doc, xref, "RC")
        if rich is not None and terms.found_in(_rich_text_plain(rich)):
            doc.xref_set_key(xref, "RC", "null")
            changed = True
        count += changed
    return count


def _redact_links(page, terms):
    doomed = [
        link
        for link in page.get_links()
        if terms.found_in(link.get("uri") or "") or terms.found_in(link.get("file") or "")
    ]
    for link in doomed:
        page.delete_link(link)
    return len(doomed)


def _redact_widgets(doc, page, terms):
    count = 0
    for widget in list(page.widgets()):
        changed = False
        options = widget.choice_values
        if options:
            kept = [
                o
                for o in options
                if not any(
                    terms.found_in(str(part))
                    for part in (o if isinstance(o, (list, tuple)) else [o])
                )
            ]
            if len(kept) != len(options):
                widget.choice_values = kept
                widget.update()
                changed = True
        value = widget.field_value
        values = value if isinstance(value, list) else [value]
        if any(isinstance(v, str) and terms.found_in(v) for v in values):
            _clear_value(doc, widget.xref, "[]" if isinstance(value, list) else "()")
            changed = True
        for key in ("DV", "TU"):
            changed |= _cut_key(doc, widget.xref, key, terms)
        if changed:
            # A fresh Widget reads the cleared /V; the old object would write
            # its cached value back (and treats "" as "no change").
            fresh = next((w for w in page.widgets() if w.xref == widget.xref), None)
            if fresh is not None:
                fresh.update()
            count += 1
    return count


def _clear_value(doc, xref, empty):
    """Set /V to empty on the widget and every parent field that holds one."""
    seen = set()
    while xref and xref not in seen:
        seen.add(xref)
        if doc.xref_get_key(xref, "V")[0] != "null":
            doc.xref_set_key(xref, "V", empty)
        kind, value = doc.xref_get_key(xref, "Parent")
        xref = int(value.split()[0]) if kind == "xref" else None


def _outline_items(doc):
    kind, value = doc.xref_get_key(doc.pdf_catalog(), "Outlines")
    if kind != "xref":
        return
    stack = []
    first = doc.xref_get_key(int(value.split()[0]), "First")
    if first[0] == "xref":
        stack.append(int(first[1].split()[0]))
    seen = set()
    while stack:
        xref = stack.pop()
        if xref in seen:
            continue
        seen.add(xref)
        yield xref
        for key in ("First", "Next"):
            kind, value = doc.xref_get_key(xref, key)
            if kind == "xref":
                stack.append(int(value.split()[0]))


def _redact_outline(doc, terms):
    return sum(_cut_key(doc, xref, "Title", terms) for xref in _outline_items(doc))


def _redact_attachments(doc, terms):
    doomed = []
    for name in doc.embfile_names():
        info = doc.embfile_info(name)
        labels = [name] + [str(info.get(k) or "") for k in ("filename", "ufilename", "description")]
        if any(terms.found_in(label) for label in labels) or terms.found_in_bytes(
            doc.embfile_get(name)
        ):
            doomed.append(name)
    for name in doomed:
        doc.embfile_del(name)
    return len(doomed)


def _redact_info(doc, terms):
    kind, value = doc.xref_get_key(-1, "Info")
    if kind != "xref":
        return 0
    info = int(value.split()[0])
    return sum(_cut_key(doc, info, key, terms) for key in doc.xref_get_keys(info))


def _redact_xmp(doc, terms):
    """Cut terms from XMP text and attribute values; drop the packet when a
    term survives in markup (a tag or attribute name)."""
    xmp = doc.get_xml_metadata()
    if not terms.found_in(xmp):
        return 0

    def attr(match):
        cut = terms.cut(match.group(3))
        return match.group(0) if cut is None else f"{match.group(1)}{match.group(2)}{cut}{match.group(2)}"

    parts = []
    for part in _XMP_TAG.split(xmp):
        if part.startswith("<"):
            parts.append(_XMP_ATTR.sub(attr, part))
        else:
            cut = terms.cut(part)
            parts.append(part if cut is None else cut)
    cleaned = "".join(parts)
    if terms.found_in(cleaned):
        doc.del_xml_metadata()
    else:
        doc.set_xml_metadata(cleaned)
    return 1


def redact_terms(doc, search_specs, pages_for_spec, removed_on_pages=0):
    """Remove every redactSearch term from annotations, links, fields,
    bookmarks, attachments and metadata.

    pages_for_spec(spec) gives the output page indices a spec covers; the
    document-level places are always cleaned, whatever pages a spec names.
    Returns warnings: REDACT_REMOVED_ANNOT with the count of annotations,
    links and fields deleted or changed here plus removed_on_pages (the ones
    apply_redactions deleted), and REDACT_SCRUBBED_DOCUMENT with the bookmark,
    attachment and metadata counts.
    """
    fitz = load_fitz()
    all_terms = _Terms(search_specs)
    annots = removed_on_pages
    if all_terms.specs:
        by_page = {}
        for spec in all_terms.specs:
            for index in pages_for_spec(spec):
                by_page.setdefault(index, []).append(spec)
        for index, specs in sorted(by_page.items()):
            page = doc[index]
            terms = _Terms(specs)
            annots += _redact_annots(fitz, doc, page, terms)
            annots += _redact_links(page, terms)
            annots += _redact_widgets(doc, page, terms)
    bookmarks = attachments = metadata = 0
    if all_terms.specs:
        bookmarks = _redact_outline(doc, all_terms)
        attachments = _redact_attachments(doc, all_terms)
        metadata = _redact_info(doc, all_terms) + _redact_xmp(doc, all_terms)
    warnings = []
    if annots:
        warnings.append(
            warning(
                "REDACT_REMOVED_ANNOT",
                None,
                f"redaction deleted or changed {annots} annotations, links or form fields",
            )
        )
    if bookmarks or attachments or metadata:
        warnings.append(
            warning(
                "REDACT_SCRUBBED_DOCUMENT",
                None,
                f"redaction changed {bookmarks} bookmarks, {attachments} attachments and "
                f"{metadata} metadata entries",
            )
        )
    return warnings
