"""PDF builders shared by the pdf editor Python tests.

Every helper returns the path of a PDF written under `tmp_path`. Import with
`from pdfedit_fixtures import make_pdf` after putting this directory on
sys.path (the tests do this at the top of each file).
"""

import os

import pytest

fitz = pytest.importorskip("fitz")


def _png_of_text(text, size=(400, 120)):
    """A PNG of black text on white, used as the 'scanned' page image."""
    page_doc = fitz.open()
    page = page_doc.new_page(width=size[0], height=size[1])
    page.insert_text((10, 70), text, fontsize=36, fontname="helv")
    pix = page.get_pixmap(dpi=150)
    data = pix.tobytes("png")
    page_doc.close()
    return data


def make_pdf(tmp_path, pages=None, name="doc.pdf", password=None):
    """Write a PDF from page specs and return its path.

    Each page spec is a dict with optional keys:
      w, h: size in points (default 612 x 792)
      rotate: /Rotate value (0, 90, 180, 270)
      cropbox: (x0, y0, x1, y1) in unrotated, top-left PyMuPDF coordinates, or None
      text: list of (x, y, string, fontsize, fontname) tuples; (x, y) is the
        baseline origin in unrotated page coordinates.
    With password set, the file is AES-256 encrypted (user and owner password).
    """
    pages = pages or [{"text": [(72, 100, "Hello", 11, "helv")]}]
    doc = fitz.open()
    for spec in pages:
        page = doc.new_page(width=spec.get("w", 612), height=spec.get("h", 792))
        for x, y, string, size, font in spec.get("text", []):
            page.insert_text((x, y), string, fontsize=size, fontname=font)
        if spec.get("cropbox"):
            page.set_cropbox(fitz.Rect(*spec["cropbox"]))
        if spec.get("rotate"):
            page.set_rotation(spec["rotate"])
    path = os.path.join(str(tmp_path), name)
    if password:
        doc.save(
            path,
            encryption=fitz.PDF_ENCRYPT_AES_256,
            user_pw=password,
            owner_pw=password,
        )
    else:
        doc.save(path)
    doc.close()
    return path


def make_form_pdf(tmp_path, name="form.pdf"):
    """One page with six widgets: text ("name"), checkbox ("agree", checked),
    two radios named "choice" (the first on), combo ("country"), list ("tags").
    The checkbox, radio group, combo and list are all on page 0."""
    doc = fitz.open()
    page = doc.new_page()

    def add(ftype, name_, rect, value=None, choices=None):
        w = fitz.Widget()
        w.field_type = ftype
        w.field_name = name_
        w.rect = fitz.Rect(*rect)
        if choices is not None:
            w.choice_values = choices
        if value is not None:
            w.field_value = value
        page.add_widget(w)
        return w

    add(fitz.PDF_WIDGET_TYPE_TEXT, "name", (72, 72, 272, 92), "Ada")
    add(fitz.PDF_WIDGET_TYPE_CHECKBOX, "agree", (72, 110, 86, 124), True)
    # PyMuPDF's radio checker fails when a new radio is added already on, so
    # both start off and the first is switched on afterwards.
    add(fitz.PDF_WIDGET_TYPE_RADIOBUTTON, "choice", (72, 140, 86, 154), False)
    add(fitz.PDF_WIDGET_TYPE_RADIOBUTTON, "choice", (110, 140, 124, 154), False)
    first_on = next(
        w for w in page.widgets() if w.field_type == fitz.PDF_WIDGET_TYPE_RADIOBUTTON
    )
    first_on.field_value = True
    first_on.update()
    add(
        fitz.PDF_WIDGET_TYPE_COMBOBOX,
        "country",
        (72, 170, 202, 190),
        "France",
        ["France", "Spain", "Italy"],
    )
    add(
        fitz.PDF_WIDGET_TYPE_LISTBOX,
        "tags",
        (72, 200, 202, 260),
        "red",
        ["red", "green", "blue"],
    )
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def make_annot_pdf(tmp_path, name="annots.pdf"):
    """One page with a highlight, underline, strike-out, square, circle, line,
    ink, text note (Text), FreeText and Stamp annotation, plus a link."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Annotated sample text", fontsize=12, fontname="helv")
    hit = page.search_for("Annotated")[0]
    page.add_highlight_annot(hit)
    page.add_underline_annot(page.search_for("sample")[0])
    page.add_strikeout_annot(page.search_for("text")[0])
    page.add_rect_annot(fitz.Rect(72, 150, 172, 200))
    page.add_circle_annot(fitz.Rect(200, 150, 260, 210))
    page.add_line_annot((72, 250), (200, 280))
    page.add_ink_annot([[(72, 300), (100, 320), (130, 300)]])
    page.add_text_annot((300, 100), "A note")
    page.add_freetext_annot(
        fitz.Rect(72, 350, 250, 400), "Free text", fontsize=12, text_color=(1, 0, 0)
    )
    page.add_stamp_annot(fitz.Rect(300, 350, 420, 410), stamp=fitz.STAMP_Approved)
    page.insert_link(
        {
            "kind": fitz.LINK_URI,
            "from": fitz.Rect(72, 90, 120, 105),
            "uri": "https://example.com",
        }
    )
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def make_scanned_pdf(tmp_path, name="scan.pdf", text="Scanned text"):
    """One page that is a single full-page image of rendered text, no text layer."""
    doc = fitz.open()
    page = doc.new_page(width=400, height=120)
    page.insert_image(page.rect, stream=_png_of_text(text))
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def make_tight_leading_pdf(tmp_path, name="tight.pdf", lines=3):
    """A text block of 11pt lines set at 11.5pt leading (baselines 11.5pt apart)."""
    doc = fitz.open()
    page = doc.new_page()
    for i in range(lines):
        page.insert_text(
            (72, 100 + i * 11.5),
            f"Tight line number {i + 1}",
            fontsize=11,
            fontname="helv",
        )
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def font_file_from_builtin(tmp_path, builtin="helv", name="fake-font.ttf"):
    """Write a real font file (a Base-14 substitute from PyMuPDF) to tmp_path so
    tests can simulate an installed catalog font without Noto on the machine."""
    buffer = fitz.Font(builtin).buffer
    path = os.path.join(str(tmp_path), name)
    with open(path, "wb") as f:
        f.write(buffer)
    return path


def make_radio_group_pdf(tmp_path, name="radios.pdf"):
    """One page with a real radio group "color" (one parent field, three kids
    exporting Red, Green and Blue, Green selected) and a checkbox "ok" whose
    on-state is "On". Built from PyMuPDF widgets rewired by hand."""
    doc = fitz.open()
    page = doc.new_page()
    kids = []
    for i, label in enumerate(("Red", "Green", "Blue")):
        w = fitz.Widget()
        w.field_type = fitz.PDF_WIDGET_TYPE_RADIOBUTTON
        w.field_name = f"tmp{i}"
        w.rect = fitz.Rect(72 + 40 * i, 100, 86 + 40 * i, 114)
        w.field_value = False
        xref = page.add_widget(w).xref
        off = doc.xref_get_key(xref, "AP/N/Off")[1]
        on = doc.xref_get_key(xref, "AP/N/Yes")[1]
        doc.xref_set_key(xref, "AP/N", f"<</Off {off} /{label} {on}>>")
        kids.append((xref, label))
    cat = doc.pdf_catalog()
    parent = doc.get_new_xref()
    refs = " ".join(f"{x} 0 R" for x, _l in kids)
    doc.update_object(parent, f"<</FT/Btn/Ff 49152/T(color)/V/Green/Kids[{refs}]>>")
    for xref, label in kids:
        obj = fitz.mupdf.pdf_load_object(fitz._as_pdf_document(doc), xref)
        for key in ("T", "FT", "Ff", "V"):
            fitz.mupdf.pdf_dict_dels(obj, key)
        doc.xref_set_key(xref, "Parent", f"{parent} 0 R")
        doc.xref_set_key(xref, "AS", "/Green" if label == "Green" else "/Off")
    doc.xref_set_key(cat, "AcroForm/Fields", f"[{parent} 0 R]")
    box = fitz.Widget()
    box.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
    box.field_name = "ok"
    box.rect = fitz.Rect(72, 140, 86, 154)
    box.field_value = False
    bx = page.add_widget(box).xref
    off = doc.xref_get_key(bx, "AP/N/Off")[1]
    on = doc.xref_get_key(bx, "AP/N/Yes")[1]
    doc.xref_set_key(bx, "AP/N", f"<</Off {off} /On {on}>>")
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path


def make_thread_pdf(tmp_path, name="thread.pdf"):
    """Two pages; page 1 has a comment thread: a note by Alice with a popup,
    a reply by Bob, a reply to Bob by Carol, and Alice's Accepted review
    state on the note. Every annot has fixed /CreationDate and /M so copies
    can be compared."""
    doc = fitz.open()
    doc.new_page().insert_text((72, 100), "Front", fontsize=12, fontname="helv")
    page = doc.new_page()
    page.insert_text((72, 100), "Reviewed text", fontsize=12, fontname="helv")

    def note(point, text, author, stamp, parent=None):
        annot = page.add_text_annot(point, text)
        annot.set_info(title=author, creationDate=stamp, modDate=stamp)
        annot.update()
        if parent is not None:
            annot.set_irt_xref(parent.xref)
        return annot

    parent = note((100, 120), "Please check", "Alice", "D:20261201090000Z")
    parent.set_popup(fitz.Rect(300, 100, 480, 200))
    parent.set_open(True)
    bob = note((100, 120), "Checked it", "Bob", "D:20261202100000Z", parent)
    note((100, 120), "Thanks Bob", "Carol", "D:20261203110000Z", bob)
    state = note((100, 120), "", "Alice", "D:20261204120000Z", parent)
    doc.xref_set_key(state.xref, "StateModel", "(Review)")
    doc.xref_set_key(state.xref, "State", "(Accepted)")
    path = os.path.join(str(tmp_path), name)
    doc.save(path)
    doc.close()
    return path
