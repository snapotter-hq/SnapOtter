"""Regenerate tests/fixtures/document/valid/form-acroform.pdf.

A two-page AcroForm with one field of each type the fill-pdf-form tool
supports, plus a read-only field, so the integration test can prove fill,
flatten and multi-page enumeration without shipping a third-party PDF.
Run: python3 tests/fixtures/gen-acroform-pdf.py
"""
import os

import pikepdf
import pymupdf

OUT = os.path.join(
    os.path.dirname(__file__), "document", "valid", "form-acroform.pdf"
)
PAGE_HEIGHT = 520


def add_text(page, name, rect, value="", flags=0, multiline=False):
    widget = pymupdf.Widget()
    widget.field_name = name
    widget.field_type = pymupdf.PDF_WIDGET_TYPE_TEXT
    widget.rect = pymupdf.Rect(*rect)
    widget.field_value = value
    widget.field_flags = flags | ((1 << 12) if multiline else 0)
    widget.text_fontsize = 11
    page.add_widget(widget)


def add_choice(page, name, field_type, rect, choices, value):
    widget = pymupdf.Widget()
    widget.field_name = name
    widget.field_type = field_type
    widget.rect = pymupdf.Rect(*rect)
    widget.choice_values = choices
    widget.field_value = value
    page.add_widget(widget)


def add_radio_group(pdf, pdf_page):
    """PyMuPDF cannot create a radio group from scratch, so build the button
    field and its two option widgets with pikepdf."""
    kids = []
    for on_state, top in (("Yes", 350), ("No", 380)):
        appearance_on = pdf.make_stream(b"q 0 0 1 rg 0 0 6 6 re f Q")
        appearance_off = pdf.make_stream(b"")
        kid = pdf.make_indirect(
            pikepdf.Dictionary(
                {
                    "/Type": pikepdf.Name("/Annot"),
                    "/Subtype": pikepdf.Name("/Widget"),
                    "/Rect": [
                        150,
                        PAGE_HEIGHT - top - 18,
                        168,
                        PAGE_HEIGHT - top,
                    ],
                    "/F": 4,
                    "/AS": pikepdf.Name("/Off"),
                    "/P": pdf_page.obj,
                    "/AP": pikepdf.Dictionary(
                        {
                            "/N": pikepdf.Dictionary(
                                {"/Off": appearance_off, "/" + on_state: appearance_on}
                            )
                        }
                    ),
                }
            )
        )
        kids.append(kid)
    group = pdf.make_indirect(
        pikepdf.Dictionary(
            {
                "/FT": pikepdf.Name("/Btn"),
                "/Ff": 49152,
                "/T": pikepdf.String("color_pick"),
                "/V": pikepdf.Name("/Off"),
                "/Kids": pikepdf.Array(kids),
            }
        )
    )
    for kid in kids:
        kid["/Parent"] = group
    pdf.Root.AcroForm.Fields.append(group)
    pdf_page.obj.Annots = pikepdf.Array(list(pdf_page.obj.get("/Annots", [])) + kids)


def main():
    doc = pymupdf.open()
    page = doc.new_page(width=420, height=PAGE_HEIGHT)
    page.insert_text((40, 50), "SnapOtter application form", fontsize=16)
    for index, label in enumerate(
        ["Full name", "Subscribe", "Plan", "Country", "Reference", "Notes", "Color"]
    ):
        page.insert_text((40, 92 + index * 52), label, fontsize=11)

    add_text(page, "full_name", (150, 78, 380, 100))
    checkbox = pymupdf.Widget()
    checkbox.field_name = "subscribed"
    checkbox.field_type = pymupdf.PDF_WIDGET_TYPE_CHECKBOX
    checkbox.rect = pymupdf.Rect(150, 132, 168, 150)
    page.add_widget(checkbox)
    add_choice(
        page,
        "plan",
        pymupdf.PDF_WIDGET_TYPE_COMBOBOX,
        (150, 180, 380, 202),
        ["Free", "Pro", "Team"],
        "Free",
    )
    add_choice(
        page,
        "country",
        pymupdf.PDF_WIDGET_TYPE_LISTBOX,
        (150, 232, 380, 274),
        ["United States", "Canada", "United Kingdom"],
        "United States",
    )
    add_text(page, "reference", (150, 286, 380, 308), value="LOCKED-123", flags=1)
    add_text(page, "notes", (150, 338, 380, 400), multiline=True)

    second = doc.new_page(width=420, height=PAGE_HEIGHT)
    second.insert_text((40, 50), "Page two", fontsize=16)
    second.insert_text((40, 92), "Extra notes", fontsize=11)
    add_text(second, "extra_notes", (150, 78, 380, 110))

    doc.save(OUT)
    doc.close()

    pdf = pikepdf.open(OUT, allow_overwriting_input=True)
    add_radio_group(pdf, pdf.pages[0])
    pdf.save(OUT)


if __name__ == "__main__":
    main()
