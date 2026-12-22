"""Inspect a PDF for the editor: spans, widgets, annotations, links, document facts.

Args: {"input": path, "password": str|null, "pages": [from, to]|null (0-based,
inclusive), "includeDocument": bool, "appearanceScale": 2}. Prints one JSON
line shaped like InspectResult in packages/shared/src/pdf-editor/inspect-types.ts.

Every page is read at rotation 0 so all coordinates are in the unrotated U
space the editor works in. The rotation is set on a document opened fresh for
this call and the document is never saved.
"""

import base64
import math
import sys

from pdfedit_common import (
    InputError,
    decode_name,
    int_to_hex,
    load_fitz,
    point_dict,
    rect_dict,
    rgb_to_hex,
    run,
)

APPEARANCE_TYPES = {
    "FreeText",
    "Stamp",
    "FileAttachment",
    "Sound",
    "Caret",
    "Redact",
    "3D",
    "RichMedia",
    "Screen",
    "Watermark",
}
APPEARANCE_MAX_PIXELS = 4_000_000
SCAN_PAGES = 5
SCAN_COVERAGE = 0.8
SKIPPED_ANNOTS = {"Widget", "Link", "Popup"}
MARKUP_QUADS = {"Highlight", "Underline", "StrikeOut", "Squiggly"}
POINT_ANNOTS = {"Line", "PolyLine", "Polygon"}
RD_ANNOTS = {"Square", "Circle", "FreeText", "Caret", "Polygon"}
ICON_ANNOTS = {"Text", "FileAttachment", "Sound", "Stamp"}
LINE_END_NAMES = [
    "None",
    "Square",
    "Circle",
    "Diamond",
    "OpenArrow",
    "ClosedArrow",
    "Butt",
    "ROpenArrow",
    "RClosedArrow",
    "Slash",
]
WIDGET_TYPES = {
    "Text": "text",
    "CheckBox": "checkbox",
    "RadioButton": "radio",
    "ComboBox": "combo",
    "ListBox": "list",
    "Signature": "signature",
    "Button": "button",
}
FLAG_READONLY = 1
FLAG_REQUIRED = 2
FLAG_MULTILINE = 4096
FLAG_PASSWORD = 8192
FLAG_COMB = 16777216
FLAG_EDIT = 1 << 18
FLAG_MULTISELECT = 1 << 21
RENDER_INVISIBLE = 3
RENDER_VISIBLE = (0, 1, 2)


def strip_subset(name):
    """Drop the 'ABCDEF+' subset prefix from a BaseFont name."""
    if len(name) > 7 and name[6] == "+" and name[:6].isalpha() and name[:6].isupper():
        return name[7:]
    return name


def open_document(fitz, path, password):
    try:
        doc = fitz.open(path)
    except Exception as exc:  # noqa: BLE001
        raise InputError(f"cannot open PDF: {exc}", "INVALID_PDF") from None
    if not doc.is_pdf:
        doc.close()
        raise InputError("not a PDF document", "INVALID_PDF")
    encrypted = bool(doc.needs_pass)
    if encrypted:
        if not password:
            doc.close()
            raise InputError("password required", "PASSWORD_REQUIRED")
        if not doc.authenticate(password):
            doc.close()
            raise InputError("wrong password", "WRONG_PASSWORD")
    return doc, encrypted


def font_entries(page):
    """(xref, embedded, basefont, resource name) for each font a page references."""
    return [(e[0], e[1] != "n/a", e[3], e[4]) for e in page.get_fonts(full=True)]


def normalise_font_name(name):
    """Compare key for font names: PyMuPDF writes "Nimbus Roman Regular" as the
    BaseFont of a font whose spans report "NimbusRoman-Regular"."""
    key = strip_subset(name).lower().replace(" ", "").replace("-", "").replace("_", "")
    return key[: -len("regular")] if key.endswith("regular") and key != "regular" else key


def embedded_font_names(doc, xref):
    """Names the embedded font file itself reports, or [] when unreadable."""
    try:
        buffer = doc.extract_font(xref)[3]
        if not buffer:
            return []
        return [load_fitz().Font(fontbuffer=buffer).name]
    except Exception as exc:  # noqa: BLE001
        print(f"doc_editor_inspect: cannot read font {xref}: {exc}", file=sys.stderr)
        return []


def match_font(entries, span_font, names_for=None):
    """(xref, embedded) for a span's font name, or (None, False) when unknown.

    MuPDF reports span fonts without their subset prefix, so two subsets of one
    family collide. An exact name match wins, then a unique prefix-stripped
    match, then a unique match on normalised names (BaseFont plus the name the
    embedded font file reports, via `names_for(xref)`); any remaining ambiguity
    yields no xref rather than a wrong one.
    """
    exact = [e for e in entries if span_font in (e[2], e[3])]
    candidates = exact or [e for e in entries if strip_subset(e[2]) == span_font]
    if not candidates:
        wanted = normalise_font_name(span_font)
        candidates = [
            e
            for e in entries
            if wanted in {normalise_font_name(n) for n in [e[2], *(names_for(e[0]) if names_for else [])]}
        ]
    if len({e[0] for e in candidates}) != 1:
        return None, False
    return candidates[0][0], candidates[0][1]


def trace_boxes(page):
    """(invisible boxes, visible boxes) of text runs, from the text trace."""
    invisible, visible = [], []
    for trace in page.get_texttrace():
        if not trace.get("chars"):
            continue
        if trace["type"] == RENDER_INVISIBLE:
            invisible.append(trace["bbox"])
        elif trace["type"] in RENDER_VISIBLE:
            visible.append(trace["bbox"])
    return invisible, visible


def _contains(box, x, y):
    return box[0] - 1 <= x <= box[2] + 1 and box[1] - 1 <= y <= box[3] + 1


def is_invisible(bbox, invisible, visible, text="x"):
    """A span is hidden text when its center sits in an invisible run and no visible one.

    MuPDF synthesizes a space span in the gap between two runs on one line, and
    that gap belongs to no trace. A whitespace-only span therefore takes its
    side from the runs on its row: invisible when only invisible runs cross it.
    """
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    if not text.strip():
        row = [b for b in invisible + visible if b[1] - 1 <= cy <= b[3] + 1]
        return bool(row) and not any(b in visible for b in row)
    if not any(_contains(b, cx, cy) for b in invisible):
        return False
    return not any(_contains(b, cx, cy) for b in visible)


def inspect_spans(fitz, page, index):
    fonts = font_entries(page)
    names_cache = {}

    def names_for(xref):
        if xref not in names_cache:
            names_cache[xref] = embedded_font_names(page.parent, xref)
        return names_cache[xref]

    invisible, visible = trace_boxes(page)
    flags = fitz.TEXT_PRESERVE_WHITESPACE | fitz.TEXT_MEDIABOX_CLIP
    spans = []
    for b, block in enumerate(page.get_text("dict", flags=flags)["blocks"]):
        if block.get("type") != 0:
            continue
        for ln, line in enumerate(block["lines"]):
            line_id = f"{index}:{b}:{ln}"
            for sp, span in enumerate(line["spans"]):
                if not span["text"]:
                    continue
                xref, embedded = match_font(fonts, span["font"], names_for)
                bbox = span["bbox"]
                spans.append(
                    {
                        "id": f"{line_id}:{sp}",
                        "text": span["text"],
                        "bbox": {"x0": bbox[0], "y0": bbox[1], "x1": bbox[2], "y1": bbox[3]},
                        "origin": {"x": span["origin"][0], "y": span["origin"][1]},
                        "dir": [float(line["dir"][0]), float(line["dir"][1])],
                        "font": {
                            "name": span["font"],
                            "xref": xref,
                            "flags": int(span["flags"]),
                            "size": float(span["size"]),
                            "color": int_to_hex(span["color"]),
                            "embedded": embedded,
                            "ascender": float(span["ascender"]),
                            "descender": float(span["descender"]),
                        },
                        "invisible": is_invisible(bbox, invisible, visible, span["text"]),
                        "lineId": line_id,
                    }
                )
    return spans


def widget_value(widget, kind, on_state):
    value = widget.field_value
    if kind in ("checkbox", "radio"):
        return value not in (None, False, "", "Off") and value == on_state
    if kind == "list":
        if value in (None, ""):
            return []
        return [str(v) for v in value] if isinstance(value, (list, tuple)) else [str(value)]
    if kind == "signature":
        return ""
    return "" if value in (None, False) else str(value)


def widget_options(doc, widget):
    """The /Opt entries of a choice field as [{"value", "label"}]. An entry is
    either a string (export and display alike) or an [export, display] pair;
    /Opt is inheritable. Widget.choice_values flattens a pair into the text of
    a Python tuple, so the object is read directly."""
    fitz = load_fitz()
    mupdf = fitz.mupdf
    pdf = fitz._as_pdf_document(doc)
    xref = widget.xref
    for _ in range(32):
        obj = mupdf.pdf_load_object(pdf, xref)
        opt = mupdf.pdf_dict_gets(obj, "Opt")
        if opt.m_internal and mupdf.pdf_is_array(opt):
            return [_option_entry(mupdf, mupdf.pdf_array_get(opt, i)) for i in range(mupdf.pdf_array_len(opt))]
        parent = mupdf.pdf_dict_gets(obj, "Parent")
        if not parent.m_internal:
            break
        xref = mupdf.pdf_to_num(parent)
    return []


def _option_entry(mupdf, entry):
    if mupdf.pdf_is_array(entry):
        export = mupdf.pdf_to_text_string(mupdf.pdf_array_get(entry, 0))
        label = mupdf.pdf_to_text_string(mupdf.pdf_array_get(entry, 1))
        return {"value": export, "label": label}
    text = mupdf.pdf_to_text_string(entry)
    return {"value": text, "label": text}


_ALIGNMENTS = ("left", "center", "right")


def inherited_int(doc, widget, key):
    """An integer entry of the field, taken from the nearest ancestor that has it (0 when none)."""
    fitz = load_fitz()
    mupdf = fitz.mupdf
    pdf = fitz._as_pdf_document(doc)
    xref = widget.xref
    for _ in range(32):
        obj = mupdf.pdf_load_object(pdf, xref)
        entry = mupdf.pdf_dict_gets(obj, key)
        if entry.m_internal and mupdf.pdf_is_number(entry):
            return mupdf.pdf_to_int(entry)
        parent = mupdf.pdf_dict_gets(obj, "Parent")
        if not parent.m_internal:
            break
        xref = mupdf.pdf_to_num(parent)
    return 0


def font_family(doc, widget):
    """helv, tiro or cour from the /DA font: a standard resource name directly, or
    the BaseFont of the /AcroForm /DR font the name points at."""
    name = (widget.text_font or "").lstrip("/")
    base = name
    kind, value = doc.xref_get_key(doc.pdf_catalog(), f"AcroForm/DR/Font/{name}")
    if kind == "xref":
        base = doc.xref_get_key(int(value.split()[0]), "BaseFont")[1].lstrip("/")
    lowered = base.lower()
    if lowered.startswith(("tiro", "times")):
        return "tiro"
    if lowered.startswith("cour"):
        return "cour"
    return "helv"


def mk_rotation(doc, xref):
    """/MK /R: how far the widget's content is turned counterclockwise (0, 90, 180 or 270)."""
    kind, value = doc.xref_get_key(xref, "MK/R")
    if kind != "int":
        return 0
    return (round(int(value) / 90) * 90) % 360


def inspect_widgets(page):
    result = []
    for widget in page.widgets() or []:
        kind = WIDGET_TYPES.get(widget.field_type_string, "unknown")
        on_state = widget.on_state() if kind in ("checkbox", "radio") else None
        if isinstance(on_state, str):
            on_state = decode_name(on_state)
        flags = widget.field_flags or 0
        options = widget_options(page.parent, widget) if kind in ("combo", "list") else []
        result.append(
            {
                "xref": widget.xref,
                "name": widget.field_name or "",
                "fieldType": kind,
                "rect": rect_dict(widget.rect),
                "value": widget_value(widget, kind, on_state if isinstance(on_state, str) else None),
                "options": options,
                "onState": on_state if isinstance(on_state, str) else None,
                "required": bool(flags & FLAG_REQUIRED),
                "readOnly": bool(flags & FLAG_READONLY),
                "multiline": bool(flags & FLAG_MULTILINE),
                "comb": bool(flags & FLAG_COMB),
                "password": bool(flags & FLAG_PASSWORD),
                "maxLength": int(widget.text_maxlen or 0),
                "fontSize": float(widget.text_fontsize or 0),
                "textColor": rgb_to_hex(widget.text_color) or "#000000",
                "tooltip": widget.field_label or "",
                "multiSelect": kind == "list" and bool(flags & FLAG_MULTISELECT),
                "editable": kind == "combo" and bool(flags & FLAG_EDIT),
                "alignment": _ALIGNMENTS[min(max(inherited_int(page.parent, widget, "Q"), 0), 2)],
                "fontFamily": font_family(page.parent, widget),
                "rotation": mk_rotation(page.parent, widget.xref),
            }
        )
    return result


def appearance_png(fitz, annot, scale):
    rect = annot.rect
    if rect.is_empty or rect.is_infinite or rect.width <= 0 or rect.height <= 0:
        return None
    pixels = rect.width * rect.height * scale * scale
    if pixels > APPEARANCE_MAX_PIXELS:
        scale *= math.sqrt(APPEARANCE_MAX_PIXELS / pixels)
    try:
        pix = annot.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=True)
        return "data:image/png;base64," + base64.b64encode(pix.tobytes("png")).decode("ascii")
    except Exception as exc:  # noqa: BLE001
        print(f"doc_editor_inspect: no appearance for annot {annot.xref}: {exc}", file=sys.stderr)
        return None


def annot_rd(doc, xref):
    """The /RD rectangle differences [left, top, right, bottom] of an
    annotation (how far the shape sits inside /Rect), or None when absent."""
    kind, value = doc.xref_get_key(xref, "RD")
    if kind != "array":
        return None
    try:
        numbers = [float(v) for v in value.strip("[]").split()]
    except ValueError:
        return None
    return numbers if len(numbers) == 4 else None


def annot_state(doc, xref):
    kind, value = doc.xref_get_key(xref, "State")
    return value if kind in ("string", "name") and value else None


def inspect_annot(fitz, doc, annot, scale):
    type_name = annot.type[1]
    info = annot.info or {}
    colors = annot.colors or {}
    border = annot.border or {}
    opacity = annot.opacity
    dashes = border.get("dashes") or None
    entry = {
        "xref": annot.xref,
        "type": type_name,
        "rect": rect_dict(annot.rect),
        "color": rgb_to_hex(colors.get("stroke")),
        "fill": rgb_to_hex(colors.get("fill")),
        "opacity": float(opacity) if opacity is not None and opacity >= 0 else 1.0,
        "width": float(border.get("width") or 0),
        "dash": [float(d) for d in dashes] if dashes else None,
        "contents": info.get("content") or "",
        "author": info.get("title") or "",
        "created": info.get("creationDate") or "",
        "modified": info.get("modDate") or "",
        "rd": annot_rd(doc, annot.xref) if type_name in RD_ANNOTS else None,
        "irtXref": annot.irt_xref or None,
        "state": annot_state(doc, annot.xref),
        "appearance": None,
    }
    vertices = annot.vertices
    if type_name in MARKUP_QUADS and vertices:
        entry["quads"] = [
            [point_dict(fitz.Point(p)) for p in vertices[i : i + 4]]
            for i in range(0, len(vertices) - 3, 4)
        ]
    elif type_name in POINT_ANNOTS and vertices:
        entry["points"] = [point_dict(fitz.Point(p)) for p in vertices]
    elif type_name == "Ink" and vertices:
        entry["inkList"] = [[point_dict(fitz.Point(p)) for p in stroke] for stroke in vertices]
    if type_name in ("Line", "PolyLine") and annot.line_ends:
        entry["lineEnds"] = [
            LINE_END_NAMES[e] if 0 <= e < len(LINE_END_NAMES) else "None" for e in annot.line_ends
        ]
    if type_name in ICON_ANNOTS and info.get("name"):
        entry["icon"] = info["name"]
    clouds = border.get("clouds")
    if clouds is not None and clouds > 0:
        entry["clouds"] = int(clouds)
    if type_name in APPEARANCE_TYPES:
        entry["appearance"] = appearance_png(fitz, annot, scale)
    return entry


def inspect_annots(fitz, doc, page, scale):
    result = []
    for annot in page.annots() or []:
        if annot.type[1] in SKIPPED_ANNOTS:
            continue
        result.append(inspect_annot(fitz, doc, annot, scale))
    return result


def inspect_links(fitz, page):
    links = []
    for link in page.get_links():
        kind = link.get("kind")
        entry = {"xref": link.get("xref", 0), "rect": rect_dict(link["from"]), "kind": "other"}
        if kind == fitz.LINK_URI:
            entry["kind"] = "uri"
            entry["uri"] = link.get("uri", "")
        elif kind == fitz.LINK_GOTO:
            entry["kind"] = "goto"
            entry["page"] = int(link.get("page", -1))
        links.append(entry)
    return links


def media_frame(fitz, page):
    """The MediaBox in the frame page.cropbox uses (x as PDF x, y down from
    the MediaBox top). page.mediabox keeps PDF y values instead, which differ
    from that frame whenever the MediaBox does not start at y 0."""
    mb = page.mediabox
    return fitz.Rect(mb.x0, 0, mb.x1, mb.height)


def inspect_page(fitz, doc, index, scale):
    page = doc[index]
    rotation = page.rotation
    page.set_rotation(0)
    return {
        "index": index,
        "rotation": rotation,
        "rect": rect_dict(page.rect),
        "mediabox": rect_dict(media_frame(fitz, page)),
        "cropbox": rect_dict(page.cropbox),
        "transform": [float(v) for v in page.transformation_matrix],
        "label": page.get_label() or "",
        "spans": inspect_spans(fitz, page, index),
        "widgets": inspect_widgets(page),
        "annots": inspect_annots(fitz, doc, page, scale),
        "links": inspect_links(fitz, page),
    }


def build_outline(toc):
    """Nest get_toc(simple=False) rows by level."""
    root = {"children": []}
    stack = [(0, root)]
    for level, title, page, dest in toc:
        item = {
            "title": title,
            "page": page - 1 if page and page > 0 else -1,
            "y": float(dest["to"].y) if dest.get("to") is not None else None,
            "children": [],
        }
        while stack[-1][0] >= level:
            stack.pop()
        stack[-1][1]["children"].append(item)
        stack.append((level, item))
    return root["children"]


def attachments(doc):
    result = []
    for name in doc.embfile_names():
        info = doc.embfile_info(name)
        result.append(
            {
                "name": name,
                "filename": info.get("ufilename") or info.get("filename") or name,
                "size": int(info.get("size") or 0),
                "description": info.get("description") or "",
            }
        )
    return result


def has_signature_value(doc, widget):
    return doc.xref_get_key(widget.xref, "V")[0] not in ("null", "")


def has_signatures(doc):
    """True when some signature field carries a value.

    /SigFlags is not used: PyMuPDF sets it as soon as an empty signature field
    is added, so it would report unsigned forms as signed.
    """
    for page in doc:
        for widget in page.widgets() or []:
            if widget.field_type_string == "Signature" and has_signature_value(doc, widget):
                return True
    return False


def is_scanned(doc):
    """First pages carry no text at all and a page-sized image.

    Invisible text counts as text: an OCR layer (ours or ocrmypdf's) makes the
    page editable, so the "make editable" prompt must not come back.
    """
    count = min(doc.page_count, SCAN_PAGES)
    if count == 0:
        return False
    for index in range(count):
        page = doc[index]
        invisible, visible = trace_boxes(page)
        if visible or invisible:
            return False
        area = page.rect.width * page.rect.height
        covered = any(
            fitz_rect_area(page.rect, info["bbox"]) > SCAN_COVERAGE * area
            for info in page.get_image_info()
        )
        if not covered:
            return False
    return True


def fitz_rect_area(page_rect, bbox):
    x0, y0 = max(page_rect.x0, bbox[0]), max(page_rect.y0, bbox[1])
    x1, y1 = min(page_rect.x1, bbox[2]), min(page_rect.y1, bbox[3])
    return max(0.0, x1 - x0) * max(0.0, y1 - y0)


def field_names(doc):
    """Every form field of the document once, in page order: a radio group or a
    field split over several widgets lists a single name."""
    seen = {}
    for page in doc:
        for widget in page.widgets() or []:
            name = widget.field_name or ""
            if name and name not in seen:
                seen[name] = WIDGET_TYPES.get(widget.field_type_string, "unknown")
    return [{"name": name, "fieldType": kind} for name, kind in seen.items()]


def inspect_document(doc, encrypted):
    meta = doc.metadata or {}
    catalog = doc.pdf_catalog()
    form = bool(doc.is_form_pdf)
    return {
        "pageCount": doc.page_count,
        "metadata": {
            key: meta.get(key) or ""
            for key in ("title", "author", "subject", "keywords", "creator", "producer")
        },
        "outline": build_outline(doc.get_toc(simple=False)),
        "attachments": attachments(doc),
        "layers": [
            {"xref": xref, "name": layer.get("name") or "", "on": bool(layer.get("on"))}
            for xref, layer in sorted((doc.get_ocgs() or {}).items())
        ],
        "pageLabels": [
            {
                "startPage": int(label.get("startpage", 0)),
                "style": label.get("style") or "",
                "prefix": label.get("prefix") or "",
                "firstNumber": int(label.get("firstpagenum", 1)),
            }
            for label in doc.get_page_labels() or []
        ],
        "fieldNames": field_names(doc) if form else [],
        "flags": {
            "tagged": doc.xref_get_key(catalog, "StructTreeRoot")[0] != "null",
            "xfa": form and doc.xref_get_key(catalog, "AcroForm/XFA")[0] != "null",
            "hasSignatures": has_signatures(doc),
            "hasForms": form,
            "encrypted": encrypted,
            "scanned": is_scanned(doc),
        },
    }


def page_range(spec, page_count):
    """null: every page; []: no page detail (document section only, used for
    inserted-PDF assets); [from, to]: 0-based inclusive."""
    if spec is None:
        return range(page_count)
    if isinstance(spec, (list, tuple)) and len(spec) == 0:
        return range(0)
    if not isinstance(spec, (list, tuple)) or len(spec) != 2:
        raise InputError("pages must be [from, to]", "INVALID_SETTINGS")
    first, last = int(spec[0]), int(spec[1])
    if first < 0 or last < first or last >= page_count:
        raise InputError(f"page range out of bounds (0..{page_count - 1})", "PAGE_OUT_OF_RANGE")
    return range(first, last + 1)


def main(args):
    fitz = load_fitz()
    path = args.get("input")
    if not path:
        raise InputError("missing input", "INVALID_SETTINGS")
    scale = float(args.get("appearanceScale") or 2)
    doc, encrypted = open_document(fitz, path, args.get("password"))
    try:
        pages = [
            inspect_page(fitz, doc, index, scale)
            for index in page_range(args.get("pages"), doc.page_count)
        ]
        document = inspect_document(doc, encrypted) if args.get("includeDocument") else None
        return {"document": document, "pages": pages}
    finally:
        doc.close()


if __name__ == "__main__":
    run(main)
