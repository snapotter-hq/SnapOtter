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
          widget {name, value}, image count per page, links as {rect, uri, page} (page is the
          0-based target). cropbox and mediabox are [x0,y0,x1,y1] in the unrotated y-down
          frame, rect is the displayed (rotated) page rectangle.
  textin  {"pdf","page","rect": [x0,y0,x1,y1]} -> text inside that box of the unrotated page.
"""
import json
import sys

import fitz


def build(op):
    doc = fitz.open()
    for spec in op["pages"]:
        page = doc.new_page(width=spec.get("width", 595), height=spec.get("height", 842))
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
        if spec.get("cropbox"):
            page.set_cropbox(fitz.Rect(*spec["cropbox"]))
        if spec.get("rotation"):
            page.set_rotation(spec["rotation"])
    doc.save(op["out"])
    return {"ok": True}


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
                "widgets": [{"name": w.field_name, "value": w.field_value} for w in page.widgets()],
                "images": len(page.get_images()),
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
    return {"needsPass": needs_pass, "pages": pages}


def textin(op):
    page = fitz.open(op["pdf"])[op["page"]]
    return {"text": page.get_textbox(fitz.Rect(*op["rect"]))}


if __name__ == "__main__":
    op = json.loads(sys.argv[1])
    ops = {"build": build, "ink": ink, "text": text, "image": image, "pixel": pixel, "pdf": pdf, "textin": textin}
    print(json.dumps(ops[op["op"]](op)))
