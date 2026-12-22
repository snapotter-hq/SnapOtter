"""Carry document-level structures of the base PDF into the built output.

build_document assembles a new PDF page by page with insert_pdf, which copies
pages and their resources but nothing that hangs off the catalog or the
trailer. The apply step uses these helpers so that what the edit document
leaves untouched (null in the contract) survives a save.

Carried: the Info dictionary (every key), XMP, /Lang, /ViewerPreferences,
/PageMode, /PageLayout, /OCProperties (layers), the outline, page labels and
embedded files; and internal links that insert_pdf drops (links to a page
copied by a different insert_pdf call, and every link to a named destination).

Not carried (PyMuPDF has no way to set them, or they cannot stay valid):
/PageMode when the output has embedded files (PyMuPDF's save then always
writes /UseAttachments);
embedded files keep name, file names and description but get new dates and
lose a portable collection (/Collection); the structure tree (TAGS_STALE);
document JavaScript and /OpenAction; named destinations themselves (links and
bookmarks that use them are rewritten to explicit destinations).

Raw PDF objects are copied as text. Any reference inside a copied value is
either remapped (pages, layers) or inlined from the base document, never
copied as a number, because object numbers differ between the two files.
"""

import re

from pdfedit_common import load_fitz

_REF = re.compile(r"(\d+)\s+0\s+R")
_DEST = re.compile(r"\s*\[\s*(\d+)\s+0\s+R(.*)\]\s*$", re.S)
_CATALOG_KEYS = ("Lang", "ViewerPreferences", "PageMode", "PageLayout")
_MAX_INLINE_DEPTH = 8


def _inline(doc, text, depth=0, replace=None):
    """text with every "N 0 R" replaced by replace(N) when that returns a
    string, else by the inlined object (streams and over-deep chains become
    null)."""

    def sub(match):
        xref = int(match.group(1))
        if replace is not None:
            mapped = replace(xref)
            if mapped is not None:
                return mapped
        if depth >= _MAX_INLINE_DEPTH or xref >= doc.xref_length() or doc.xref_is_stream(xref):
            return "null"
        return _inline(doc, doc.xref_object(xref, compressed=True), depth + 1, replace)

    return _REF.sub(sub, text)


def _value_text(fitz, doc, kind, value):
    """PDF syntax for a value read with xref_get_key, references inlined."""
    if kind == "string":
        return fitz.get_pdf_str(value)
    if kind == "xref":
        return _inline(doc, value)
    if kind in ("dict", "array"):
        return _inline(doc, value)
    return value


def _info_xref(doc):
    kind, value = doc.xref_get_key(-1, "Info")
    return int(value.split()[0]) if kind == "xref" else None


def carry_info(base, out):
    """Copy every key of the base Info dictionary."""
    fitz = load_fitz()
    source = _info_xref(base)
    if source is None:
        return
    target = _info_xref(out)
    if target is None:
        target = out.get_new_xref()
        out.update_object(target, "<<>>")
        out.xref_set_key(-1, "Info", f"{target} 0 R")
    for key in base.xref_get_keys(source):
        kind, value = base.xref_get_key(source, key)
        if kind != "null":
            out.xref_set_key(target, key, _value_text(fitz, base, kind, value))


def carry_xmp(base, out):
    xmp = base.get_xml_metadata()
    if xmp:
        out.set_xml_metadata(xmp)


def carry_catalog_keys(base, out):
    """/Lang, /ViewerPreferences, /PageMode, /PageLayout."""
    fitz = load_fitz()
    source, target = base.pdf_catalog(), out.pdf_catalog()
    for key in _CATALOG_KEYS:
        kind, value = base.xref_get_key(source, key)
        if kind != "null":
            out.xref_set_key(target, key, _value_text(fitz, base, kind, value))


def _ocgs(doc):
    """(xref, name) of every optional content group object, in xref order."""
    found = []
    for xref in range(1, doc.xref_length()):
        if doc.xref_get_key(xref, "Type") == ("name", "/OCG"):
            found.append((xref, doc.xref_get_key(xref, "Name")[1]))
    return found


def carry_layers(base, out):
    """Rebuild /OCProperties for the layer objects insert_pdf copied with the
    page resources.

    The copies are matched to the base layers by /Name, in xref order when
    names repeat; a duplicated page has its own copies, and all of them are
    listed wherever the base lists the original. Layers whose pages were all
    removed are left out of the configuration."""
    catalog = base.pdf_catalog()
    kind, value = base.xref_get_key(catalog, "OCProperties")
    if kind == "null" or out.xref_get_key(out.pdf_catalog(), "OCProperties")[0] != "null":
        return
    if kind == "xref":
        value = base.xref_object(int(value.split()[0]), compressed=True)
    base_layers = _ocgs(base)
    by_name = {}
    for xref, name in base_layers:
        by_name.setdefault(name, []).append(xref)
    copies = {xref: [] for xref, _ in base_layers}
    for out_xref, name in _ocgs(out):
        originals = by_name.get(name)
        if originals:
            seen = sum(len(copies[x]) for x in originals)
            copies[originals[seen % len(originals)]].append(out_xref)
    if not any(copies.values()):
        return

    def remap(xref):
        if xref in copies:
            return " ".join(f"{x} 0 R" for x in copies[xref])
        return None

    out.xref_set_key(out.pdf_catalog(), "OCProperties", _inline(base, value, replace=remap))


def _page_indexes(doc):
    return {doc[i].xref: i for i in range(doc.page_count)}


def _named_dest(doc, kind, name):
    """The explicit destination array behind a named destination, as text."""
    fitz = load_fitz()
    m = fitz.mupdf
    needle = m.pdf_new_name(name.lstrip("/")) if kind == "name" else m.pdf_new_text_string(name)
    dest = m.pdf_lookup_dest(fitz._as_pdf_document(doc), needle)
    if dest.pdf_is_dict():
        dest = m.pdf_dict_get(dest, m.pdf_new_name("D"))
    if not dest.pdf_is_array():
        return None
    return fitz.JM_UnicodeFromBuffer(fitz.JM_object_to_buffer(dest, 1, 0))


def dest_target(doc, xref, page_indexes):
    """(page index, text after the page reference) of the explicit or named
    GoTo destination of an outline item or link annotation, or None."""
    kind, value = doc.xref_get_key(xref, "Dest")
    if kind == "null":
        if doc.xref_get_key(xref, "A/S") != ("name", "/GoTo"):
            return None
        kind, value = doc.xref_get_key(xref, "A/D")
    if kind == "xref":
        value = doc.xref_object(int(value.split()[0]), compressed=True)
        kind = "array"
    if kind in ("string", "name"):
        value = _named_dest(doc, kind, value)
        kind = "array" if value else "null"
    if kind != "array":
        return None
    match = _DEST.match(value)
    if not match or int(match.group(1)) not in page_indexes:
        return None
    return page_indexes[int(match.group(1))], match.group(2)


def carry_outline(base, out, targets):
    """Copy the base outline. targets maps a base page index to the output
    index of its first copy. Entries whose page is gone are dropped and their
    children move up a level; destinations keep their exact view (XYZ point,
    fit mode); title, color, bold/italic and open/closed state are kept."""
    fitz = load_fitz()
    toc = base.get_toc(simple=False)
    if not toc:
        return
    pages = _page_indexes(base)
    rows, raws = [], []
    stack = []
    for level, title, _page, dest in toc:
        while stack and stack[-1][0] >= level:
            stack.pop()
        item = dest.get("xref")
        target = dest_target(base, item, pages) if item else None
        action = None
        if target is None and item:
            kind, value = base.xref_get_key(item, "A")
            if kind == "null" and base.xref_get_key(item, "Dest")[0] == "null":
                action = "null"  # a heading without a destination
            elif kind != "null" and base.xref_get_key(item, "A/S")[1] != "/GoTo":
                action = _value_text(fitz, base, kind, value)
        keep = (target is not None and target[0] in targets) or action is not None
        if keep:
            depth = 1 + sum(1 for _l, kept in stack if kept)
            page = targets[target[0]] + 1 if target else -1
            style = {k: dest[k] for k in ("color", "bold", "italic") if k in dest}
            rows.append([depth, title, page, {"kind": fitz.LINK_GOTO, **style}])
            raws.append((item, target, action))
        stack.append((level, keep))
    out.set_toc(rows)
    if not rows:
        return
    for entry, (item, target, action) in zip(out.get_toc(simple=False), raws, strict=True):
        xref = entry[3]["xref"]
        if action is not None:
            out.xref_set_key(xref, "Dest", "null")
            out.xref_set_key(xref, "A", action)
        else:
            page = out[targets[target[0]]]
            out.xref_set_key(xref, "Dest", f"[{page.xref} 0 R{target[1]}]")
            out.xref_set_key(xref, "A", "null")
        kind, count = base.xref_get_key(item, "Count")
        out_kind, out_count = out.xref_get_key(xref, "Count")
        if kind == "int" and out_kind == "int":
            closed = int(count) < 0
            out.xref_set_key(xref, "Count", str(-abs(int(out_count)) if closed else abs(int(out_count))))


def _label_parts(rules, index):
    """(style, prefix, number) of a base page from its page label rules."""
    rule = None
    for candidate in rules:
        if candidate["startpage"] <= index:
            rule = candidate
    if rule is None:
        return ("D", "", index + 1)
    return (rule.get("style") or "", rule.get("prefix") or "", int(rule.get("firstpagenum", 1)) + index - rule["startpage"])


def carry_page_labels(base, out, origins):
    """Labels of the output pages from the base labels. origins[k] is the
    base page index output page k was copied from, or None for pages from
    elsewhere (they are numbered by position). Each output page shows the
    label its base page had; runs that continue in order share one rule."""
    rules = sorted(base.get_page_labels() or [], key=lambda r: r["startpage"])
    if not rules:
        return
    new = []
    previous = None
    for k, index in enumerate(origins):
        parts = _label_parts(rules, index) if index is not None else ("D", "", k + 1)
        style, prefix, number = parts
        continues = (
            previous is not None
            and previous[0] == style
            and previous[1] == prefix
            and (style == "" or number == previous[2] + 1)
        )
        if not continues:
            new.append({"startpage": k, "style": style, "prefix": prefix, "firstpagenum": max(1, number)})
        previous = parts
    out.set_page_labels(new)


def carry_attachments(base, out):
    """Embedded files of the base document (name, file names, description)."""
    existing = set(out.embfile_names())
    for name in base.embfile_names():
        if name in existing:
            continue
        info = base.embfile_info(name)
        out.embfile_add(
            name,
            base.embfile_get(name),
            filename=info.get("filename") or name,
            ufilename=info.get("ufilename") or name,
            desc=info.get("description") or "",
        )


_LINK_KEYS = ("Rect", "Border", "C", "H", "F", "BS", "QuadPoints", "NM")


def _append_annot(doc, page, xref):
    kind, value = doc.xref_get_key(page.xref, "Annots")
    if kind == "array":
        doc.xref_set_key(page.xref, "Annots", value.rstrip()[:-1] + f" {xref} 0 R]")
    elif kind == "xref":
        holder = int(value.split()[0])
        text = doc.xref_object(holder, compressed=True).rstrip()
        doc.update_object(holder, text[:-1] + f" {xref} 0 R]")
    else:
        doc.xref_set_key(page.xref, "Annots", f"[{xref} 0 R]")


def restore_internal_links(out, copies, first_copy):
    """Recreate the internal links insert_pdf dropped.

    copies: [(source doc, source page index, output page index, xref map of
    that output page)]; first_copy maps (id(source doc), source page index)
    to the output index of its first copy. A link whose target page is not in
    the output stays dropped. The new link is added to the page's xref map
    so ops can still address it by the source xref."""
    fitz = load_fitz()
    page_indexes = {}
    for src, src_index, out_index, mapping in copies:
        pages = page_indexes.setdefault(id(src), _page_indexes(src))
        for xref, kind, _ in src[src_index].annot_xrefs():
            if kind != fitz.PDF_ANNOT_LINK or xref in mapping:
                continue
            target = dest_target(src, xref, pages)
            if target is None or (id(src), target[0]) not in first_copy:
                continue
            target_page = out[first_copy[(id(src), target[0])]]
            parts = ["/Type/Annot/Subtype/Link"]
            for key in _LINK_KEYS:
                k, v = src.xref_get_key(xref, key)
                if k not in ("null", "xref") and not _REF.search(v):
                    parts.append(f"/{key} {_value_text(fitz, src, k, v)}")
            page = out[out_index]
            parts.append(f"/P {page.xref} 0 R/Dest[{target_page.xref} 0 R{target[1]}]")
            new = out.get_new_xref()
            out.update_object(new, "<<" + "".join(parts) + ">>")
            _append_annot(out, page, new)
            mapping[xref] = new
