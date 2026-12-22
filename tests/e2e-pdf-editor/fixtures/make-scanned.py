"""Write a scanned-looking PDF for the OCR e2e: each page is one full-page
image of rendered text, with no text layer.

argv: out path, then a JSON spec {"rotate": 0|90|180|270, "lines": [str, ...]}.
Lines are drawn large and black on white, one per row, so Tesseract reads them
the same way on every machine. With a rotation the image is stored turned the
other way, so the page reads upright once the viewer applies /Rotate, the way
a scanner fed sideways writes it.
"""
import json
import sys

import fitz

WIDTH, HEIGHT = 595, 842
SIZE = 28
DPI = 200


def upright_pixmap(lines):
    scratch = fitz.open()
    page = scratch.new_page(width=WIDTH, height=HEIGHT)
    for row, line in enumerate(lines):
        page.insert_text((72, 120 + row * 2.2 * SIZE), line, fontsize=SIZE, fontname="helv")
    pix = page.get_pixmap(dpi=DPI)
    scratch.close()
    return pix


def main(out, spec):
    rotate = int(spec.get("rotate", 0))
    pix = upright_pixmap(spec["lines"])
    doc = fitz.open()
    quarter = rotate in (90, 270)
    page = doc.new_page(width=HEIGHT if quarter else WIDTH, height=WIDTH if quarter else HEIGHT)
    # insert_image turns the picture counterclockwise by `rotate`; /Rotate then
    # turns the page clockwise by the same amount, so the text reads upright.
    page.insert_image(page.rect, pixmap=pix, rotate=rotate)
    page.set_rotation(rotate)
    doc.save(out, garbage=3, deflate=True)
    doc.close()


if __name__ == "__main__":
    main(sys.argv[1], json.loads(sys.argv[2]))
