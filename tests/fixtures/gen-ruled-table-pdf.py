"""Regenerate tests/fixtures/document/valid/ruled-table.pdf.

One page holding a 3x3 table drawn with ruling lines and a text layer, the
shape pdf-to-excel's default table mode can find. The generated tool matrices
need it as pdf-to-excel's positive control: every other PDF fixture is prose,
scans or forms, so the tool rightly refuses them all (#5821).
Run: python3 tests/fixtures/gen-ruled-table-pdf.py
"""
import os

import pymupdf

OUT = os.path.join(os.path.dirname(__file__), "document", "valid", "ruled-table.pdf")
CELLS = [["Name", "Qty", "Price"], ["Widget", "2", "9.99"], ["Gadget", "1", "24.50"]]
# Columns close to their text: a much wider cell makes the finder read the
# gap as extra empty columns.
X0, Y0, WIDTH, HEIGHT = 72, 72, 60, 24


def main():
    doc = pymupdf.open()
    page = doc.new_page()
    for row in range(len(CELLS) + 1):
        y = Y0 + row * HEIGHT
        page.draw_line((X0, y), (X0 + 3 * WIDTH, y))
    for column in range(4):
        x = X0 + column * WIDTH
        page.draw_line((x, Y0), (x, Y0 + len(CELLS) * HEIGHT))
    for row, values in enumerate(CELLS):
        for column, value in enumerate(values):
            page.insert_text(
                (X0 + column * WIDTH + 5, Y0 + row * HEIGHT + 16), value, fontsize=10
            )
    doc.set_metadata({"producer": "SnapOtter test fixture", "creator": "gen-ruled-table-pdf.py"})
    doc.save(OUT, garbage=4, deflate=True, no_new_id=True)
    doc.close()


if __name__ == "__main__":
    main()
