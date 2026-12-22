"""PyMuPDF probe for PDF tests. argv[1] is a JSON op, stdout one JSON line.
  build   {"out", "pages": [{"words": [{"text","x","y","size"?,"font"?}], "rotation", "cropbox",
          "image": {"rect": [x0,y0,x1,y1], "rgb": [r,g,b]}, "links": [{"rect", "uri"}]}]}
          Content is placed in unrotated mediabox space BEFORE the cropbox and
          rotation are applied, like a scanner or a producer would. "font" is a
          PyMuPDF font name (default helv; "china-s" for the built-in CJK font).
  ink     {"pdf","page","color": "dark"|"red"|"blue"} -> bbox of that colour in
          the page as displayed at 72 dpi, plus the displayed size.
  text    {"pdf"} -> text per page.
  pixel   {"pdf","page","x","y"} -> rgb of one pixel of the page as displayed at 72 dpi.
  image   {"pdf","page","index","x","y"} -> rgb of one pixel of one page image.
  pdf     {"pdf","password"} -> {"needsPass", "pages": [{"text", "annots", "widgets",
          "images", "rotation", "links", "cropbox", "mediabox", "rect"}]}: annot type names,
          widget {name, value}, image count per page and "imageRects" (image bboxes, unrotated), links as {rect, uri, page} (page is the
          0-based target). cropbox and mediabox are [x0,y0,x1,y1] in the unrotated y-down
          frame, rect is the displayed (rotated) page rectangle. Also "metadata"
          (PyMuPDF doc.metadata) and "toc" (doc.get_toc(): [level, title, page]), "labels" (the page
          labels as PyMuPDF reads them), "embfiles" ([{name, size, desc, text}]) and "ocgs" ([{name, on}]).
          Build also takes "embfiles" ([{name, text, desc?}]), "ocgs" ([{name, on?}]) and per page
          "rects" ([{rect, rgb, ocg?}]: a filled rectangle, in layer number `ocg` when given).
  textin  {"pdf","page","rect": [x0,y0,x1,y1]} -> text inside that box of the unrotated page.
  annots  {"pdf"} -> per page, every annotation: {xref, type, rect, contents, author, irt,
          state, icon, quads (markup quad bounding boxes), words (page words any quad
          touches), hidden (Hidden flag), vertices (ink strokes / line points), line_ends,
          border_effect (/BE), intent (/IT), stroke, fill, width, opacity, has_appearance,
          subject, name}. Build pages may carry "annots": [{"type":
          "highlight"|"underline"|"strikeout"|"squiggly"|"note"|"ink"|"square"|"circle"|
          "line"|"polygon"|"freetext"|"stamp", "rect" | "point" | "points" | "strokes",
          "arrow", "cloud", "text" (freetext), "stamp" (preset index), "color" [r,g,b],
          "width", "contents", "author", "replies": [{"contents", "author"}]}], placed
          before rotation. A top-level "metadata" dict (title, author, subject,
          keywords) is written as the document info, and a top-level "toc"
          ([[level, title, page], ...], 1-based pages) as the outline.
          Build pages may also carry "widgets": [{"type": "text"|"checkbox"|"combo"|"list"|"signature",
          "name", "rect", "value", "options", "flags", "export" (checkbox on-state)}] and "radioGroups": [{"name",
          "buttons": [{"rect", "export"}], "selected"}] (one parent field whose kids have
          their export value as on-state, as Acrobat writes them). A top-level "xfa": true
          adds an /XFA entry to the AcroForm.
          pdf widgets also report type, options, onState, flags, tooltip, maxLength, rect,
          xref, caption and action (the /A /S name, with "uri" for URI actions).
"""
import json
import re
import sys

import fitz


def build(op):
    doc = fitz.open()
    ocgs = [doc.add_ocg(o["name"], on=o.get("on", True)) for o in op.get("ocgs") or []]
    for spec in op["pages"]:
        page = doc.new_page(width=spec.get("width", 595), height=spec.get("height", 842))
        for r in spec.get("rects", []):
            oc = ocgs[r["ocg"]] if r.get("ocg") is not None else 0
            page.draw_rect(fitz.Rect(*r["rect"]), color=None, fill=[c / 255 for c in r["rgb"]], oc=oc)
        for w in spec.get("words", []):
            page.insert_text(
                (w["x"], w["y"]), w["text"], fontsize=w.get("size", 24), fontname=w.get("font", "helv")
            )
        img = spec.get("image")
        if img:
            pm = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 100, 100), False)
            pm.set_rect(pm.irect, tuple(img["rgb"]))
            page.insert_image(fitz.Rect(*img["rect"]), pixmap=pm)
        for link in spec.get("links", []):
            page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(*link["rect"]), "uri": link["uri"]})
        for a in spec.get("annots", []):
            add_annot(page, a)
        for w in spec.get("widgets", []):
            add_widget(page, w)
        for group in spec.get("radioGroups", []):
            add_radio_group(doc, page, group)
        if spec.get("cropbox"):
            page.set_cropbox(fitz.Rect(*spec["cropbox"]))
        if spec.get("rotation"):
            page.set_rotation(spec["rotation"])
    if op.get("xfa"):
        cat = doc.pdf_catalog()
        stream = doc.get_new_xref()
        doc.update_object(stream, "<<>>")
        doc.update_stream(stream, b"<xdp:xdp xmlns:xdp='http://ns.adobe.com/xdp/'/>")
        doc.xref_set_key(cat, "AcroForm/XFA", f"[(xdp:xdp) {stream} 0 R]")
    if op.get("metadata"):
        doc.set_metadata(op["metadata"])
    if op.get("toc"):
        doc.set_toc(op["toc"])
    for item in op.get("embfiles") or []:
        doc.embfile_add(item["name"], item["text"].encode(), filename=item["name"], desc=item.get("desc", ""))
    doc.save(op["out"])
    return {"ok": True}


WIDGET_KINDS = {
    "text": "PDF_WIDGET_TYPE_TEXT",
    "checkbox": "PDF_WIDGET_TYPE_CHECKBOX",
    "combo": "PDF_WIDGET_TYPE_COMBOBOX",
    "list": "PDF_WIDGET_TYPE_LISTBOX",
    "signature": "PDF_WIDGET_TYPE_SIGNATURE",
}


def add_widget(page, spec):
    w = fitz.Widget()
    w.field_type = getattr(fitz, WIDGET_KINDS[spec["type"]])
    w.field_name = spec["name"]
    w.rect = fitz.Rect(*spec["rect"])
    if spec.get("options"):
        w.choice_values = spec["options"]
    if spec.get("flags"):
        w.field_flags = spec["flags"]
    if spec["type"] == "checkbox":
        w.field_value = False
    elif spec.get("value") is not None:
        w.field_value = spec["value"]
    w.text_fontsize = spec.get("fontSize", 0)
    xref = page.add_widget(w).xref
    export = spec.get("export")
    if spec["type"] == "checkbox" and export and export != "Yes":
        doc = page.parent
        off = doc.xref_get_key(xref, "AP/N/Off")[1]
        on = doc.xref_get_key(xref, "AP/N/Yes")[1]
        doc.xref_set_key(xref, "AP/N", f"<</Off {off} /{export} {on}>>")


def add_radio_group(doc, page, group):
    """One parent field with bare widget kids, each kid's on-state its export value."""
    kids = []
    for i, button in enumerate(group["buttons"]):
        w = fitz.Widget()
        w.field_type = fitz.PDF_WIDGET_TYPE_RADIOBUTTON
        w.field_name = f"{group['name']}-tmp{i}"
        w.rect = fitz.Rect(*button["rect"])
        w.field_value = False
        xref = page.add_widget(w).xref
        off = doc.xref_get_key(xref, "AP/N/Off")[1]
        on = doc.xref_get_key(xref, "AP/N/Yes")[1]
        doc.xref_set_key(xref, "AP/N", f"<</Off {off} /{button['export']} {on}>>")
        kids.append((xref, button["export"]))
    cat = doc.pdf_catalog()
    parent = doc.get_new_xref()
    refs = " ".join(f"{x} 0 R" for x, _e in kids)
    selected = group.get("selected")
    value = f"/{selected}" if selected else "/Off"
    doc.update_object(parent, f"<</FT/Btn/Ff 49152/T({group['name']})/V{value}/Kids[{refs}]>>")
    kid_xrefs = {x for x, _e in kids}
    kind, fields = doc.xref_get_key(cat, "AcroForm/Fields")
    listed = [int(n) for n in re.findall(r"(\d+) 0 R", fields)] if kind == "array" else []
    keep = [x for x in listed if x not in kid_xrefs]
    for xref, export in kids:
        obj = fitz.mupdf.pdf_load_object(fitz._as_pdf_document(doc), xref)
        for key in ("T", "FT", "Ff", "V"):
            fitz.mupdf.pdf_dict_dels(obj, key)
        doc.xref_set_key(xref, "Parent", f"{parent} 0 R")
        doc.xref_set_key(xref, "AS", f"/{export}" if export == selected else "/Off")
    doc.xref_set_key(cat, "AcroForm/Fields", "[" + " ".join(f"{x} 0 R" for x in [*keep, parent]) + "]")


def widget_info(doc, w):
    kind, action = doc.xref_get_key(w.xref, "A/S")
    uri = doc.xref_get_key(w.xref, "A/URI")
    on_state = w.on_state() if w.field_type_string in ("CheckBox", "RadioButton") else None
    return {
        "name": w.field_name,
        "value": w.field_value,
        "type": w.field_type_string,
        "options": w.choice_values or [],
        "onState": on_state if isinstance(on_state, str) else None,
        "flags": w.field_flags or 0,
        "tooltip": w.field_label or "",
        "maxLength": w.text_maxlen or 0,
        "rect": list(w.rect),
        "xref": w.xref,
        "caption": w.button_caption or "",
        "action": action.lstrip("/") if kind == "name" else None,
        "uri": uri[1].strip("()") if uri[0] == "string" else None,
    }


MARKUP_ADD = {
    "highlight": "add_highlight_annot",
    "underline": "add_underline_annot",
    "strikeout": "add_strikeout_annot",
    "squiggly": "add_squiggly_annot",
}


def add_annot(page, spec):
    kind = spec["type"]
    pts = [fitz.Point(*p) for p in spec.get("points", [])]
    if kind == "note":
        annot = page.add_text_annot(fitz.Point(*spec["point"]), spec.get("contents", ""))
    elif kind == "ink":
        annot = page.add_ink_annot([[tuple(p) for p in stroke] for stroke in spec["strokes"]])
    elif kind == "square":
        annot = page.add_rect_annot(fitz.Rect(*spec["rect"]))
    elif kind == "circle":
        annot = page.add_circle_annot(fitz.Rect(*spec["rect"]))
    elif kind == "line":
        annot = page.add_line_annot(pts[0], pts[1])
        if spec.get("arrow"):
            annot.set_line_ends(fitz.PDF_ANNOT_LE_NONE, fitz.PDF_ANNOT_LE_OPEN_ARROW)
    elif kind == "polygon":
        annot = page.add_polygon_annot(pts)
        if spec.get("cloud"):
            annot.set_border(clouds=2)
    elif kind == "freetext":
        annot = page.add_freetext_annot(fitz.Rect(*spec["rect"]), spec.get("text", ""), fontsize=12)
    elif kind == "stamp":
        annot = page.add_stamp_annot(fitz.Rect(*spec["rect"]), stamp=spec.get("stamp", 0))
    else:
        annot = getattr(page, MARKUP_ADD[kind])(quads=fitz.Rect(*spec["rect"]))
    if spec.get("color") and kind not in ("freetext", "stamp"):
        annot.set_colors(stroke=tuple(spec["color"]))
    if spec.get("width") is not None:
        annot.set_border(width=spec["width"])
    contents = spec.get("contents", spec.get("text", "") if kind == "freetext" else "")
    annot.set_info(content=contents, title=spec.get("author", ""))
    annot.update()
    for reply in spec.get("replies", []):
        r = page.add_text_annot(annot.rect.tl, reply["contents"])
        r.set_irt_xref(annot.xref)
        r.set_info(content=reply["contents"], title=reply.get("author", ""))
        r.update()


def annots(op):
    doc = fitz.open(op["pdf"])
    pages = []
    for page in doc:
        words = page.get_text("words")
        entries = []
        for a in page.annots():
            kind, state = doc.xref_get_key(a.xref, "State")
            quads = []
            if a.type[1] in ("Highlight", "Underline", "StrikeOut", "Squiggly") and a.vertices:
                v = a.vertices
                quads = [fitz.Quad(v[i : i + 4]).rect for i in range(0, len(v) - 3, 4)]
            hit = sorted(
                {w[4] for w in words for q in quads if fitz.Rect(w[:4]).intersects(q)}
            )
            vertices = a.vertices or []
            ap_kind, _ = doc.xref_get_key(a.xref, "AP/N")
            entries.append(
                {
                    "xref": a.xref,
                    "type": a.type[1],
                    "rect": list(a.rect),
                    "contents": a.info.get("content", ""),
                    "author": a.info.get("title", ""),
                    "irt": a.irt_xref or None,
                    "state": state if kind != "null" else None,
                    "icon": a.info.get("name") or None,
                    "quads": [list(q) for q in quads],
                    "words": hit,
                    "hidden": bool(a.flags & fitz.PDF_ANNOT_IS_HIDDEN),
                    # Drawing annotations: ink strokes are lists of points, line
                    # and polygon vertices a flat list of points.
                    "vertices": [
                        [list(p) for p in v] if v and isinstance(v[0], (list, tuple)) else list(v)
                        for v in vertices
                    ],
                    "line_ends": list(a.line_ends) if a.line_ends else None,
                    "border_effect": doc.xref_get_key(a.xref, "BE")[1] if doc.xref_get_key(a.xref, "BE")[0] != "null" else None,
                    "intent": doc.xref_get_key(a.xref, "IT")[1] if doc.xref_get_key(a.xref, "IT")[0] != "null" else None,
                    "stroke": a.colors.get("stroke"),
                    "fill": a.colors.get("fill"),
                    "width": a.border.get("width"),
                    "opacity": a.opacity,
                    "has_appearance": ap_kind != "null",
                    "subject": a.info.get("subject", ""),
                    "name": a.info.get("name") or None,
                }
            )
        pages.append({"rotation": page.rotation, "annots": entries})
    return {"pages": pages}


def ink(op):
    doc = fitz.open(op["pdf"])
    page = doc[op["page"]]
    pix = page.get_pixmap(dpi=72, alpha=False)
    n, s = pix.n, pix.samples
    pred = {
        "dark": lambda r, g, b: r < 100 and g < 100 and b < 100,
        "red": lambda r, g, b: r > 200 and g < 60 and b < 60,
        "blue": lambda r, g, b: b > 200 and r < 60 and g < 60,
    }[op["color"]]
    xs, ys = [], []
    for y in range(pix.height):
        base = y * pix.stride
        for x in range(pix.width):
            i = base + x * n
            if pred(s[i], s[i + 1], s[i + 2]):
                xs.append(x)
                ys.append(y)
    box = [min(xs), min(ys), max(xs) + 1, max(ys) + 1] if xs else None
    return {"box": box, "width": pix.width, "height": pix.height}


def text(op):
    doc = fitz.open(op["pdf"])
    return {"pages": [p.get_text() for p in doc]}


def pixel(op):
    pix = fitz.open(op["pdf"])[op["page"]].get_pixmap(dpi=72, alpha=False)
    return {"rgb": list(pix.pixel(op["x"], op["y"]))}


def image(op):
    doc = fitz.open(op["pdf"])
    xref = doc[op["page"]].get_images(full=True)[op["index"]][0]
    pm = fitz.Pixmap(doc, xref)
    if pm.n > 3:
        pm = fitz.Pixmap(fitz.csRGB, pm)
    return {"rgb": list(pm.pixel(op["x"], op["y"])), "count": len(doc[op["page"]].get_images())}


def pdf(op):
    doc = fitz.open(op["pdf"])
    needs_pass = bool(doc.needs_pass)
    if needs_pass:
        if not op.get("password") or not doc.authenticate(op["password"]):
            return {"needsPass": True, "pages": []}
    pages = []
    for page in doc:
        pages.append(
            {
                "text": page.get_text(),
                "annots": [a.type[1] for a in page.annots()],
                "widgets": [widget_info(doc, w) for w in page.widgets()],
                "images": len(page.get_images()),
                "imageRects": [list(info["bbox"]) for info in page.get_image_info()],
                "rotation": page.rotation,
                "cropbox": list(page.cropbox),
                "mediabox": list(page.mediabox),
                "rect": list(page.rect),
                "links": [
                    {
                        "rect": list(link["from"]),
                        "uri": link.get("uri"),
                        "page": link.get("page") if link.get("kind") == fitz.LINK_GOTO else None,
                    }
                    for link in page.get_links()
                ],
            }
        )
    return {
        "needsPass": needs_pass,
        "pages": pages,
        "metadata": doc.metadata,
        "toc": doc.get_toc(),
        "labels": [page.get_label() for page in doc],
        "embfiles": [
            {"name": n, "size": doc.embfile_info(n).get("size"), "desc": doc.embfile_info(n).get("description"), "text": doc.embfile_get(n).decode("utf8", "replace")}
            for n in doc.embfile_names()
        ],
        "ocgs": [{"name": o.get("name"), "on": bool(o.get("on"))} for o in (doc.get_ocgs() or {}).values()],
    }


def textin(op):
    page = fitz.open(op["pdf"])[op["page"]]
    return {"text": page.get_textbox(fitz.Rect(*op["rect"]))}


if __name__ == "__main__":
    op = json.loads(sys.argv[1])
    ops = {"build": build, "ink": ink, "text": text, "image": image, "pixel": pixel, "pdf": pdf, "textin": textin, "annots": annots}
    print(json.dumps(ops[op["op"]](op)))
