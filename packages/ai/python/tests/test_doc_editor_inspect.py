import json
import os
import subprocess
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
SCRIPT = os.path.join(HERE, "..", "doc_editor_inspect.py")
sys.path.insert(0, HERE)

from pdfedit_fixtures import (  # noqa: E402
    font_file_from_builtin,
    make_annot_pdf,
    make_form_pdf,
    make_pdf,
    make_scanned_pdf,
)


def inspect(args):
    proc = subprocess.run(
        [sys.executable, SCRIPT, json.dumps(args)], capture_output=True, text=True
    )
    return json.loads(proc.stdout), proc.returncode


def ok(args):
    out, code = inspect(args)
    assert code == 0, out
    assert out["ok"] is True
    return out


def test_spans_have_text_and_font_size(tmp_path):
    path = make_pdf(tmp_path, [{"text": [(72, 100, "Hello world", 11, "helv")]}])
    page = ok({"input": path})["pages"][0]
    span = page["spans"][0]
    assert span["text"] == "Hello world"
    assert span["font"]["size"] == 11
    assert span["font"]["color"] == "#000000"
    assert span["font"]["xref"] is not None
    assert span["font"]["embedded"] is False
    assert span["invisible"] is False
    assert span["origin"] == {"x": 72.0, "y": 100.0}
    assert span["id"] == "0:0:0:0"
    assert span["lineId"] == "0:0:0"
    assert page["rotation"] == 0


def test_rotated_page_reports_unrotated_coordinates(tmp_path):
    spec = {"text": [(72, 100, "Hello world", 11, "helv")]}
    flat = ok({"input": make_pdf(tmp_path, [spec], "flat.pdf")})["pages"][0]
    turned = ok({"input": make_pdf(tmp_path, [{**spec, "rotate": 90}], "turned.pdf")})["pages"][0]
    assert turned["rotation"] == 90
    assert turned["spans"][0]["bbox"] == flat["spans"][0]["bbox"]
    assert turned["rect"] == flat["rect"]
    assert turned["transform"] == flat["transform"]


def test_cropbox_offset_transform(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    doc.xref_set_key(page.xref, "CropBox", "[50 100 350 500]")
    path = os.path.join(str(tmp_path), "crop.pdf")
    doc.save(path)
    doc.close()
    # Reopen so the page sees its CropBox; the text lands at PDF user space (150, 100).
    doc = fitz.open(path)
    doc[0].insert_text((100, 400), "X", fontsize=10)
    doc.save(path, incremental=True, encryption=fitz.PDF_ENCRYPT_KEEP)
    doc.close()
    result = ok({"input": path})["pages"][0]
    a, b, c, d, e, f = result["transform"]
    # U = (x - 50, 500 - y) for a CropBox of [50 100 350 500].
    assert (150 * a + 100 * c + e, 150 * b + 100 * d + f) == (100.0, 400.0)
    assert result["rect"] == {"x0": 0.0, "y0": 0.0, "x1": 300.0, "y1": 400.0}
    assert result["cropbox"]["x0"] == 50.0
    assert result["spans"][0]["origin"] == {"x": 100.0, "y": 400.0}


def test_mediabox_and_cropbox_share_the_y_down_frame(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    doc.xref_set_key(page.xref, "MediaBox", "[10 20 610 820]")
    doc.xref_set_key(page.xref, "CropBox", "[110 120 510 720]")
    path = os.path.join(str(tmp_path), "boxes.pdf")
    doc.save(path)
    doc.close()
    result = ok({"input": path})["pages"][0]
    # y is measured down from the MediaBox top (PDF y 820), so it starts at 0.
    assert result["mediabox"] == {"x0": 10.0, "y0": 0.0, "x1": 610.0, "y1": 800.0}
    assert result["cropbox"] == {"x0": 110.0, "y0": 100.0, "x1": 510.0, "y1": 700.0}
    mb, cb = fitz.Rect(*result["mediabox"].values()), fitz.Rect(*result["cropbox"].values())
    assert mb.contains(cb)


def test_form_widgets(tmp_path):
    widgets = ok({"input": make_form_pdf(tmp_path)})["pages"][0]["widgets"]
    assert [w["fieldType"] for w in widgets] == [
        "text",
        "checkbox",
        "radio",
        "radio",
        "combo",
        "list",
    ]
    by_type = [(w["name"], w["value"]) for w in widgets]
    assert by_type == [
        ("name", "Ada"),
        ("agree", True),
        ("choice", True),
        ("choice", False),
        ("country", "France"),
        ("tags", ["red"]),
    ]
    assert widgets[1]["onState"] == "Yes"
    assert [o["value"] for o in widgets[4]["options"]] == ["France", "Spain", "Italy"]
    assert widgets[0]["onState"] is None
    assert [w["multiSelect"] for w in widgets] == [False] * 6
    assert [w["editable"] for w in widgets] == [False] * 6


def test_choice_widget_flags(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    for name, kind, flags, y in (
        ("pick", fitz.PDF_WIDGET_TYPE_LISTBOX, 1 << 21, 100),
        ("say", fitz.PDF_WIDGET_TYPE_COMBOBOX, 1 << 18, 160),
    ):
        w = fitz.Widget()
        w.field_type = kind
        w.field_name = name
        w.rect = fitz.Rect(72, y, 272, y + 40)
        w.choice_values = ["a", "b"]
        w.field_flags = flags
        page.add_widget(w)
    path = os.path.join(str(tmp_path), "choices.pdf")
    doc.save(path)
    doc.close()
    widgets = ok({"input": path})["pages"][0]["widgets"]
    assert [(w["name"], w["multiSelect"], w["editable"]) for w in widgets] == [
        ("pick", True, False),
        ("say", False, True),
    ]


def test_annots_have_appearance_only_for_freetext_and_stamp(tmp_path):
    annots = ok({"input": make_annot_pdf(tmp_path)})["pages"][0]["annots"]
    types = [a["type"] for a in annots]
    assert types == [
        "Highlight",
        "Underline",
        "StrikeOut",
        "Square",
        "Circle",
        "Line",
        "Ink",
        "Text",
        "FreeText",
        "Stamp",
    ]
    with_appearance = {a["type"] for a in annots if a["appearance"]}
    assert with_appearance == {"FreeText", "Stamp"}
    for a in annots:
        if a["appearance"]:
            assert a["appearance"].startswith("data:image/png;base64,")
    by = {a["type"]: a for a in annots}
    assert len(by["Highlight"]["quads"]) == 1 and len(by["Highlight"]["quads"][0]) == 4
    assert by["Highlight"]["color"] == "#ffff00"
    assert len(by["Line"]["points"]) == 2
    assert by["Line"]["lineEnds"] == ["None", "None"]
    assert len(by["Ink"]["inkList"][0]) == 3
    assert by["Text"]["contents"] == "A note"
    assert by["Text"]["icon"] == "Note"
    assert by["Stamp"]["icon"] == "Approved"
    assert by["Square"]["opacity"] == 1.0


def test_links(tmp_path):
    links = ok({"input": make_annot_pdf(tmp_path)})["pages"][0]["links"]
    assert len(links) == 1
    assert links[0]["kind"] == "uri"
    assert links[0]["uri"] == "https://example.com"


def test_encrypted_requires_password(tmp_path):
    path = make_pdf(tmp_path, password="secret")
    out, code = inspect({"input": path})
    assert code == 0
    assert out["code"] == "PASSWORD_REQUIRED"
    out, code = inspect({"input": path, "password": "nope"})
    assert code == 0
    assert out["code"] == "WRONG_PASSWORD"
    out = ok({"input": path, "password": "secret", "includeDocument": True})
    assert out["pages"][0]["spans"][0]["text"] == "Hello"
    assert out["document"]["flags"]["encrypted"] is True


def test_page_range_returns_only_requested_pages(tmp_path):
    pages = [{"text": [(72, 100, f"Page {i}", 11, "helv")]} for i in range(3)]
    path = make_pdf(tmp_path, pages)
    result = ok({"input": path, "pages": [1, 1]})
    assert [p["index"] for p in result["pages"]] == [1]
    assert result["pages"][0]["spans"][0]["text"] == "Page 1"
    assert result["document"] is None
    out, code = inspect({"input": path, "pages": [2, 5]})
    assert code == 0 and out["code"] == "PAGE_OUT_OF_RANGE"


def test_document_facts(tmp_path):
    doc = fitz.open()
    for _ in range(2):
        doc.new_page()
    doc.set_metadata({"title": "T", "author": "A"})
    doc.set_toc([[1, "One", 1, {"to": fitz.Point(0, 200)}], [2, "Sub", 2]])
    doc.set_page_labels([{"startpage": 0, "prefix": "A-", "style": "D", "firstpagenum": 1}])
    doc.embfile_add("n.txt", b"hi", filename="n.txt", desc="note")
    doc.add_ocg("Layer 1")
    path = os.path.join(str(tmp_path), "facts.pdf")
    doc.save(path)
    doc.close()
    document = ok({"input": path, "includeDocument": True, "pages": [0, 0]})["document"]
    assert document["pageCount"] == 2
    assert document["metadata"]["title"] == "T"
    assert document["outline"][0]["title"] == "One"
    assert document["outline"][0]["children"][0] == {
        "title": "Sub",
        "page": 1,
        "y": document["outline"][0]["children"][0]["y"],
        "children": [],
    }
    assert document["attachments"] == [
        {"name": "n.txt", "filename": "n.txt", "size": 2, "description": "note"}
    ]
    assert document["layers"][0]["name"] == "Layer 1" and document["layers"][0]["on"] is True
    assert document["pageLabels"] == [
        {"startPage": 0, "style": "D", "prefix": "A-", "firstNumber": 1}
    ]
    assert document["flags"] == {
        "tagged": False,
        "xfa": False,
        "hasSignatures": False,
        "hasForms": False,
        "encrypted": False,
        "scanned": False,
    }


def test_form_pdf_sets_has_forms(tmp_path):
    document = ok({"input": make_form_pdf(tmp_path), "includeDocument": True})["document"]
    assert document["flags"]["hasForms"] is True


def test_scanned_flag_and_invisible_text(tmp_path):
    scanned = make_scanned_pdf(tmp_path)
    assert ok({"input": scanned, "includeDocument": True})["document"]["flags"]["scanned"] is True
    doc = fitz.open(scanned)
    doc[0].insert_text((20, 70), "Scanned text", fontsize=20, render_mode=3)
    ocr = os.path.join(str(tmp_path), "ocr.pdf")
    doc.save(ocr)
    doc.close()
    result = ok({"input": ocr, "includeDocument": True})
    assert result["pages"][0]["spans"][0]["invisible"] is True
    assert result["document"]["flags"]["scanned"] is False


def test_text_page_is_not_scanned(tmp_path):
    path = make_pdf(tmp_path)
    assert ok({"input": path, "includeDocument": True})["document"]["flags"]["scanned"] is False


def test_rotated_page_annots_and_widgets_match_unrotated(tmp_path):
    for maker in (make_annot_pdf, make_form_pdf):
        flat = maker(tmp_path, name=f"{maker.__name__}-flat.pdf")
        doc = fitz.open(flat)
        doc[0].set_rotation(90)
        turned = os.path.join(str(tmp_path), f"{maker.__name__}-turned.pdf")
        doc.save(turned)
        doc.close()
        a = ok({"input": flat})["pages"][0]
        b = ok({"input": turned})["pages"][0]
        assert [x["rect"] for x in b["annots"]] == [x["rect"] for x in a["annots"]]
        assert [x["rect"] for x in b["widgets"]] == [x["rect"] for x in a["widgets"]]


def test_invalid_input_reports_invalid_pdf(tmp_path):
    garbage = os.path.join(HERE, "..", "..", "..", "..", "tests", "fixtures", "document", "hostile", "garbage.pdf")
    for path in (os.path.abspath(garbage), os.path.join(str(tmp_path), "missing.pdf")):
        out, code = inspect({"input": path})
        assert code == 0
        assert out["code"] == "INVALID_PDF"


def _fonts_by_xref(path):
    doc = fitz.open(path)
    try:
        return {f[0]: f[3] for f in doc[0].get_fonts(full=True)}
    finally:
        doc.close()


def test_span_font_xref_is_the_matching_font(tmp_path):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Sans", fontname="helv")
    page.insert_text((72, 140), "Serif", fontname="tiro")
    path = os.path.join(str(tmp_path), "two-fonts.pdf")
    doc.save(path)
    doc.close()
    spans = {s["text"]: s for s in ok({"input": path})["pages"][0]["spans"]}
    names = _fonts_by_xref(path)
    assert names[spans["Sans"]["font"]["xref"]] == "Helvetica"
    assert names[spans["Serif"]["font"]["xref"]] == "Times-Roman"


def test_two_subsets_of_one_family_never_get_a_wrong_xref(tmp_path):
    ttf = font_file_from_builtin(tmp_path, "cjk", "family.ttf")

    def subset_doc(text):
        d = fitz.open()
        p = d.new_page()
        p.insert_font("F0", fontfile=ttf)
        p.insert_text((72, 100 if text == "Hello" else 140), text, fontname="F0", fontsize=12)
        d.subset_fonts()
        return d

    first, second = subset_doc("Hello"), subset_doc("World")
    first[0].show_pdf_page(first[0].rect, second, 0)
    path = os.path.join(str(tmp_path), "subsets.pdf")
    first.save(path)
    first.close()
    second.close()
    spans = ok({"input": path})["pages"][0]["spans"]
    assert {s["text"] for s in spans} == {"Hello", "World"}
    # MuPDF drops the subset prefix, so both spans share one font name and
    # the two fonts cannot be told apart: no xref beats a wrong one.
    assert all(s["font"]["xref"] is None for s in spans)


def _widget_pdf(tmp_path):
    doc = fitz.open()
    page = doc.new_page()

    def add(ftype, name, rect, flags=None, maxlen=None):
        w = fitz.Widget()
        w.field_type = ftype
        w.field_name = name
        w.rect = fitz.Rect(*rect)
        if flags is not None:
            w.field_flags = flags
        if maxlen is not None:
            w.text_maxlen = maxlen
        page.add_widget(w)

    add(fitz.PDF_WIDGET_TYPE_TEXT, "all", (10, 10, 200, 40), 1 | 2 | 4096 | 8192, 10)
    add(fitz.PDF_WIDGET_TYPE_TEXT, "comb", (10, 60, 200, 90), 16777216, 8)
    add(fitz.PDF_WIDGET_TYPE_TEXT, "plain", (10, 110, 200, 140))
    add(fitz.PDF_WIDGET_TYPE_SIGNATURE, "sig", (10, 160, 200, 200))
    path = os.path.join(str(tmp_path), "flags.pdf")
    doc.save(path)
    doc.close()
    return path


def test_widget_flag_bits_and_max_length(tmp_path):
    widgets = {w["name"]: w for w in ok({"input": _widget_pdf(tmp_path)})["pages"][0]["widgets"]}
    flags = ("required", "readOnly", "multiline", "comb", "password")
    assert [widgets["all"][k] for k in flags] == [True, True, True, False, True]
    assert widgets["all"]["maxLength"] == 10
    assert [widgets["comb"][k] for k in flags] == [False, False, False, True, False]
    assert widgets["comb"]["maxLength"] == 8
    assert [widgets["plain"][k] for k in flags] == [False] * 5
    assert widgets["sig"]["fieldType"] == "signature"
    assert widgets["sig"]["value"] == ""


def test_unsigned_signature_field_is_not_has_signatures(tmp_path):
    # PyMuPDF sets /SigFlags when it adds an empty signature field, so only a
    # signature field with a /V value counts as signed.
    path = _widget_pdf(tmp_path)
    assert ok({"input": path, "includeDocument": True})["document"]["flags"]["hasSignatures"] is False
    doc = fitz.open(path)
    sig = next(w for w in doc[0].widgets() if w.field_type_string == "Signature")
    value = doc.get_new_xref()
    doc.update_object(value, "<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached >>")
    doc.xref_set_key(sig.xref, "V", f"{value} 0 R")
    signed = os.path.join(str(tmp_path), "signed.pdf")
    doc.save(signed)
    doc.close()
    assert ok({"input": signed, "includeDocument": True})["document"]["flags"]["hasSignatures"] is True


ODD_EXPORTS = ["C/d", "A B#1", "é ok"]


def _odd_radio_pdf(tmp_path, selected):
    from pdfedit_forms import create_fields

    doc = fitz.open(make_pdf(tmp_path))
    objs = [
        {
            "id": f"r{i}",
            "type": "formField",
            "fieldType": "radio",
            "name": "pick",
            "rect": {"x0": 72, "y0": 100 + 30 * i, "x1": 86, "y1": 114 + 30 * i},
            "exportValue": export,
            "defaultValue": export if export == selected else "",
        }
        for i, export in enumerate(ODD_EXPORTS)
    ]
    create_fields(doc[0], objs, [])
    path = os.path.join(str(tmp_path), "odd.pdf")
    doc.save(path)
    doc.close()
    return path


@pytest.mark.parametrize("selected", [*ODD_EXPORTS, None])
def test_button_state_names_are_decoded(tmp_path, selected):
    path = _odd_radio_pdf(tmp_path, selected)
    widgets = ok({"input": path})["pages"][0]["widgets"]
    assert [w["onState"] for w in widgets] == ODD_EXPORTS
    assert [w["value"] for w in widgets] == [e == selected for e in ODD_EXPORTS]


@pytest.mark.parametrize("target", ODD_EXPORTS)
def test_inspect_on_state_round_trips_through_fill_values(tmp_path, target):
    from pdfedit_forms import fill_values

    path = _odd_radio_pdf(tmp_path, None)
    sent = next(w["onState"] for w in ok({"input": path})["pages"][0]["widgets"] if w["onState"] == target)
    doc = fitz.open(path)
    warnings = []
    fill_values(doc, {"pick": sent}, warnings)
    assert warnings == []
    out = os.path.join(str(tmp_path), "filled.pdf")
    doc.save(out)
    doc.close()
    widgets = ok({"input": out})["pages"][0]["widgets"]
    assert [w["onState"] for w in widgets if w["value"]] == [target]


def test_empty_page_list_returns_document_only(tmp_path):
    path = make_pdf(tmp_path, [{}, {}, {}])
    out = ok({"input": path, "pages": [], "includeDocument": True})
    assert out["pages"] == []
    assert out["document"]["pageCount"] == 3


def test_null_pages_still_inspects_every_page(tmp_path):
    path = make_pdf(tmp_path, [{}, {}])
    assert len(ok({"input": path, "pages": None})["pages"]) == 2


GEORGIA = "/System/Library/Fonts/Supplemental/Georgia.ttf"


def test_font_embedded_by_pymupdf_matches_its_spans(tmp_path):
    # PyMuPDF writes BaseFont "Nimbus Roman Regular" for a font whose spans
    # report "NimbusRoman-Regular"; the bundled Times face reproduces that.
    serif = font_file_from_builtin(tmp_path, "tiro", "serif.otf")
    doc = fitz.open()
    page = doc.new_page()
    page.insert_font(fontname="F1", fontfile=serif)
    page.insert_text((72, 100), "Serif words", fontsize=12, fontname="F1")
    path = os.path.join(str(tmp_path), "nimbus.pdf")
    doc.save(path)
    doc.close()
    span = ok({"input": path})["pages"][0]["spans"][0]
    assert span["font"]["xref"] == fitz.open(path)[0].get_fonts()[0][0]
    assert span["font"]["embedded"] is True


@pytest.mark.skipif(not os.path.exists(GEORGIA), reason="needs Georgia")
def test_georgia_embedded_by_pymupdf_matches_and_survives_a_text_edit(tmp_path):
    from test_doc_editor_apply import apply, base_ref, ops_doc, text_edit

    doc = fitz.open()
    page = doc.new_page()
    page.insert_font(fontname="GeorgiaX", fontfile=GEORGIA)
    page.insert_text((72, 100), "Hello Georgia", fontsize=14, fontname="GeorgiaX")
    path = os.path.join(str(tmp_path), "georgia.pdf")
    doc.save(path)
    doc.close()
    span = ok({"input": path})["pages"][0]["spans"][0]
    assert span["font"]["xref"] == fitz.open(path)[0].get_fonts()[0][0]
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc([base_ref("one", 0)], [text_edit("s1", "one", span, "Hello again")])
    result = apply({"input": path, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    assert [w for w in result["warnings"] if w["code"] == "FONT_FALLBACK"] == []


def test_similar_names_with_different_styles_stay_unmatched():
    from doc_editor_inspect import match_font

    entries = [(1, True, "Arial-Bold", "F0"), (2, True, "Arial-Italic", "F1")]
    assert match_font(entries, "Arial") == (None, False)


def test_acrobat_style_square_reports_rd(tmp_path):
    """Acrobat writes /Rect grown by half the stroke and /RD the same amount."""
    doc = fitz.open()
    page = doc.new_page()
    square = page.add_rect_annot(fitz.Rect(100, 100, 200, 150))
    doc.xref_set_key(square.xref, "RD", "[2.5 2.5 2.5 2.5]")
    doc.xref_set_key(square.xref, "Rect", f"[97.5 {842 - 152.5} 202.5 {842 - 97.5}]")
    circle = page.add_circle_annot(fitz.Rect(300, 100, 360, 160))
    doc.xref_set_key(circle.xref, "RD", "[1 2 3 4]")
    line = page.add_line_annot((10, 300), (80, 340))
    note = page.add_text_annot((300, 300), "n")
    path = os.path.join(str(tmp_path), "rd.pdf")
    doc.save(path)
    doc.close()
    annots = ok({"input": path})["pages"][0]["annots"]
    by = {a["type"]: a for a in annots}
    assert by["Square"]["rd"] == [2.5, 2.5, 2.5, 2.5]
    assert by["Square"]["rect"]["x0"] == pytest.approx(97.5)
    assert by["Circle"]["rd"] == [1.0, 2.0, 3.0, 4.0]
    assert by["Line"]["rd"] is None
    assert by["Text"]["rd"] is None


def test_options_report_export_and_display_for_pair_entries(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    for i, name in enumerate(("plain", "pairs", "mixed")):
        w = fitz.Widget()
        w.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX if i != 1 else fitz.PDF_WIDGET_TYPE_LISTBOX
        w.field_name = name
        w.rect = fitz.Rect(72, 100 + 40 * i, 200, 120 + 40 * i)
        w.choice_values = ["a", "b"]
        page.add_widget(w)
    xrefs = {w.field_name: w.xref for w in page.widgets()}
    doc.xref_set_key(xrefs["pairs"], "Opt", "[[(exp_free)(Free tier)][(exp_pro)(Pro \\(paid\\))]]")
    doc.xref_set_key(xrefs["mixed"], "Opt", "[(Solo)[(x)(Ex)]]")
    path = os.path.join(str(tmp_path), "opts.pdf")
    doc.save(path)
    widgets = {w["name"]: w for w in ok({"input": path})["pages"][0]["widgets"]}
    assert widgets["plain"]["options"] == [
        {"value": "a", "label": "a"},
        {"value": "b", "label": "b"},
    ]
    assert widgets["pairs"]["options"] == [
        {"value": "exp_free", "label": "Free tier"},
        {"value": "exp_pro", "label": "Pro (paid)"},
    ]
    assert widgets["mixed"]["options"] == [
        {"value": "Solo", "label": "Solo"},
        {"value": "x", "label": "Ex"},
    ]


def test_options_are_inherited_from_the_parent_field(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    w = fitz.Widget()
    w.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
    w.field_name = "kid"
    w.rect = fitz.Rect(72, 100, 200, 120)
    w.choice_values = ["a", "b"]
    kid = page.add_widget(w).xref
    parent = doc.get_new_xref()
    doc.update_object(parent, f"<</T(grp)/Opt[[(e1)(One)]]/Kids[{kid} 0 R]>>")
    doc.xref_set_key(kid, "Parent", f"{parent} 0 R")
    fitz_mupdf = fitz.mupdf
    fitz_mupdf.pdf_dict_dels(fitz_mupdf.pdf_load_object(fitz._as_pdf_document(doc), kid), "Opt")
    doc.xref_set_key(doc.pdf_catalog(), "AcroForm/Fields", f"[{parent} 0 R]")
    path = os.path.join(str(tmp_path), "inh.pdf")
    doc.save(path)
    widget = ok({"input": path})["pages"][0]["widgets"][0]
    assert widget["options"] == [{"value": "e1", "label": "One"}]


def test_document_field_names_cover_every_page_once(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    page2 = doc.new_page()
    for kind, name in (
        (fitz.PDF_WIDGET_TYPE_TEXT, "second_page"),
        (fitz.PDF_WIDGET_TYPE_SIGNATURE, "sig"),
    ):
        w = fitz.Widget()
        w.field_type = kind
        w.field_name = name
        w.rect = fitz.Rect(72, 72, 200, 100)
        page2.add_widget(w)
    path = os.path.join(str(tmp_path), "two.pdf")
    doc.save(path)
    out = ok({"input": path, "includeDocument": True, "pages": [0, 0]})
    names = out["document"]["fieldNames"]
    assert names == [
        {"name": "name", "fieldType": "text"},
        {"name": "agree", "fieldType": "checkbox"},
        {"name": "choice", "fieldType": "radio"},
        {"name": "country", "fieldType": "combo"},
        {"name": "tags", "fieldType": "list"},
        {"name": "second_page", "fieldType": "text"},
        {"name": "sig", "fieldType": "signature"},
    ]


def test_document_field_names_empty_without_a_form(tmp_path):
    out = ok({"input": make_pdf(tmp_path), "includeDocument": True})
    assert out["document"]["fieldNames"] == []
