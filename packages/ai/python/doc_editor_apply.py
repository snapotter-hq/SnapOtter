"""Apply a pdf editor EditDocument to a PDF: the orchestrator over the pdfedit_* modules.

Args (one JSON object in argv[1]):
  input, output, password: the base PDF, where to write, its password or null.
  sources: assetId -> path of each inserted PDF.
  images: assetId -> path of each image asset (image pages, image objects,
    image stamps, image watermark).
  attachments: assetId -> path of each file attachment asset (optional; an
    attachment may also name an asset from sources or images).
  fonts: "<fontId>:<styleKey>" -> font path or null (pdfedit_fonts.FontResolver).
  ops: the EditDocument after Zod parsing, so every default is present.
  inspect: ignored; replace-all reads the built document's own text.
  author: the user name written into new annotations.
  date: "YYYY-MM-DD", used for annotation dates and the {date} token.

Order: build the page list; expand replace-all into span edits; per page, with
/Rotate set to 0 and restored afterwards: text removals, redactions (on the
whole MediaBox), text insertion, content (whiteout, images, text boxes,
links), annotations, new form fields; then form values and field deletion;
PageRef crop boxes; document ops; the document-wide redaction of search terms
(annotations, links, fields, outline, attachments, metadata); export scrub and
flatten; save. Encryption, linearization and certificate signing are done by
the API afterwards (qpdf, pyHanko), so export.encrypt, export.linearize and
export.digitalSignature are ignored here.

Ops reference existing annotations, links and widgets by the xref inspect read
from the source PDF. build_document renumbers objects, so each such xref is
translated through its page's xref_map before use; an xref with no copy on
that page gives ANNOT_NOT_FOUND and the object is skipped. A textEdit's
originalFont.xref is translated the same way through the font map; an
unmapped font becomes null and the edit uses a fallback font.
"""

import re
from datetime import datetime, timezone

from doc_editor_inspect import has_signatures, open_document
from pdfedit_annots import PageKeeper, apply_annotations, apply_meta
from pdfedit_carry import (
    carry_attachments,
    carry_catalog_keys,
    carry_info,
    carry_layers,
    carry_outline,
    carry_page_labels,
    carry_xmp,
)
from pdfedit_common import InputError, load_fitz, rect, run, warning
from pdfedit_content import draw_whiteout, insert_image, insert_link, insert_text_box
from pdfedit_docops import (
    apply_attachments,
    draw_bates,
    draw_header_footer,
    draw_watermark,
    flatten,
    scrub,
    set_bookmarks,
    set_metadata,
    set_page_labels,
)
from pdfedit_fonts import FontResolver
from pdfedit_forms import create_fields, delete_fields, delete_widget_by_xref, fill_values
from pdfedit_pages import apply_crop_box, build_document
from pdfedit_redact import (
    apply_redactions,
    apply_text_edit_removals,
    filter_redacted_edits,
    no_match_warnings,
)
from pdfedit_redact_doc import redact_terms
from pdfedit_text import expand_replace_all, insert_text_edits

SUPPORTED_VERSION = 1
ANNOT_TYPES = ("markup", "note", "ink", "shape", "stamp", "measure", "annotPatch", "annotDelete")
# An explicit text edit and a replace-all edit target the same span when their
# boxes overlap by at least this fraction of the smaller box.
SAME_SPAN_OVERLAP = 0.5


PAGE_KEYS = {
    "source": ("source", "index"),
    "blank": ("width", "height"),
    "image": ("assetId", "width", "height"),
}
OBJECT_KEYS = {
    "textEdit": ("bbox", "origin", "dir", "originalText", "text", "font", "originalFont", "size", "color"),
    "textBox": ("rect", "text", "font", "size", "color"),
    "image": ("rect", "assetId"),
    "whiteout": ("rect",),
    "link": ("rect", "target"),
    "markup": ("subtype", "quads", "color"),
    "note": ("point",),
    "ink": ("strokes", "color", "width"),
    "shape": ("shape", "color"),
    "stamp": ("rect", "stamp"),
    "measure": ("kind", "points", "scale"),
    "redaction": ("rects",),
    "formField": ("fieldType", "name", "rect"),
    "annotPatch": ("xref",),
    "annotDelete": ("xref",),
    "widgetDelete": ("xref",),
}
SHAPE_GEOMETRY = {"rect": "rect", "ellipse": "rect"}


def _invalid(message):
    return InputError(message, "INVALID_SETTINGS")


def _check_keys(item, keys, what):
    if not isinstance(item, dict):
        raise _invalid(f"{what} must be an object")
    for key in keys:
        if key not in item:
            raise _invalid(f"{what} is missing {key}")


def _check_shape(ops):
    """The structure the steps index into. The API sends the Zod-parsed
    document, so this only turns a malformed caller's KeyError into a coded
    error before any work."""
    _check_keys(ops, ("pages", "objects", "document", "export"), "the edit document")
    if not isinstance(ops["pages"], list) or not ops["pages"]:
        raise _invalid("pages must be a non-empty list")
    if not isinstance(ops["objects"], list):
        raise _invalid("objects must be a list")
    _check_keys(ops["document"], ("attachments", "redactSearch", "replaceAll"), "document")
    _check_keys(ops["export"], ("flatten", "scrubMetadata"), "export")
    for i, ref in enumerate(ops["pages"]):
        _check_keys(ref, ("id", "kind", "rotate"), f"page {i}")
        if ref["kind"] not in PAGE_KEYS:
            raise _invalid(f"page {ref['id']} has unknown kind {ref['kind']!r}")
        _check_keys(ref, PAGE_KEYS[ref["kind"]], f"page {ref['id']}")
    for i, obj in enumerate(ops["objects"]):
        _check_keys(obj, ("id", "pageId", "type"), f"object {i}")
        keys = OBJECT_KEYS.get(obj["type"])
        if keys is None:
            raise _invalid(f"object {obj['id']} has unknown type {obj['type']!r}")
        if obj["type"] == "shape":
            keys = keys + (SHAPE_GEOMETRY.get(obj.get("shape"), "points"),)
        _check_keys(obj, keys, f"object {obj['id']}")


def _bookmark_pages(nodes):
    for node in nodes:
        yield node["pageId"]
        yield from _bookmark_pages(node.get("children") or [])


def _check_page_refs(ops):
    """Every page id an op names must be an output page. A redaction or a field
    on a page that is not there would otherwise be dropped while the run
    reports success."""
    page_ids = {ref["id"] for ref in ops["pages"]}

    def need(page_id, what):
        if page_id not in page_ids:
            raise _invalid(f"{what} refers to unknown page {page_id!r}")

    for obj in ops["objects"]:
        need(obj["pageId"], f"object {obj['id']}")
        if obj["type"] == "link" and obj["target"].get("kind") == "page":
            need(obj["target"].get("pageId"), f"link {obj['id']}")
    doc_ops = ops["document"]
    for spec in doc_ops["redactSearch"]:
        if spec.get("pageIds", "all") != "all":
            for page_id in spec["pageIds"]:
                need(page_id, f"redaction search {spec.get('query')!r}")
    for label in doc_ops.get("pageLabels") or []:
        need(label["startPageId"], "a page label")
    for page_id in _bookmark_pages(doc_ops.get("bookmarks") or []):
        need(page_id, "a bookmark")
    signature = ops["export"].get("digitalSignature")
    if signature and signature["field"].get("kind") == "new":
        need(signature["field"].get("pageId"), "the signature field")


def _require(args, key):
    value = args.get(key)
    if not value:
        raise InputError(f"missing {key}", "INVALID_SETTINGS")
    return value


def _check_assets(ops, sources, images, attachment_paths):
    """ASSET_MISSING before any work when an op names an asset id that was not
    handed over. Paths are checked by the modules when they open them. The
    signing certificate (export.digitalSignature.certAssetId) is not an apply
    asset: the API signs in a separate step and never passes it here."""

    def need(asset_id, table, what):
        if asset_id not in table:
            raise InputError(f"{what} {asset_id} is missing", "ASSET_MISSING")

    for ref in ops["pages"]:
        if ref["kind"] == "source" and ref["source"] != "base":
            need(ref["source"], sources, "inserted PDF")
        elif ref["kind"] == "image":
            need(ref["assetId"], images, "image")
    for obj in ops["objects"]:
        if obj["type"] == "image":
            need(obj["assetId"], images, "image")
        elif obj["type"] == "stamp" and obj["stamp"]["kind"] == "image":
            need(obj["stamp"]["assetId"], images, "image")
    watermark = ops["document"].get("watermark")
    if watermark and watermark["kind"] == "image":
        need(watermark.get("assetId"), images, "image")
    for item in ops["document"]["attachments"]["add"]:
        need(item["assetId"], attachment_paths, "attachment")


def _base_warnings(doc):
    """Warnings that depend only on the input: signatures, tags, XFA."""
    warnings = []
    catalog = doc.pdf_catalog()
    if doc.is_form_pdf and doc.xref_get_key(catalog, "AcroForm/XFA")[0] != "null":
        warnings.append(
            warning(
                "XFA_PRESENT",
                None,
                "the document has an XFA form; only its AcroForm fields were edited",
            )
        )
    if has_signatures(doc):
        warnings.append(
            warning(
                "SIGNATURE_INVALIDATED",
                None,
                "the document was signed; editing it invalidates the existing signatures",
            )
        )
    if doc.xref_get_key(catalog, "StructTreeRoot")[0] != "null":
        warnings.append(
            warning(
                "TAGS_STALE",
                None,
                "the accessibility tags of the original no longer describe the edited pages",
            )
        )
    return warnings


def _translate(obj, xref_map, warnings):
    """A copy of obj with its existing-object xref mapped to the output
    document, or None (with ANNOT_NOT_FOUND) when the page has no copy of it."""
    key = "xref" if obj["type"] in ("annotPatch", "annotDelete", "widgetDelete") else "replacesXref"
    source_xref = obj.get(key)
    if not source_xref:
        return obj
    mapped = xref_map.get(obj["pageId"], {}).get(int(source_xref))
    if mapped is None:
        warnings.append(
            warning("ANNOT_NOT_FOUND", obj["id"], "the object it refers to is not on this page")
        )
        return None
    translated = {**obj, key: mapped}
    if obj.get("meta"):
        translated["meta"] = _translate_reply_ids(obj["meta"], xref_map.get(obj["pageId"], {}))
    return translated


def _translate_reply_ids(meta, page_map):
    """Existing replies are named `x<sourceXref>` by the web; the patch runs on
    the built document, so those ids are mapped to the output xrefs (an
    unmapped one stays and is handled as a new reply)."""
    replies = []
    for reply in meta.get("replies", []):
        match = re.fullmatch(r"x(\d+)", reply["id"])
        mapped = page_map.get(int(match.group(1))) if match else None
        replies.append({**reply, "id": f"x{mapped}"} if mapped else reply)
    return {**meta, "replies": replies}


def _translate_font(obj, font_xref_map):
    """A textEdit's originalFont.xref mapped to the output document. An xref
    with no copy on that page becomes None, so the edit falls back to a
    catalog font (FONT_FALLBACK) instead of reading whatever object now has
    that number."""
    if obj["type"] != "textEdit":
        return obj
    source_xref = obj["originalFont"].get("xref")
    if source_xref is None:
        return obj
    mapped = font_xref_map.get(obj["pageId"], {}).get(int(source_xref))
    return {**obj, "originalFont": {**obj["originalFont"], "xref": mapped}}


def _same_span(a, b):
    ra, rb = rect(a["bbox"]), rect(b["bbox"])
    if not ra.intersects(rb):
        return False
    smaller = min(ra.get_area(), rb.get_area())
    return smaller <= 0 or (ra & rb).get_area() >= SAME_SPAN_OVERLAP * smaller


def _merge_replace_edits(explicit, generated):
    """Explicit edits win over replace-all edits of the same span: both would
    try to remove the same glyphs and the second would find nothing."""
    kept = [
        g
        for g in generated
        if not any(
            e["pageId"] == g["pageId"]
            and e["originalText"].strip() == g["originalText"].strip()
            and _same_span(e, g)
            for e in explicit
        )
    ]
    return explicit + kept


def _group_by_page(objects):
    by_page = {}
    for obj in objects:
        by_page.setdefault(obj["pageId"], []).append(obj)
    return by_page


def _specs_for_page(specs, page_id):
    """(index into specs, spec) for every redactSearch entry covering the page."""
    return [
        (i, s) for i, s in enumerate(specs) if s["pageIds"] == "all" or page_id in s["pageIds"]
    ]


def _spec_page_indices(spec, page_map, page_count):
    if spec["pageIds"] == "all":
        return range(page_count)
    return sorted(page_map[page_id] for page_id in spec["pageIds"])


class _Context:
    """State shared by every page: one FontResolver and one font cache for the
    whole document, so a reused font is embedded once."""

    def __init__(self, fonts, images, author, date):
        self.fonts = fonts
        self.page_map = {}
        self.images = images
        self.author = author
        self.date = date
        self.font_cache = {}
        self.warnings = []
        self.redact_removed = 0


def _apply_page(ctx, page, objects, search, hit_totals, rotation):
    """Every per-page step, in order, on a page at rotation 0."""

    def of(*types):
        return [o for o in objects if o["type"] in types]

    keeper = PageKeeper(page)
    edits = of("textEdit")
    found = []
    if edits:
        found, warns = apply_text_edit_removals(page, edits)
        ctx.warnings.extend(warns)

    redactions = of("redaction")
    rects = []
    if redactions or search:
        rects, hits, removed = apply_redactions(page, redactions, [s for _i, s in search])
        ctx.redact_removed += removed
        for (i, _s), count in zip(search, hits, strict=True):
            hit_totals[i] += count

    if found:
        kept, warns = filter_redacted_edits(found, rects)
        ctx.warnings.extend(warns)
        insert_text_edits(page, kept, ctx.fonts, ctx.warnings, ctx.font_cache)

    for obj in of("whiteout"):
        draw_whiteout(page, obj)
    for obj in of("image"):
        insert_image(page, obj, ctx.images, ctx.warnings)
    for obj in of("textBox"):
        annot = insert_text_box(page, obj, ctx.fonts, ctx.warnings)
        if annot is not None:
            keeper.track(apply_meta(page, annot, obj.get("meta"), ctx.author, ctx.date))
    for obj in of("link"):
        if not insert_link(page, obj, ctx.page_map):
            ctx.warnings.append(
                warning("ANNOT_NOT_FOUND", obj["id"], "the link to replace was not found")
            )

    annots = of(*ANNOT_TYPES)
    if annots:
        apply_annotations(
            page, annots, ctx.author, ctx.date, ctx.images, ctx.warnings, keeper=keeper
        )

    for obj in of("widgetDelete"):
        if not delete_widget_by_xref(page, int(obj["xref"])):
            ctx.warnings.append(
                warning("ANNOT_NOT_FOUND", obj["id"], "the form field to delete was not found")
            )

    fields = of("formField")
    if fields:
        create_fields(page, fields, ctx.warnings, rotation)
    # Last: adding any annotation to the page, a widget included, can rebuild
    # the appearances the keeper finishes.
    keeper.settle()


def _set_rotations(doc, rotations):
    for page, rotation in zip(doc, rotations, strict=True):
        if page.rotation != rotation:
            page.set_rotation(rotation)


def _base_origins(page_refs):
    """Per output page, the base page index it was copied from, or None."""
    return [
        r["index"] if r["kind"] == "source" and r["source"] == "base" else None for r in page_refs
    ]


def _first_copies(origins):
    targets = {}
    for out_index, base_index in enumerate(origins):
        if base_index is not None:
            targets.setdefault(base_index, out_index)
    return targets


def _apply_document_ops(ctx, doc, ops, rotations, attachment_paths, base, page_refs, crop_shifts):
    """Base structures, then bookmarks, labels, header/footer, Bates,
    watermark, attachments, metadata. A null op keeps what the base had.
    Runs with every page at rotation 0; the caller restores them."""
    origins = _base_origins(page_refs)
    carry_info(base, doc)
    carry_layers(base, doc)
    if ops["metadata"] is None:
        carry_xmp(base, doc)
    if ops["bookmarks"] is not None:
        set_bookmarks(doc, ops["bookmarks"], ctx.page_map, crop_shifts)
    else:
        carry_outline(base, doc, _first_copies(origins))
    if ops["pageLabels"] is not None:
        set_page_labels(doc, ops["pageLabels"], ctx.page_map)
    else:
        carry_page_labels(base, doc, origins)
    # doc.metadata is read once when a document opens, so on the new output it
    # is still empty after carry_info: take the title from the base file.
    title = ops["metadata"]["title"] if ops["metadata"] else (base.metadata or {}).get("title")
    if ops["headerFooter"]:
        draw_header_footer(
            doc, ops["headerFooter"], ctx.fonts, rotations, ctx.date, title, ctx.warnings
        )
    if ops["bates"]:
        draw_bates(doc, ops["bates"], ctx.fonts, rotations, ctx.warnings)
    if ops["watermark"]:
        draw_watermark(doc, ops["watermark"], ctx.fonts, rotations, ctx.images, ctx.warnings)
    carry_attachments(base, doc)
    attachments = ops["attachments"]
    if attachments["add"] or attachments["remove"]:
        apply_attachments(doc, attachments, attachment_paths)
    carry_catalog_keys(base, doc)
    if ops["metadata"]:
        set_metadata(doc, ops["metadata"])


def main(args):
    try:
        return _main(args)
    except KeyError as exc:
        raise _invalid(f"the edit document is missing {exc}") from None


def _main(args):
    fitz = load_fitz()
    ops = args.get("ops")
    version = ops.get("version") if isinstance(ops, dict) else None
    if version != SUPPORTED_VERSION:
        raise InputError(f"unsupported edit document version: {version!r}", "UNSUPPORTED_VERSION")
    _check_shape(ops)
    _check_page_refs(ops)
    input_path = _require(args, "input")
    output_path = _require(args, "output")
    source_paths = args.get("sources") or {}
    images = args.get("images") or {}
    attachment_paths = {**source_paths, **images, **(args.get("attachments") or {})}
    _check_assets(ops, source_paths, images, attachment_paths)
    ctx = _Context(
        FontResolver(args.get("fonts") or {}),
        images,
        args.get("author") or "",
        args.get("date") or datetime.now(timezone.utc).date().isoformat(),
    )

    base, _encrypted = open_document(fitz, input_path, args.get("password"))
    opened = [base]
    try:
        ctx.warnings.extend(_base_warnings(base))
        sources = {}
        used = {r["source"] for r in ops["pages"] if r["kind"] == "source" and r["source"] != "base"}
        for asset_id in sorted(used):
            sources[asset_id], _ = open_document(fitz, source_paths[asset_id], None)
            opened.append(sources[asset_id])
        built = build_document(base, sources, images, ops["pages"], apply_crops=False)
        out, ctx.page_map, _, xref_map = built
        opened.append(out)
        result = _apply(ctx, base, out, ops, xref_map, built.font_xref_map, attachment_paths)
        out.save(output_path, garbage=4, deflate=True, deflate_images=True, deflate_fonts=True)
        return result
    finally:
        for doc in reversed(opened):
            doc.close()


def _apply(ctx, base, out, ops, xref_map, font_xref_map, attachment_paths):
    """Everything between the build and the save; returns the result fields."""
    doc_ops = ops["document"]
    page_map = ctx.page_map
    rotations = [int(r["rotate"]) for r in ops["pages"]]

    objects = []
    for obj in ops["objects"]:
        translated = _translate(obj, xref_map, ctx.warnings)
        if translated is not None:
            objects.append(_translate_font(translated, font_xref_map))
    replace_edits, replace_skipped = expand_replace_all(out, page_map, doc_ops["replaceAll"])
    explicit = [o for o in objects if o["type"] == "textEdit"]
    others = [o for o in objects if o["type"] != "textEdit"]
    by_page = _group_by_page(_merge_replace_edits(explicit, replace_edits) + others)

    search_specs = doc_ops["redactSearch"]
    hit_totals = [0] * len(search_specs)
    for ref in ops["pages"]:
        page_id = ref["id"]
        page_objects = by_page.get(page_id, [])
        search = _specs_for_page(search_specs, page_id)
        if not page_objects and not search:
            continue
        index = page_map[page_id]
        page = out[index]
        page.set_rotation(0)
        try:
            _apply_page(ctx, page, page_objects, search, hit_totals, rotations[index])
        finally:
            page.set_rotation(rotations[index])
    ctx.warnings.extend(no_match_warnings(search_specs, hit_totals))

    read_only_filled = []
    if doc_ops["formValues"]:
        read_only_filled = fill_values(out, doc_ops["formValues"], ctx.warnings)
    if doc_ops["deleteFields"]:
        delete_fields(out, doc_ops["deleteFields"], ctx.warnings)

    # Crops last among the page steps: every object is placed in the source
    # page's own crop frame (the inspect frame the web draws in), and the
    # redaction pass must see the whole page. Document ops (header, footer,
    # watermark) then fit the visible, cropped page.
    crop_shifts = {}
    for ref in ops["pages"]:
        if ref.get("cropBox"):
            index = page_map[ref["id"]]
            crop_shifts[index] = apply_crop_box(out[index], ref["cropBox"])

    _set_rotations(out, [0] * out.page_count)
    try:
        _apply_document_ops(
            ctx, out, doc_ops, rotations, attachment_paths, base, ops["pages"], crop_shifts
        )
    finally:
        _set_rotations(out, rotations)

    # After every step that writes annotations, field values, bookmarks,
    # attachments or metadata (form values and carried base structures
    # included), so none of them keeps a redacted term.
    ctx.warnings.extend(
        redact_terms(
            out,
            search_specs,
            lambda spec: _spec_page_indices(spec, page_map, out.page_count),
            ctx.redact_removed,
        )
    )

    if ops["export"]["scrubMetadata"]:
        scrub(out)
    if ops["export"]["flatten"]:
        flatten(out)
    return {
        "pages": out.page_count,
        "warnings": ctx.warnings,
        "replaceSkipped": replace_skipped,
        "readOnlyFilled": read_only_filled,
    }


if __name__ == "__main__":
    run(main)
