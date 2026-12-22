"""Build the output document of the pdf editor from the client's PageRef list.

Pages are copied with insert_pdf (annotations, links and widgets included),
blank pages are created with new_page and image pages are a new page with the
image fitted into it. Rotation and CropBox come from the PageRef.

Form fields: insert_pdf renames colliding field names to "<name> [<xref>]" and
only looks at the first two collisions, which also breaks radio groups whose
buttons are separate same-named fields. The build instead gives every copied
top-level field a unique placeholder name during insertion and assigns final
names afterwards: fields keep their name the first time a source page is
used, and the copy made by the n-th use of a page (or a same-named field from
another source) becomes "<name>#n".
"""

import re

from pdfedit_carry import restore_internal_links
from pdfedit_common import InputError, load_fitz

_PLACEHOLDER = "pdfedit-field-{}"


def _source_doc(base_doc, sources, key):
    if key == "base":
        return base_doc
    doc = sources.get(key)
    if doc is None:
        raise InputError(f"inserted PDF {key} is missing", "ASSET_MISSING")
    return doc


def _top_field_xref(doc, xref):
    """Follow /Parent links from a widget to its top-level field."""
    seen = set()
    while xref not in seen:
        seen.add(xref)
        kind, value = doc.xref_get_key(xref, "Parent")
        if kind != "xref":
            return xref
        xref = int(value.split()[0])
    return xref


def _top_fields(doc, page_index):
    """Top-level field xrefs of the widgets on one page, with their /T text."""
    fields = {}
    for xref, annot_type, _ in doc[page_index].annot_xrefs():
        if annot_type != load_fitz().PDF_ANNOT_WIDGET:
            continue
        top = _top_field_xref(doc, xref)
        if top in fields:
            continue
        kind, value = doc.xref_get_key(top, "T")
        if kind == "string":
            fields[top] = value
    return fields


def _insert_run(out, src, first, last, group, placeholders):
    """Copy src pages first..last into out, tagging their fields with placeholders.

    The source's own /T values are restored afterwards, so the same source can
    be copied again (a duplicated page) and still carries its real names.
    """
    fitz = load_fitz()
    renamed = {}
    if src.is_form_pdf:
        for index in range(first, last + 1):
            for xref, name in _top_fields(src, index).items():
                if xref in renamed:
                    continue
                marker = _PLACEHOLDER.format(len(placeholders))
                placeholders[marker] = (group, name)
                renamed[xref] = name
                src.xref_set_key(xref, "T", fitz.get_pdf_str(marker))
    try:
        # final=0 keeps this source's graft map on `out`, so later runs reuse
        # the objects already copied (images, fonts) instead of copying them
        # again. Reversing 60 pages that share one image grew the output from
        # 0.3 MB to 16 MB with a fresh map per run.
        out.insert_pdf(
            src, from_page=first, to_page=last, annots=True, links=True, widgets=True, final=0
        )
    finally:
        for xref, name in renamed.items():
            src.xref_set_key(xref, "T", fitz.get_pdf_str(name))


def _finalize_field_names(out, placeholders):
    """Replace placeholders with final names; see the module docstring."""
    if not placeholders:
        return
    fitz = load_fitz()
    kind, value = out.xref_get_key(out.pdf_catalog(), "AcroForm/Fields")
    if kind == "xref":
        value = out.xref_object(int(value.split()[0]), compressed=True)
    elif kind != "array":
        return
    taken = set()
    final = {}
    top_xrefs = [int(m) for m in re.findall(r"(\d+)\s+\d+\s+R", value)]
    entries = []
    for xref in top_xrefs:
        t_kind, t_value = out.xref_get_key(xref, "T")
        if t_kind == "string" and t_value in placeholders:
            entries.append((xref, placeholders[t_value]))
        elif t_kind == "string":
            taken.add(t_value)
    for xref, (group, name) in entries:
        key = (group, name)
        if key not in final:
            candidate, n = name, 1
            while candidate in taken:
                n += 1
                candidate = f"{name}#{n}"
            taken.add(candidate)
            final[key] = candidate
        out.xref_set_key(xref, "T", fitz.get_pdf_str(final[key]))


def _annot_entries(doc, page_index):
    """(xref, subtype, raw /Rect) for each entry of a page's /Annots, in order."""
    entries = []
    for xref, annot_type, _ in doc[page_index].annot_xrefs():
        kind, value = doc.xref_get_key(xref, "Rect")
        if kind != "array":
            continue
        try:
            box = tuple(float(v) for v in value.strip("[]").split())
        except ValueError:
            continue
        if len(box) == 4:
            entries.append((xref, annot_type, box))
    return entries


def _same_rect(a, b, tolerance=0.05):
    return all(abs(x - y) <= tolerance for x, y in zip(a, b))


def map_annot_xrefs(src, src_index, out, out_index):
    """Source annotation/link/widget xref -> xref of its copy on the output page.

    insert_pdf renumbers objects and does not keep /Annots order (widgets and
    links are appended after the other annotations), so entries are paired in
    order within each subtype and only when the raw /Rect agrees, which holds
    because the copy is verbatim. Entries without a confident partner (a link
    dropped because its target page is not in the output, say) are left out.
    """
    pending = _annot_entries(out, out_index)
    mapping = {}
    for xref, annot_type, box in _annot_entries(src, src_index):
        for i, (out_xref, out_type, out_box) in enumerate(pending):
            if out_type == annot_type and _same_rect(box, out_box):
                mapping[xref] = out_xref
                del pending[i]
                break
    return mapping


def _unique_fonts(entries):
    """(resource name, BaseFont) -> font xref from page.get_fonts(full=True)
    entries, leaving out keys that name more than one font object (the same
    resource name in a Form XObject, say)."""
    seen = {}
    for entry in entries:
        xref, basefont, name = entry[0], entry[3], entry[4]
        seen.setdefault((name, basefont), set()).add(xref)
    return {key: next(iter(xrefs)) for key, xrefs in seen.items() if len(xrefs) == 1}


def map_font_xrefs(src, src_index, out, out_index):
    """Source font xref -> xref of its copy on the output page, matched by
    resource name and BaseFont. Fonts without a unique partner are left out,
    so a caller falls back instead of drawing with the wrong font."""
    source = _unique_fonts(src[src_index].get_fonts(full=True))
    output = _unique_fonts(out[out_index].get_fonts(full=True))
    mapping = {}
    for key, xref in source.items():
        if key in output:
            mapping[xref] = output[key]
    if len(set(mapping.values())) != len(mapping):
        counts = {}
        for value in mapping.values():
            counts[value] = counts.get(value, 0) + 1
        mapping = {k: v for k, v in mapping.items() if counts[v] == 1}
    return mapping


# Keys MuPDF's page copy strips because they point at other objects of the
# source page; they are re-pointed at the output page's objects instead.
_LINK_KEYS = ("P", "IRT", "Popup", "Parent")


def _ref(doc, xref, key):
    kind, value = doc.xref_get_key(xref, key)
    return int(value.split()[0]) if kind == "xref" else None


def _graft_annot(fitz, src, xref, out, graft_map):
    """Deep-copy one annotation dictionary into out without the keys that
    point at its page or at other annotations (those would drag in the whole
    source page tree); returns the new xref."""
    mupdf = fitz.mupdf
    srcpdf = mupdf.pdf_document_from_fz_document(src.this)
    tarpdf = mupdf.pdf_document_from_fz_document(out.this)
    shallow = mupdf.pdf_copy_dict(mupdf.pdf_load_object(srcpdf, xref))
    for key in _LINK_KEYS:
        mupdf.pdf_dict_dels(shallow, key)
    grafted = mupdf.pdf_graft_mapped_object(graft_map, shallow)
    return mupdf.pdf_to_num(mupdf.pdf_add_object(tarpdf, grafted))


def _push_annots(fitz, out, page_xref, xrefs):
    mupdf = fitz.mupdf
    tarpdf = mupdf.pdf_document_from_fz_document(out.this)
    page_obj = mupdf.pdf_load_object(tarpdf, page_xref)
    annots = mupdf.pdf_dict_gets(page_obj, "Annots")
    if not mupdf.pdf_is_array(annots):
        annots = mupdf.pdf_dict_put_array(page_obj, mupdf.pdf_new_name("Annots"), len(xrefs))
    for xref in xrefs:
        mupdf.pdf_array_push(annots, mupdf.pdf_new_indirect(tarpdf, xref, 0))


def annot_links(src, index):
    """[(xref, annot type, {key: target xref})] for a source page's annots,
    with the /IRT, /Popup and /Parent links. Read before insert_pdf: its page
    copy deletes /Popup and /Parent from the source objects in place."""
    return [
        (xref, annot_type, {k: t for k in _LINK_KEYS[1:] if (t := _ref(src, xref, k))})
        for xref, annot_type, _ in src[index].annot_xrefs()
    ]


def carry_threads(src, links, out, out_index, mapping):
    """Copy the comment replies and popups insert_pdf drops onto the output page.

    MuPDF's page copy leaves out every annotation with /IRT (replies, reply
    chains and review-state replies) and every Popup, and strips /Popup from
    the annotations it keeps. Those are grafted here as whole dictionaries,
    so every key and the appearance streams survive, and their /IRT, /Popup,
    /Parent and /P are pointed at the output copies. A reply or popup whose
    parent has no copy on the page is left out. `links` is annot_links() of
    the source page taken before the build; `mapping` (the page's xref_map
    entry) gains the new copies.
    """
    fitz = load_fitz()
    by_xref = {xref: refs for xref, _, refs in links}
    missing = [
        xref
        for xref, annot_type, refs in links
        if xref not in mapping and (annot_type == fitz.PDF_ANNOT_POPUP or "IRT" in refs)
    ]

    def up(xref):
        refs = by_xref.get(xref, {})
        return refs.get("IRT") or refs.get("Parent")

    def anchored(xref):
        # Follow /IRT and /Parent up to an annotation insert_pdf copied.
        seen = set()
        while xref is not None and xref not in seen:
            if xref in mapping:
                return True
            seen.add(xref)
            xref = up(xref)
        return False

    carried = [x for x in missing if anchored(up(x))]
    if carried:
        graft_map = fitz.mupdf.pdf_new_graft_map(fitz.mupdf.pdf_document_from_fz_document(out.this))
        for xref in carried:
            mapping[xref] = _graft_annot(fitz, src, xref, out, graft_map)
        _push_annots(fitz, out, out[out_index].xref, [mapping[x] for x in carried])

    page_xref = out[out_index].xref
    for xref, _, refs in links:
        if xref not in mapping:
            continue
        copy = mapping[xref]
        if xref in carried:
            out.xref_set_key(copy, "P", f"{page_xref} 0 R")
        for key, target in refs.items():
            if target in mapping:
                out.xref_set_key(copy, key, f"{mapping[target]} 0 R")


class BuiltDocument(tuple):
    """(out, page_map, origin, xref_map), plus font_xref_map as an attribute
    so callers that unpack four values keep working."""

    def __new__(cls, out, page_map, origin, xref_map, font_xref_map):
        built = super().__new__(cls, (out, page_map, origin, xref_map))
        built.font_xref_map = font_xref_map
        return built


def _media_frame(page):
    """The MediaBox in the frame set_cropbox uses: x as in PDF user space, y
    measured down from the MediaBox top, so y always starts at 0."""
    fitz = load_fitz()
    mb = page.mediabox
    return fitz.Rect(mb.x0, 0, mb.x1, mb.height)


def apply_crop_box(page, crop):
    """Set the CropBox from a rect in U-space (the page at rotation 0, origin
    at the current CropBox's top-left, y down).

    U-space and the set_cropbox frame differ only by the current CropBox's
    top-left (page.cropbox is reported in that frame), so the conversion is a
    translation. Doing it at rotation 0 keeps it independent of /Rotate. The
    result is clamped to the MediaBox, which set_cropbox requires.

    Returns (dx, dy): how far the new crop frame's origin sits from U-space's,
    for later steps that still take U-space positions (bookmarks).
    """
    fitz = load_fitz()
    rotation = page.rotation
    page.set_rotation(0)
    try:
        origin = page.cropbox.tl
        wanted = fitz.Rect(crop["x0"], crop["y0"], crop["x1"], crop["y1"]) + (
            origin.x,
            origin.y,
            origin.x,
            origin.y,
        )
        clamped = wanted & _media_frame(page)
        if clamped.is_empty:
            raise InputError("crop box is outside the page", "INVALID_SETTINGS")
        page.set_cropbox(clamped)
        return (clamped.x0 - origin.x, clamped.y0 - origin.y)
    finally:
        page.set_rotation(rotation)


def _runs(page_refs):
    """Group consecutive source refs that copy consecutive pages of one source,
    with each page used for the same time (n-th use), into one insert_pdf call."""
    uses = {}
    runs = []
    for ref in page_refs:
        if ref["kind"] != "source":
            runs.append({"kind": ref["kind"], "refs": [ref]})
            continue
        key = (ref["source"], ref["index"])
        uses[key] = uses.get(key, 0) + 1
        use = uses[key]
        last = runs[-1] if runs else None
        if (
            last is not None
            and last["kind"] == "source"
            and last["source"] == ref["source"]
            and last["use"] == use
            and last["refs"][-1]["index"] + 1 == ref["index"]
        ):
            last["refs"].append(ref)
        else:
            runs.append(
                {"kind": "source", "source": ref["source"], "use": use, "refs": [ref]}
            )
    return runs


def _copy_for_use(src, use, copies):
    """The document to copy a page's n-th use from.

    A graft map hands back the objects it already copied, so copying the same
    page twice through one map makes both pages share the same annotation
    objects. The first use of every page comes from the source itself and
    each later use from its own in-memory copy of the source (its own map):
    pages within one use level are all different, so they share resources
    but never annotations."""
    if use == 1:
        return src
    key = (id(src), use)
    if key not in copies:
        fitz = load_fitz()
        data = src.tobytes(encryption=fitz.PDF_ENCRYPT_NONE)
        copies[key] = fitz.open("pdf", data)
    return copies[key]


def build_document(base_doc, sources, image_assets, page_refs, apply_crops=True):
    """Assemble the output PDF.

    base_doc: the session PDF; sources: assetId -> opened fitz.Document of an
    inserted PDF; image_assets: assetId -> image file path; page_refs: the
    EditDocument's pages, in output order.

    Returns (out_doc, page_map, origin, xref_map): page_map is pageId ->
    output index; origin is pageId -> (source key, source index) for copied
    pages, ("blank", None) for blank pages and ("image", assetId) for image
    pages; xref_map is pageId -> {source annotation, link or widget xref ->
    its xref on that output page} (see map_annot_xrefs), empty for blank and
    image pages. A duplicated page has its own map. The result is a
    BuiltDocument whose font_xref_map attribute is the same per-page map for
    font xrefs (see map_font_xrefs), for textEdit originalFont.xref.

    Internal links that insert_pdf drops (to a page copied by another
    insert_pdf call, or to a named destination) are recreated with explicit
    destinations to the first copy of their target page, and appear in
    xref_map under their source xref.

    With apply_crops=False the PageRef crop boxes are left for the caller to
    apply (apply_crop_box) once the page's objects, which are placed in the
    source page's own crop frame, are drawn.

    Source documents are modified while the build runs (field names, and
    insert_pdf drops the widgets' /P) and should not be saved afterwards.
    """
    out = load_fitz().open()
    try:
        return _build_into(out, base_doc, sources, image_assets, page_refs, apply_crops)
    except BaseException:
        out.close()
        raise


def _build_into(out, base_doc, sources, image_assets, page_refs, apply_crops):
    page_map = {}
    origin = {}
    placeholders = {}
    copies = {}
    xref_map = {}
    font_xref_map = {}
    copied = []
    first_copy = {}

    annot_links_of = {}
    for r in page_refs:
        if r["kind"] == "source" and (r["source"], r["index"]) not in annot_links_of:
            src = _source_doc(base_doc, sources, r["source"])
            if 0 <= r["index"] < src.page_count:
                annot_links_of[(r["source"], r["index"])] = annot_links(src, r["index"])

    for run_ in _runs(page_refs):
        if run_["kind"] == "source":
            src = _source_doc(base_doc, sources, run_["source"])
            indices = [r["index"] for r in run_["refs"]]
            if indices[-1] >= src.page_count:
                raise InputError(
                    f"page {indices[-1]} does not exist in {run_['source']}", "INVALID_SETTINGS"
                )
            group = (run_["source"], run_["use"])
            copy = _copy_for_use(src, run_["use"], copies)
            start = out.page_count
            _insert_run(out, copy, indices[0], indices[-1], group, placeholders)
            for offset, r in enumerate(run_["refs"]):
                origin[r["id"]] = (run_["source"], r["index"])
                # The original source, not the per-use copy: ops carry the
                # xrefs inspect read from the original.
                xref_map[r["id"]] = map_annot_xrefs(src, r["index"], out, start + offset)
                links = annot_links_of[(run_["source"], r["index"])]
                carry_threads(src, links, out, start + offset, xref_map[r["id"]])
                font_xref_map[r["id"]] = map_font_xrefs(src, r["index"], out, start + offset)
                copied.append((src, r["index"], start + offset, xref_map[r["id"]]))
                first_copy.setdefault((id(src), r["index"]), start + offset)
        else:
            r = run_["refs"][0]
            page = out.new_page(width=float(r["width"]), height=float(r["height"]))
            if r["kind"] == "image":
                path = image_assets.get(r["assetId"])
                if path is None:
                    raise InputError(f"image {r['assetId']} is missing", "ASSET_MISSING")
                page.insert_image(page.rect, filename=path)
                origin[r["id"]] = ("image", r["assetId"])
            else:
                origin[r["id"]] = ("blank", None)
            xref_map[r["id"]] = {}
            font_xref_map[r["id"]] = {}

    _finalize_field_names(out, placeholders)
    restore_internal_links(out, copied, first_copy)

    for index, r in enumerate(page_refs):
        page_map[r["id"]] = index
        page = out[index]
        if apply_crops and r.get("cropBox"):
            apply_crop_box(page, r["cropBox"])
        page.set_rotation(int(r.get("rotate", 0)))
    return BuiltDocument(out, page_map, origin, xref_map, font_xref_map)
