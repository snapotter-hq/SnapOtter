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
    assert widgets[4]["options"] == ["France", "Spain", "Italy"]
    assert widgets[0]["onState"] is None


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
    assert code == 1
    assert out["code"] == "PASSWORD_REQUIRED"
    out, code = inspect({"input": path, "password": "nope"})
    assert code == 1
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
    assert code == 1 and out["code"] == "PAGE_OUT_OF_RANGE"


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
    assert result["document"]["flags"]["scanned"] is True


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
