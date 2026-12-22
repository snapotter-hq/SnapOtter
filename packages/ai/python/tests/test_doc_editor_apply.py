import copy
import json
import os
import re
import shutil
import subprocess
import sys
import time

import pytest

fitz = pytest.importorskip("fitz")
Image = pytest.importorskip("PIL.Image")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
SCRIPT = os.path.join(HERE, "..", "doc_editor_apply.py")
INSPECT = os.path.join(HERE, "..", "doc_editor_inspect.py")

from pdfedit_fixtures import make_annot_pdf, make_pdf, make_radio_group_pdf  # noqa: E402

FONT = {"family": "noto-sans", "bold": False, "italic": False}
TRIPLE = {"left": "", "center": "", "right": ""}
DOC_DEFAULTS = {
    "formValues": {},
    "deleteFields": [],
    "redactSearch": [],
    "replaceAll": [],
    "bookmarks": None,
    "metadata": None,
    "pageLabels": None,
    "headerFooter": None,
    "bates": None,
    "watermark": None,
    "attachments": {"add": [], "remove": []},
}
EXPORT_DEFAULTS = {
    "flatten": False,
    "scrubMetadata": False,
    "linearize": False,
    "encrypt": None,
    "digitalSignature": None,
}


def run_cli(script, args):
    proc = subprocess.run(
        [sys.executable, script, json.dumps(args)], capture_output=True, text=True
    )
    lines = proc.stdout.strip().splitlines()
    assert len(lines) == 1, (proc.stdout, proc.stderr)
    return json.loads(lines[0]), proc.returncode


def apply(args):
    out, code = run_cli(SCRIPT, args)
    assert code == 0, out
    assert out["ok"] is True
    return out


def inspect_pages(path):
    out, code = run_cli(INSPECT, {"input": path})
    assert code == 0, out
    return out["pages"]


def ops_doc(pages, objects=(), document=None, export=None):
    return {
        "version": 1,
        "pages": pages,
        "objects": list(objects),
        "document": copy.deepcopy({**DOC_DEFAULTS, **(document or {})}),
        "export": copy.deepcopy({**EXPORT_DEFAULTS, **(export or {})}),
    }


def base_ref(page_id, index, rotate=0):
    return {
        "id": page_id,
        "kind": "source",
        "source": "base",
        "index": index,
        "rotate": rotate,
        "cropBox": None,
    }


def r(x0, y0, x1, y1):
    return {"x0": x0, "y0": y0, "x1": x1, "y1": y1}


def pt(x, y):
    return {"x": x, "y": y}


def quad_of(b):
    return [
        pt(b["x0"], b["y0"]),
        pt(b["x1"], b["y0"]),
        pt(b["x0"], b["y1"]),
        pt(b["x1"], b["y1"]),
    ]


def span_with(pages, index, text):
    return next(s for s in pages[index]["spans"] if text in s["text"])


def text_edit(oid, page_id, span, new_text):
    font = span["font"]
    return {
        "id": oid,
        "pageId": page_id,
        "type": "textEdit",
        "bbox": span["bbox"],
        "origin": span["origin"],
        "dir": span["dir"],
        "originalText": span["text"],
        "text": new_text,
        "font": {"family": "original", "bold": False, "italic": False},
        "originalFont": {
            "name": font["name"],
            "xref": font["xref"],
            "flags": font["flags"],
        },
        "size": font["size"],
        "color": font["color"],
        "ocr": False,
    }


def text_box(oid, page_id, box, text, mode="content"):
    return {
        "id": oid,
        "pageId": page_id,
        "type": "textBox",
        "rect": box,
        "rotation": 0,
        "text": text,
        "font": FONT,
        "underline": False,
        "size": 12,
        "color": "#000000",
        "align": "left",
        "lineHeight": 1.2,
        "background": None,
        "border": None,
        "opacity": 1,
        "mode": mode,
    }


def image_obj(oid, page_id, box, asset_id, role="image"):
    return {
        "id": oid,
        "pageId": page_id,
        "type": "image",
        "rect": box,
        "rotation": 0,
        "assetId": asset_id,
        "opacity": 1,
        "crop": None,
        "role": role,
    }


def qpdf_check(path):
    if shutil.which("qpdf") is None:
        pytest.skip("qpdf not installed")
    proc = subprocess.run(["qpdf", "--check", path], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def write_png(tmp_path, name="img.png", color=(200, 30, 30)):
    path = os.path.join(str(tmp_path), name)
    Image.new("RGB", (40, 30), color).save(path)
    return path


def make_base(tmp_path):
    """Three pages: page 0 with text, a highlight, a note, three fields and a
    link; page 1 rotated 90; page 2 with a CropBox offset from the MediaBox."""
    doc = fitz.open()
    p0 = doc.new_page()
    p0.insert_text((72, 100), "Invoice 2024 total", fontsize=12, fontname="helv")
    p0.insert_text((72, 200), "Secret account 12345", fontsize=12, fontname="helv")
    p0.insert_text((72, 300), "Edit me please", fontsize=12, fontname="helv")
    p0.add_highlight_annot(p0.search_for("Invoice")[0])
    p0.add_text_annot((400, 100), "Old note")
    for ftype, name, box, value, flags in (
        (fitz.PDF_WIDGET_TYPE_TEXT, "name", (72, 400, 272, 420), "Ada", 1),
        (fitz.PDF_WIDGET_TYPE_CHECKBOX, "agree", (72, 440, 86, 454), False, 0),
        (fitz.PDF_WIDGET_TYPE_TEXT, "old", (72, 480, 272, 500), "x", 0),
    ):
        w = fitz.Widget()
        w.field_type = ftype
        w.field_name = name
        w.rect = fitz.Rect(*box)
        w.field_value = value
        w.field_flags = flags
        p0.add_widget(w)
    p0.insert_link(
        {
            "kind": fitz.LINK_URI,
            "from": fitz.Rect(72, 700, 200, 720),
            "uri": "https://example.com",
        }
    )
    p1 = doc.new_page()
    p1.insert_text((72, 100), "Rotated Invoice page", fontsize=12, fontname="helv")
    p1.insert_text((72, 200), "Remove this copy", fontsize=12, fontname="helv")
    p1.set_rotation(90)
    p2 = doc.new_page()
    p2.insert_text((100, 150), "Cropped Invoice page", fontsize=12, fontname="helv")
    p2.set_cropbox(fitz.Rect(50, 50, 562, 742))
    path = os.path.join(str(tmp_path), "base.pdf")
    doc.save(path)
    doc.close()
    return path


def full_ops(tmp_path, base):
    pages = inspect_pages(base)
    annots0 = {a["type"]: a["xref"] for a in pages[0]["annots"]}
    span_secret = span_with(pages, 0, "Secret")
    span_edit = span_with(pages, 0, "Edit me")
    span_rot = span_with(pages, 1, "Rotated")
    page_refs = [
        base_ref("p0", 0),
        base_ref("p1", 1, rotate=90),
        base_ref("p2", 2),
        {
            "id": "p3",
            "kind": "source",
            "source": "src",
            "index": 0,
            "rotate": 0,
            "cropBox": None,
        },
        {
            "id": "p4",
            "kind": "blank",
            "width": 300,
            "height": 400,
            "rotate": 0,
            "cropBox": None,
        },
        {
            "id": "p5",
            "kind": "image",
            "assetId": "img",
            "width": 200,
            "height": 150,
            "rotate": 0,
            "cropBox": None,
        },
    ]
    style = {"fill": None, "width": 1, "dash": None, "opacity": 1}
    objects = [
        text_edit("te", "p0", span_edit, "Edited line"),
        {
            "id": "red",
            "pageId": "p0",
            "type": "redaction",
            "rects": [span_secret["bbox"]],
            "fill": "#000000",
            "overlayText": "",
        },
        {
            "id": "wo",
            "pageId": "p0",
            "type": "whiteout",
            "rect": r(400, 300, 500, 350),
            "color": "#ffffff",
        },
        image_obj("im", "p0", r(400, 600, 500, 680), "img"),
        image_obj("sig", "p2", r(300, 600, 400, 650), "img", role="signature"),
        text_box("tb", "p1", r(72, 300, 300, 340), "Box on rotated"),
        text_box("fta", "p2", r(100, 300, 300, 340), "Free note", mode="annotation"),
        {
            "id": "lu",
            "pageId": "p2",
            "type": "link",
            "rect": r(100, 400, 200, 420),
            "target": {"kind": "url", "url": "https://snapotter.example/x"},
        },
        {
            "id": "lp",
            "pageId": "p0",
            "type": "link",
            "rect": r(72, 600, 200, 620),
            "target": {"kind": "page", "pageId": "p2", "y": 0},
        },
        {
            "id": "hl",
            "pageId": "p1",
            "type": "markup",
            "subtype": "highlight",
            "quads": [quad_of(span_rot["bbox"])],
            "color": "#ffff00",
            "opacity": 1,
        },
        {
            "id": "nt",
            "pageId": "p0",
            "type": "note",
            "point": pt(500, 150),
            "color": "#ffd400",
            "icon": "Comment",
        },
        {
            "id": "ik",
            "pageId": "p0",
            "type": "ink",
            "strokes": [[pt(300, 500), pt(320, 520), pt(340, 500)]],
            "color": "#0000ff",
            "width": 2,
            "opacity": 1,
        },
        {
            "id": "sh",
            "pageId": "p2",
            "type": "shape",
            "shape": "rect",
            "rect": r(300, 200, 400, 260),
            "color": "#ff0000",
            **style,
        },
        {
            "id": "st",
            "pageId": "p0",
            "type": "stamp",
            "rect": r(300, 700, 420, 760),
            "rotation": 0,
            "stamp": {"kind": "preset", "name": "Approved"},
        },
        {
            "id": "ms",
            "pageId": "p0",
            "type": "measure",
            "kind": "distance",
            "points": [pt(72, 550), pt(144, 550)],
            "scale": {"pdfPoints": 72, "value": 1, "unit": "in"},
            "color": "#e11d48",
            "width": 1,
        },
        {
            "id": "ap",
            "pageId": "p0",
            "type": "annotPatch",
            "xref": annots0["Highlight"],
            "meta": {"contents": "patched", "replies": [], "status": "none"},
        },
        {"id": "ad", "pageId": "p0", "type": "annotDelete", "xref": annots0["Text"]},
        {
            "id": "ff",
            "pageId": "p2",
            "type": "formField",
            "fieldType": "text",
            "name": "newfield",
            "rect": r(100, 500, 300, 520),
            "tooltip": "",
            "required": False,
            "readOnly": False,
            "defaultValue": "",
            "options": [],
            "exportValue": "Yes",
            "multiline": False,
            "maxLength": 0,
            "comb": False,
            "fontSize": 0,
            "buttonLabel": "",
            "buttonAction": {"kind": "none"},
        },
    ]
    text_style = {"font": FONT, "size": 10, "color": "#000000"}
    document = {
        "formValues": {"name": "Grace", "agree": True},
        "deleteFields": ["old"],
        "redactSearch": [
            {
                "query": "copy",
                "caseSensitive": False,
                "wholeWord": True,
                "pageIds": ["p1"],
                "fill": "#000000",
            },
            {
                "query": "zzznomatch",
                "caseSensitive": False,
                "wholeWord": False,
                "pageIds": "all",
                "fill": "#000000",
            },
        ],
        "replaceAll": [
            {
                "find": "Invoice",
                "replace": "Receipt",
                "caseSensitive": True,
                "wholeWord": True,
            }
        ],
        "bookmarks": [
            {
                "title": "Start",
                "pageId": "p0",
                "children": [
                    {"title": "Crop", "pageId": "p2", "y": 100, "children": []}
                ],
            }
        ],
        "metadata": {
            "title": "Edited",
            "author": "Grace",
            "subject": "",
            "keywords": "",
        },
        "pageLabels": [
            {"startPageId": "p0", "style": "r", "prefix": "", "firstNumber": 1},
            {"startPageId": "p3", "style": "D", "prefix": "", "firstNumber": 1},
        ],
        "headerFooter": {
            "header": TRIPLE,
            "footer": {"left": "Page {page} of {pages}", "center": "", "right": ""},
            **text_style,
            "margin": 24,
            "pages": "all",
            "skipFirst": False,
        },
        "bates": {
            "prefix": "ABC",
            "suffix": "",
            "start": 1,
            "digits": 6,
            "position": "top-right",
            **text_style,
            "margin": 24,
            "pages": "all",
        },
        "watermark": {
            "kind": "text",
            "text": "DRAFT",
            **{**text_style, "size": 48},
            "opacity": 0.25,
            "rotation": 45,
            "position": "center",
            "layer": "under",
            "pages": "all",
        },
        "attachments": {
            "add": [{"assetId": "att", "name": "notes.txt", "description": "d"}],
            "remove": [],
        },
    }
    src = make_pdf(
        tmp_path, [{"text": [(72, 100, "Inserted page", 12, "helv")]}], name="src.pdf"
    )
    att = os.path.join(str(tmp_path), "notes.txt")
    with open(att, "w") as f:
        f.write("attached")
    args = {
        "input": base,
        "password": None,
        "sources": {"src": src},
        "images": {"img": write_png(tmp_path)},
        "attachments": {"att": att},
        "fonts": {},
        "ops": ops_doc(page_refs, objects, document),
        "inspect": None,
        "author": "grace",
        "date": "2026-12-22",
    }
    return args


def annots_by_type(page):
    return {a.type[1]: a for a in page.annots()}


def test_full_document_touches_every_feature_group(tmp_path):
    base = make_base(tmp_path)
    args = full_ops(tmp_path, base)
    args["output"] = os.path.join(str(tmp_path), "out.pdf")
    result = apply(args)

    assert result["pages"] == 6
    assert result["replaceSkipped"] == 0
    assert result["readOnlyFilled"] == ["name"]
    codes = [w["code"] for w in result["warnings"]]
    assert codes.count("REDACT_NO_MATCH") == 1
    assert "SPAN_NOT_FOUND" not in codes and "ANNOT_NOT_FOUND" not in codes

    doc = fitz.open(args["output"])
    texts = [p.get_text() for p in doc]

    # Pages: order, rotation, CropBox, inserted, blank and image pages.
    assert doc[1].rotation == 90
    assert tuple(doc[2].cropbox) == pytest.approx((50, 50, 562, 742), abs=0.01)
    assert "Inserted page" in texts[3]
    assert (doc[4].rect.width, doc[4].rect.height) == (300, 400)
    assert len(doc[5].get_images()) == 1

    # Text: span edit, replace-all on every base page, redaction (drawn and search).
    assert "Edited line" in texts[0] and "Edit me please" not in texts[0]
    assert "Receipt 2024 total" in texts[0] and "Invoice" not in texts[0]
    assert "Rotated Receipt page" in texts[1]
    assert "Cropped Receipt page" in texts[2]
    assert "Secret" not in texts[0] and "12345" not in texts[0]
    assert "Remove this" in texts[1] and "copy" not in texts[1]

    # Content: text boxes, images (signature role too), whiteout, links.
    assert "Box on rotated" in texts[1]
    assert len(doc[0].get_images()) == 1 and len(doc[2].get_images()) == 1
    assert any(
        d.get("fill") == (1.0, 1.0, 1.0)
        and tuple(d["rect"]) == pytest.approx((400, 300, 500, 350), abs=0.5)
        for d in doc[0].get_drawings()
    )
    assert any(
        link.get("uri") == "https://snapotter.example/x" for link in doc[2].get_links()
    )
    assert any(
        link["kind"] == fitz.LINK_GOTO and link["page"] == 2
        for link in doc[0].get_links()
    )
    assert any(link.get("uri") == "https://example.com" for link in doc[0].get_links())

    # Annotations: created, patched, deleted; FreeText from a text box gets the author.
    a0 = [(a.type[1], a.info["content"]) for a in doc[0].annots()]
    assert ("Highlight", "patched") in a0
    assert ("Text", "Old note") not in a0
    types0 = {t for t, _c in a0}
    assert {"Ink", "Stamp", "Line", "Text"} <= types0
    assert ("Line", "1.00 in") in a0
    page1 = doc[1]
    assert "Highlight" in annots_by_type(page1)
    page2 = doc[2]
    a2 = annots_by_type(page2)
    assert a2["FreeText"].info["title"] == "grace"
    assert "Square" in a2

    # Forms: values, deleted field, created field.
    values = {w.field_name: w.field_value for p in doc for w in p.widgets()}
    assert values["name"] == "Grace"
    assert values["agree"] not in ("Off", False, "")
    assert "old" not in values
    assert "newfield" in values and doc[2].first_widget is not None

    # Document ops.
    assert [row[:3] for row in doc.get_toc()] == [[1, "Start", 1], [2, "Crop", 3]]
    assert doc[0].get_label() == "i" and doc[3].get_label() == "1"
    assert "Page 1 of 6" in texts[0] and "Page 6 of 6" in texts[5]
    assert "ABC000001" in texts[0] and "ABC000006" in texts[5]
    assert all("DRAFT" in t for t in texts)
    assert doc.embfile_names() == ["notes.txt"]
    assert doc.embfile_get("notes.txt") == b"attached"
    assert doc.metadata["title"] == "Edited"
    doc.close()
    qpdf_check(args["output"])


def test_export_scrub_then_flatten(tmp_path):
    base = make_annot_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc(
        [base_ref("p0", 0)],
        document={
            "metadata": {"title": "T", "author": "A", "subject": "", "keywords": ""}
        },
        export={"flatten": True, "scrubMetadata": True},
    )
    apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    doc = fitz.open(out)
    assert len(list(doc[0].annots())) == 0
    assert not (doc.metadata or {}).get("title")
    doc.close()
    qpdf_check(out)


def test_header_title_token_reads_the_source_title(tmp_path):
    base = make_base(tmp_path)
    titled = fitz.open(base)
    titled.set_metadata({"title": "Contract X"})
    path = os.path.join(str(tmp_path), "titled.pdf")
    titled.save(path)
    titled.close()
    out = os.path.join(str(tmp_path), "out.pdf")
    header = {
        "header": {"left": "{title}", "center": "", "right": ""},
        "footer": TRIPLE,
        "font": FONT,
        "size": 10,
        "color": "#000000",
        "margin": 24,
        "pages": "all",
        "skipFirst": False,
    }
    ops = ops_doc([base_ref("p0", 0)], document={"headerFooter": header})
    apply({"input": path, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    doc = fitz.open(out)
    assert "Contract X" in doc[0].get_text()
    doc.close()


def test_empty_ops_keep_page_texts(tmp_path):
    base = make_base(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc([base_ref("p0", 0), base_ref("p1", 1, rotate=90), base_ref("p2", 2)])
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    assert result["warnings"] == [] and result["readOnlyFilled"] == []
    before, after = fitz.open(base), fitz.open(out)
    assert [p.get_text() for p in after] == [p.get_text() for p in before]
    assert [p.rotation for p in after] == [0, 90, 0]
    before.close()
    after.close()
    qpdf_check(out)


def test_same_ops_twice_give_the_same_texts(tmp_path):
    base = make_base(tmp_path)
    args = full_ops(tmp_path, base)
    texts = []
    for name in ("a.pdf", "b.pdf"):
        args["output"] = os.path.join(str(tmp_path), name)
        apply(args)
        with fitz.open(args["output"]) as doc:
            texts.append([p.get_text() for p in doc])
    assert texts[0] == texts[1]


def test_unsupported_version(tmp_path):
    base = make_pdf(tmp_path)
    ops = {**ops_doc([base_ref("p0", 0)]), "version": 2}
    out, code = run_cli(
        SCRIPT, {"input": base, "output": str(tmp_path / "o.pdf"), "ops": ops}
    )
    assert code == 0 and out["code"] == "UNSUPPORTED_VERSION"


def test_unknown_asset(tmp_path):
    base = make_pdf(tmp_path)
    ops = ops_doc(
        [base_ref("p0", 0)], [image_obj("im", "p0", r(10, 10, 50, 50), "nope")]
    )
    out, code = run_cli(
        SCRIPT, {"input": base, "output": str(tmp_path / "o.pdf"), "ops": ops}
    )
    assert code == 0 and out["code"] == "ASSET_MISSING"
    assert not os.path.exists(tmp_path / "o.pdf")


def test_module_input_errors_pass_through(tmp_path):
    base = make_pdf(tmp_path, password="pw")
    out, code = run_cli(
        SCRIPT,
        {
            "input": base,
            "output": str(tmp_path / "o.pdf"),
            "ops": ops_doc([base_ref("p0", 0)]),
        },
    )
    assert code == 0 and out["code"] == "PASSWORD_REQUIRED"


def test_patch_on_a_duplicated_page_changes_only_that_copy(tmp_path):
    annots = fitz.open(make_annot_pdf(tmp_path))
    annots.new_page(0).insert_text((72, 100), "Front", fontsize=12, fontname="helv")
    base = os.path.join(str(tmp_path), "two.pdf")
    annots.save(base)
    annots.close()
    square = next(
        a["xref"] for a in inspect_pages(base)[1]["annots"] if a["type"] == "Square"
    )
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc(
        [base_ref("b1", 1), base_ref("a0", 0), base_ref("b1dup", 1)],
        [
            {
                "id": "ap",
                "pageId": "b1dup",
                "type": "annotPatch",
                "xref": square,
                "rect": r(72, 500, 150, 520),
                "meta": {"contents": "only this copy", "replies": [], "status": "none"},
            },
            {"id": "gone", "pageId": "a0", "type": "annotDelete", "xref": square},
        ],
    )
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    assert [(w["code"], w["objectId"]) for w in result["warnings"]] == [
        ("ANNOT_NOT_FOUND", "gone")
    ]
    doc = fitz.open(out)
    # Hold the pages: an Annot outlives a temporary page object only as a dangling pointer.
    page0, page2 = doc[0], doc[2]
    first, copy = annots_by_type(page0)["Square"], annots_by_type(page2)["Square"]
    assert copy.info["content"] == "only this copy"
    assert tuple(copy.rect) == pytest.approx((72, 500, 150, 520), abs=1.5)
    assert first.info["content"] == ""
    assert tuple(first.rect) == pytest.approx((72, 150, 172, 200), abs=2)
    assert "Front" in doc[1].get_text()
    doc.close()
    qpdf_check(out)


def test_200_pages_of_simple_ops_run_quickly(tmp_path):
    n = 200
    base = make_pdf(
        tmp_path,
        [{"text": [(72, 100, f"Line on page {i + 1}", 12, "helv")]} for i in range(n)],
    )
    pages = [base_ref(f"p{i}", i) for i in range(n)]
    objects = []
    for i in range(n):
        pid = f"p{i}"
        objects += [
            {
                "id": f"w{i}",
                "pageId": pid,
                "type": "whiteout",
                "rect": r(400, 400, 450, 450),
                "color": "#ffffff",
            },
            text_box(f"t{i}", pid, r(72, 200, 300, 230), f"Box {i + 1}"),
            {
                "id": f"h{i}",
                "pageId": pid,
                "type": "markup",
                "subtype": "highlight",
                "quads": [quad_of(r(72, 88, 160, 103))],
                "color": "#ffff00",
                "opacity": 1,
            },
        ]
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc(pages, objects)
    started = time.perf_counter()
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    elapsed = time.perf_counter() - started
    print(f"\n200-page apply: {elapsed:.2f} s, {os.path.getsize(out) / 1e6:.2f} MB")
    assert result["pages"] == n
    assert elapsed < 60
    doc = fitz.open(out)
    assert "Box 200" in doc[n - 1].get_text()
    doc.close()
    qpdf_check(out)


def test_signed_tagged_xfa_base_warns(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    sig = fitz.Widget()
    sig.field_type = fitz.PDF_WIDGET_TYPE_SIGNATURE
    sig.field_name = "sig"
    sig.rect = fitz.Rect(72, 400, 272, 450)
    xref = page.add_widget(sig).xref
    value = doc.get_new_xref()
    doc.update_object(value, "<</Type/Sig/Filter/Adobe.PPKLite/Contents<00>>>")
    doc.xref_set_key(xref, "V", f"{value} 0 R")
    catalog = doc.pdf_catalog()
    doc.xref_set_key(catalog, "StructTreeRoot", "<</Type/StructTreeRoot>>")
    doc.xref_set_key(catalog, "AcroForm/XFA", "[(template) ()]")
    base = os.path.join(str(tmp_path), "signed.pdf")
    doc.save(base)
    doc.close()
    out = os.path.join(str(tmp_path), "out.pdf")
    result = apply(
        {
            "input": base,
            "output": out,
            "ops": ops_doc([base_ref("p0", 0)]),
            "date": "2026-12-22",
        }
    )
    assert sorted(w["code"] for w in result["warnings"]) == [
        "SIGNATURE_INVALIDATED",
        "TAGS_STALE",
        "XFA_PRESENT",
    ]


def _whiteout(page_id):
    return {
        "id": "w",
        "pageId": page_id,
        "type": "whiteout",
        "rect": r(0, 0, 10, 10),
        "color": "#ffffff",
    }


DANGLING = {
    "object": lambda ops: ops["objects"].append(
        {
            "id": "red",
            "pageId": "ghost",
            "type": "redaction",
            "rects": [r(0, 0, 9, 9)],
            "fill": "#000000",
            "overlayText": "",
        }
    ),
    "redactSearch": lambda ops: ops["document"]["redactSearch"].append(
        {
            "query": "Hello",
            "caseSensitive": False,
            "wholeWord": False,
            "pageIds": ["p0", "ghost"],
            "fill": "#000000",
        }
    ),
    "link target": lambda ops: ops["objects"].append(
        {
            "id": "lk",
            "pageId": "p0",
            "type": "link",
            "rect": r(0, 0, 9, 9),
            "target": {"kind": "page", "pageId": "ghost"},
        }
    ),
    "page label": lambda ops: ops["document"].update(
        pageLabels=[
            {"startPageId": "ghost", "style": "D", "prefix": "", "firstNumber": 1}
        ]
    ),
    "bookmark": lambda ops: ops["document"].update(
        bookmarks=[
            {
                "title": "a",
                "pageId": "p0",
                "children": [{"title": "b", "pageId": "ghost", "children": []}],
            }
        ]
    ),
    "signature field": lambda ops: ops["export"].update(
        digitalSignature={
            "certAssetId": "c",
            "certPassword": "",
            "field": {"kind": "new", "pageId": "ghost", "rect": r(0, 0, 9, 9)},
            "reason": "",
            "location": "",
            "contactInfo": "",
        }
    ),
}


@pytest.mark.parametrize("where", list(DANGLING))
def test_dangling_page_references_are_rejected(tmp_path, where):
    base = make_pdf(tmp_path)
    ops = ops_doc([base_ref("p0", 0)])
    DANGLING[where](ops)
    out = str(tmp_path / "o.pdf")
    result, code = run_cli(SCRIPT, {"input": base, "output": out, "ops": ops})
    assert code == 0 and result["code"] == "INVALID_SETTINGS", result
    assert "ghost" in result["error"]
    assert not os.path.exists(out)


SHAPES = {
    "no objects": lambda ops: ops.pop("objects"),
    "no document": lambda ops: ops.pop("document"),
    "pages not a list": lambda ops: ops.update(pages={"p0": 0}),
    "page without index": lambda ops: ops["pages"][0].pop("index"),
    "page without id": lambda ops: ops["pages"][0].pop("id"),
    "object without type": lambda ops: ops["objects"].append(
        {"id": "x", "pageId": "p0"}
    ),
    "object without rect": lambda ops: ops["objects"].append(
        {"id": "x", "pageId": "p0", "type": "whiteout"}
    ),
    "markup without quads": lambda ops: ops["objects"].append(
        {
            "id": "x",
            "pageId": "p0",
            "type": "markup",
            "subtype": "highlight",
            "color": "#ffff00",
        }
    ),
    "unknown object type": lambda ops: ops["objects"].append(
        {"id": "x", "pageId": "p0", "type": "sticker"}
    ),
    "missing nested key": lambda ops: ops["document"].pop("attachments"),
}


@pytest.mark.parametrize("where", list(SHAPES))
def test_malformed_documents_get_a_coded_error(tmp_path, where):
    base = make_pdf(tmp_path)
    ops = ops_doc([base_ref("p0", 0)], [_whiteout("p0")])
    SHAPES[where](ops)
    result, code = run_cli(
        SCRIPT, {"input": base, "output": str(tmp_path / "o.pdf"), "ops": ops}
    )
    assert code == 0 and result.get("code") == "INVALID_SETTINGS", result


XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>'


def make_rich_pdf(tmp_path):
    """Four pages with a nested styled outline (and a URI entry), Info with a
    custom key, XMP, page labels, an attachment, /Lang, viewer preferences,
    page mode and layout, a hidden layer, a named-destination link on page 0
    to page 3 and a GoTo link on page 3 to page 0."""
    doc = fitz.open()
    for i in range(4):
        doc.new_page().insert_text((72, 100), f"Page {i}", fontsize=12, fontname="helv")
    layer = doc.add_ocg("Layer A", on=False)
    doc[0].insert_text((72, 200), "layered", oc=layer)
    doc.set_toc(
        [
            [
                1,
                "A",
                2,
                {
                    "kind": fitz.LINK_GOTO,
                    "color": (1, 0, 0),
                    "bold": True,
                    "italic": True,
                    "collapse": True,
                },
            ],
            [2, "A1", 3],
            [3, "A1a", 4],
            [1, "B", 1],
            [1, "Site", -1, {"kind": fitz.LINK_URI, "uri": "https://example.com/"}],
        ]
    )
    cat = doc.pdf_catalog()
    names = doc.get_new_xref()
    doc.update_object(names, f"<</Names[(far)[{doc[3].xref} 0 R /XYZ 0 500 0]]>>")
    doc.xref_set_key(cat, "Names", f"<</Dests {names} 0 R>>")
    link = doc.get_new_xref()
    doc.update_object(
        link,
        "<</Type/Annot/Subtype/Link/Rect[72 600 200 620]/Border[0 0 0]/Dest(far)>>",
    )
    doc.xref_set_key(doc[0].xref, "Annots", f"[{link} 0 R]")
    doc[3].insert_link(
        {
            "kind": fitz.LINK_GOTO,
            "from": fitz.Rect(72, 300, 200, 320),
            "page": 0,
            "to": fitz.Point(0, 50),
        }
    )
    doc.set_page_labels(
        [
            {"startpage": 0, "prefix": "", "style": "r", "firstpagenum": 1},
            {"startpage": 2, "prefix": "x-", "style": "D", "firstpagenum": 5},
        ]
    )
    doc.embfile_add("notes.txt", b"kept", filename="notes.txt", desc="base file")
    doc.set_metadata(
        {
            "title": "Base title",
            "author": "Base author",
            "creationDate": "D:20200101000000",
        }
    )
    info = int(doc.xref_get_key(-1, "Info")[1].split()[0])
    doc.xref_set_key(info, "Custom", "(custom value)")
    doc.set_xml_metadata(XMP)
    doc.xref_set_key(cat, "Lang", "(de-DE)")
    doc.xref_set_key(cat, "PageMode", "/UseOutlines")
    doc.xref_set_key(cat, "PageLayout", "/TwoColumnLeft")
    doc.xref_set_key(cat, "ViewerPreferences", "<</DisplayDocTitle true>>")
    path = os.path.join(str(tmp_path), "rich.pdf")
    doc.save(path)
    doc.close()
    return path


def _apply_rich(tmp_path, pages, **document):
    base = make_rich_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    refs = [base_ref(f"p{i}", i) for i in pages]
    result = apply(
        {
            "input": base,
            "output": out,
            "ops": ops_doc(refs, document=document),
            "date": "2026-12-22",
        }
    )
    return base, out, result


def _dest(doc, xref):
    kind, value = doc.xref_get_key(xref, "Dest")
    return value


def test_empty_ops_keep_document_structures(tmp_path):
    base_path, out_path, _ = _apply_rich(tmp_path, range(4))
    base, out = fitz.open(base_path), fitz.open(out_path)

    def shape(doc):
        rows = []
        for level, title, page, dest in doc.get_toc(simple=False):
            style = {k: dest.get(k) for k in ("color", "bold", "italic", "collapse")}
            rows.append((level, title, page, style, dest.get("uri")))
        return rows

    assert shape(out) == shape(base)
    for b, o in zip(
        base.get_toc(simple=False)[:4], out.get_toc(simple=False)[:4], strict=True
    ):
        assert (
            _dest(out, o[3]["xref"]).split("R", 1)[1]
            == base.xref_get_key(b[3]["xref"], "A/D")[1].split("R", 1)[1]
        )
    assert (
        out.metadata["title"] == "Base title"
        and out.metadata["author"] == "Base author"
    )
    assert out.metadata["creationDate"] == "D:20200101000000"
    info = int(out.xref_get_key(-1, "Info")[1].split()[0])
    assert out.xref_get_key(info, "Custom") == ("string", "custom value")
    assert out.get_xml_metadata() == XMP
    assert (
        [p.get_label() for p in out]
        == [p.get_label() for p in base]
        == ["i", "ii", "x-5", "x-6"]
    )
    assert (
        out.embfile_names() == ["notes.txt"] and out.embfile_get("notes.txt") == b"kept"
    )
    assert out.embfile_info("notes.txt")["description"] == "base file"
    cat = out.pdf_catalog()
    assert out.xref_get_key(cat, "Lang") == ("string", "de-DE")
    # PyMuPDF's save sets /PageMode /UseAttachments whenever there are embedded files.
    assert out.xref_get_key(cat, "PageMode") == ("name", "/UseAttachments")
    assert out.xref_get_key(cat, "PageLayout") == ("name", "/TwoColumnLeft")
    assert out.xref_get_key(cat, "ViewerPreferences/DisplayDocTitle") == (
        "bool",
        "true",
    )
    assert [(o["name"], o["on"]) for o in out.get_ocgs().values()] == [
        ("Layer A", False)
    ]
    page0, page3 = out[0], out[3]
    assert [link["page"] for link in page0.get_links()] == [3]
    assert out.xref_get_key(page0.get_links()[0]["xref"], "Dest")[1].endswith(
        "/XYZ 0 500 0]"
    )
    assert [link["page"] for link in page3.get_links()] == [0]
    base.close()
    out.close()
    qpdf_check(out_path)


def test_reorder_and_delete_remap_the_outline_labels_and_links(tmp_path):
    _base, out_path, _ = _apply_rich(tmp_path, [3, 0, 2])
    out = fitz.open(out_path)
    # "A" pointed at the deleted page 1: dropped, its children move up a level.
    assert [row[:3] for row in out.get_toc()] == [
        [1, "A1", 3],
        [2, "A1a", 1],
        [1, "B", 2],
        [1, "Site", -1],
    ]
    assert [p.get_label() for p in out] == ["x-6", "i", "x-5"]
    page0, page1 = out[0], out[1]
    assert [link["page"] for link in page0.get_links()] == [1]
    assert [link["page"] for link in page1.get_links()] == [0]
    out.close()
    qpdf_check(out_path)


def test_explicit_empty_bookmarks_remove_the_outline(tmp_path):
    _base, out_path, _ = _apply_rich(tmp_path, range(4), bookmarks=[])
    with fitz.open(out_path) as out:
        assert out.get_toc() == []


def test_explicit_metadata_replaces(tmp_path):
    meta = {"title": "New", "author": "Me", "subject": "S", "keywords": "k"}
    _base, out_path, _ = _apply_rich(tmp_path, range(4), metadata=meta)
    with fitz.open(out_path) as out:
        assert (
            out.metadata["title"],
            out.metadata["author"],
            out.metadata["subject"],
        ) == ("New", "Me", "S")
        assert not out.get_xml_metadata()


def test_listed_base_attachments_are_removed(tmp_path):
    _base, out_path, _ = _apply_rich(
        tmp_path, range(4), attachments={"add": [], "remove": ["notes.txt"]}
    )
    with fitz.open(out_path) as out:
        assert out.embfile_names() == []


def test_explicit_labels_replace_the_base_labels(tmp_path):
    labels = [{"startPageId": "p0", "style": "A", "prefix": "", "firstNumber": 1}]
    _base, out_path, _ = _apply_rich(tmp_path, range(4), pageLabels=labels)
    with fitz.open(out_path) as out:
        assert [p.get_label() for p in out] == ["A", "B", "C", "D"]


def test_scrub_removes_carried_info_keys(tmp_path):
    base = make_rich_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc([base_ref("p0", 0)], export={"scrubMetadata": True})
    apply({"input": base, "output": out, "ops": ops, "date": "2026-12-22"})
    with fitz.open(out) as doc:
        assert not doc.metadata.get("title")
        info = doc.xref_get_key(-1, "Info")
        assert (
            info[0] == "null"
            or doc.xref_get_key(int(info[1].split()[0]), "Custom")[0] == "null"
        )
        assert not doc.get_xml_metadata()


def test_page_mode_is_kept_without_attachments(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    doc.xref_set_key(doc.pdf_catalog(), "PageMode", "/UseOutlines")
    base = os.path.join(str(tmp_path), "mode.pdf")
    doc.save(base)
    doc.close()
    out = os.path.join(str(tmp_path), "out.pdf")
    apply(
        {
            "input": base,
            "output": out,
            "ops": ops_doc([base_ref("p0", 0)]),
            "date": "2026-12-22",
        }
    )
    with fitz.open(out) as result:
        assert result.xref_get_key(result.pdf_catalog(), "PageMode") == (
            "name",
            "/UseOutlines",
        )


def test_digital_signature_cert_is_not_an_apply_asset(tmp_path):
    base = make_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    signature = {
        "certAssetId": "cert",
        "certPassword": "",
        "field": {"kind": "new", "pageId": "p0", "rect": r(72, 400, 272, 450)},
        "reason": "",
        "location": "",
        "contactInfo": "",
    }
    ops = ops_doc([base_ref("p0", 0)], export={"digitalSignature": signature})
    result = apply({"input": base, "output": out, "ops": ops, "date": "2026-12-22"})
    assert result["pages"] == 1 and os.path.exists(out)


def embedded_fonts_pdf(tmp_path):
    """Page 0 plain; page 1 draws a rect before its text (so copying shifts
    object numbers) and sets two lines in two different embedded fonts."""
    from pdfedit_fixtures import font_file_from_builtin

    serif = font_file_from_builtin(tmp_path, "tiro", "serif.otf")
    mono = font_file_from_builtin(tmp_path, "cour", "mono.otf")
    doc = fitz.open()
    doc.new_page().insert_text((72, 100), "Plain page", fontsize=12, fontname="helv")
    page = doc.new_page()
    page.draw_rect(fitz.Rect(50, 50, 100, 100), color=(1, 0, 0))
    page.insert_font(fontname="F1", fontfile=serif)
    page.insert_font(fontname="F2", fontfile=mono)
    page.insert_text((72, 200), "Serif words here", fontsize=12, fontname="F1")
    page.insert_text((72, 240), "Mono words here", fontsize=12, fontname="F2")
    path = os.path.join(str(tmp_path), "fonts.pdf")
    doc.save(path)
    doc.close()
    return path


def test_original_font_xrefs_are_mapped_into_the_built_document(tmp_path):
    base = embedded_fonts_pdf(tmp_path)
    pages = inspect_pages(base)
    serif = span_with(pages, 1, "Serif words")
    mono = span_with(pages, 1, "Mono words")
    source_fonts = {f[4]: f[0] for f in fitz.open(base)[1].get_fonts()}
    assert (serif["font"]["xref"], mono["font"]["xref"]) == (
        source_fonts["F1"],
        source_fonts["F2"],
    )
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc(
        [base_ref("one", 1), base_ref("zero", 0), base_ref("dup", 1)],
        [
            text_edit("s1", "one", serif, "Serif edited"),
            text_edit("m1", "one", mono, "Mono edited"),
            text_edit("s2", "dup", serif, "Serif copy"),
        ],
    )
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    assert [w for w in result["warnings"] if w["code"] == "FONT_FALLBACK"] == []
    edited = {
        s["text"].strip(): s["font"]["name"]
        for p in inspect_pages(out)
        for s in p["spans"]
    }
    assert edited["Serif edited"] == serif["font"]["name"]
    assert edited["Mono edited"] == mono["font"]["name"]
    assert edited["Serif copy"] == serif["font"]["name"]
    assert edited["Plain page"] == "Helvetica"


def test_an_unmapped_original_font_falls_back(tmp_path):
    base = embedded_fonts_pdf(tmp_path)
    serif = span_with(inspect_pages(base), 1, "Serif words")
    # Page 0's font exists in the source but not on page 1's copy.
    serif["font"]["xref"] = fitz.open(base)[0].get_fonts()[0][0]
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc([base_ref("one", 1)], [text_edit("s1", "one", serif, "Serif edited")])
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    assert [(w["code"], w["objectId"]) for w in result["warnings"]] == [
        ("FONT_FALLBACK", "s1")
    ]
    assert "Serif edited" in fitz.open(out)[0].get_text()


def test_patch_reply_ids_follow_the_xref_map():
    from doc_editor_apply import _translate

    obj = {
        "id": "ap",
        "pageId": "p",
        "type": "annotPatch",
        "xref": 10,
        "meta": {
            "contents": "c",
            "replies": [
                {"id": "x11", "contents": "kept", "createdAt": "2026-01-01"},
                {"id": "x99", "contents": "unmapped", "createdAt": "2026-01-01"},
                {"id": "fresh", "contents": "new", "createdAt": "2026-01-01"},
            ],
            "status": "none",
        },
    }
    translated = _translate(obj, {"p": {10: 4, 11: 6}}, [])
    assert translated["xref"] == 4
    assert [r["id"] for r in translated["meta"]["replies"]] == ["x6", "x99", "fresh"]


def thread_of(doc, index):
    """{author: (contents, creation date, IRT parent's author, state)} for the
    Text annots of a page, plus the popup parents' authors."""
    page = doc[index]
    xrefs = {x for x, _, _ in page.annot_xrefs()}

    def key(xref, name):
        kind, value = doc.xref_get_key(xref, name)
        return None if kind == "null" else value

    def target(xref, name):
        kind, value = doc.xref_get_key(xref, name)
        if kind != "xref":
            return None
        found = int(value.split()[0])
        assert found in xrefs
        return found

    thread, popups = {}, []
    for xref in xrefs:
        if key(xref, "Subtype") == "/Popup":
            parent = target(xref, "Parent")
            popups.append(key(parent, "T"))
            assert target(parent, "Popup") == xref
            continue
        irt = target(xref, "IRT")
        name = key(xref, "T") + (":state" if key(xref, "State") else "")
        thread[name] = (
            key(xref, "Contents"),
            key(xref, "CreationDate"),
            key(irt, "T") if irt else None,
            key(xref, "State"),
        )
    return thread, sorted(popups)


def test_empty_ops_keep_comment_threads(tmp_path):
    from pdfedit_fixtures import make_thread_pdf

    base = make_thread_pdf(tmp_path)
    expected, expected_popups = thread_of(fitz.open(base), 1)
    assert expected["Carol"][2] == "Bob" and expected["Alice:state"][3] == "Accepted"
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = ops_doc([base_ref("one", 1), base_ref("zero", 0), base_ref("dup", 1)])
    apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    doc = fitz.open(out)
    for index in (0, 2):
        assert thread_of(doc, index) == (expected, expected_popups)
    qpdf_check(out)


def test_patching_the_parent_keeps_the_replies(tmp_path):
    from pdfedit_fixtures import make_thread_pdf

    base = make_thread_pdf(tmp_path)
    source = fitz.open(base)
    authors = {}
    for xref, _, _ in source[1].annot_xrefs():
        if source.xref_get_key(xref, "Subtype")[1] == "/Text":
            name = source.xref_get_key(xref, "T")[1]
            state = source.xref_get_key(xref, "State")[0] != "null"
            authors[name + (":state" if state else "")] = xref
    expected, _ = thread_of(source, 1)
    out = os.path.join(str(tmp_path), "out.pdf")
    patch = {
        "id": "p",
        "pageId": "one",
        "type": "annotPatch",
        "xref": authors["Alice"],
        "meta": {
            "contents": "Please check again",
            "replies": [
                {
                    "id": f"x{authors['Bob']}",
                    "contents": "Checked it",
                    "createdAt": "2026-12-02",
                }
            ],
            "status": "accepted",
        },
    }
    ops = ops_doc([base_ref("zero", 0), base_ref("one", 1)], [patch])
    result = apply(
        {
            "input": base,
            "output": out,
            "ops": ops,
            "author": "Dana",
            "date": "2026-12-22",
        }
    )
    assert result["warnings"] == []
    thread, _ = thread_of(fitz.open(out), 1)
    assert thread["Alice"][0] == "Please check again"
    assert thread["Bob"] == expected["Bob"]
    assert thread["Carol"] == expected["Carol"]
    assert thread["Alice:state"] == expected["Alice:state"]
    assert "Dana" not in thread
    qpdf_check(out)


def test_replacing_the_parent_keeps_the_thread(tmp_path):
    from pdfedit_fixtures import make_thread_pdf

    base = make_thread_pdf(tmp_path)
    source = fitz.open(base)
    authors = {}
    for xref, _, _ in source[1].annot_xrefs():
        if source.xref_get_key(xref, "Subtype")[1] == "/Text":
            name = source.xref_get_key(xref, "T")[1]
            state = source.xref_get_key(xref, "State")[0] != "null"
            authors[name + (":state" if state else "")] = xref
    expected, _ = thread_of(source, 1)
    out = os.path.join(str(tmp_path), "out.pdf")
    moved = {
        "id": "n",
        "pageId": "one",
        "type": "note",
        "point": {"x": 200, "y": 300},
        "color": "#ffd400",
        "icon": "Note",
        "replacesXref": authors["Alice"],
        "meta": {
            "contents": "Please check",
            "replies": [
                {
                    "id": f"x{authors['Bob']}",
                    "contents": "Checked it",
                    "createdAt": "2026-12-02",
                }
            ],
            "status": "accepted",
        },
    }
    ops = ops_doc([base_ref("zero", 0), base_ref("one", 1)], [moved])
    result = apply(
        {
            "input": base,
            "output": out,
            "ops": ops,
            "author": "Dana",
            "date": "2026-12-22",
        }
    )
    assert result["warnings"] == []
    doc = fitz.open(out)
    thread, _ = thread_of(doc, 1)
    # The replacement keeps the original author and date; the thread moves to it.
    assert thread["Alice"][0] == "Please check"
    assert thread["Alice"][1] == expected["Alice"][1]
    assert thread["Bob"] == expected["Bob"]
    assert thread["Carol"] == expected["Carol"]
    assert thread["Alice:state"] == expected["Alice:state"]
    assert "Dana" not in thread
    page = doc[1]
    parents = [a.rect for a in page.annots() if a.type[1] == "Text" and not a.irt_xref]
    assert len(parents) == 1
    assert abs(parents[0].x0 - 200) < 0.5 and abs(parents[0].y0 - 300) < 0.5
    qpdf_check(out)


def test_replacement_reply_ids_follow_the_xref_map():
    from doc_editor_apply import _translate

    obj = {
        "id": "h",
        "pageId": "p",
        "type": "markup",
        "replacesXref": 10,
        "meta": {
            "contents": "c",
            "replies": [{"id": "x11", "contents": "kept", "createdAt": "2026-01-01"}],
            "status": "none",
        },
    }
    translated = _translate(obj, {"p": {10: 4, 11: 6}}, [])
    assert translated["replacesXref"] == 4
    assert [r["id"] for r in translated["meta"]["replies"]] == ["x6"]


def test_measure_labels_survive_a_form_field_on_the_same_page(tmp_path):
    base = make_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    scale = {"pdfPoints": 72, "value": 1, "unit": "in"}
    ops = ops_doc(
        [base_ref("b0", 0)],
        [
            {
                "id": "area",
                "pageId": "b0",
                "type": "measure",
                "kind": "area",
                "points": [pt(100, 300), pt(172, 300), pt(172, 372), pt(100, 372)],
                "scale": scale,
            },
            {
                "id": "ff",
                "pageId": "b0",
                "type": "formField",
                "fieldType": "text",
                "name": "late",
                "rect": r(100, 500, 300, 520),
                "tooltip": "",
                "required": False,
                "readOnly": False,
                "defaultValue": "",
                "options": [],
                "exportValue": "Yes",
                "multiline": False,
                "maxLength": 0,
                "comb": False,
                "fontSize": 0,
                "buttonLabel": "",
                "buttonAction": {"kind": "none"},
            },
        ],
    )
    apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    doc = fitz.open(out)
    doc.bake(annots=True, widgets=False)
    assert "1.00 in²" in doc[0].get_text()
    doc.close()
    qpdf_check(out)


@pytest.mark.parametrize("rotate", [90, 270])
def test_form_field_on_a_rotated_output_page_is_turned_with_it(tmp_path, rotate):
    base = make_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    field = {
        "id": "ff",
        "pageId": "b0",
        "type": "formField",
        "fieldType": "text",
        "name": "turned",
        "rect": r(100, 100, 130, 300),
        "tooltip": "",
        "required": False,
        "readOnly": False,
        "defaultValue": "Hello",
        "options": [],
        "exportValue": "Yes",
        "multiline": False,
        "maxLength": 0,
        "comb": False,
        "fontSize": 0,
        "buttonLabel": "",
        "buttonAction": {"kind": "none"},
    }
    ops = ops_doc([base_ref("b0", 0, rotate=rotate)], [field])
    apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    doc = fitz.open(out)
    page = doc[0]
    assert page.rotation == rotate
    widget = next(page.widgets())
    assert doc.xref_get_key(widget.xref, "MK/R")[1] == str(rotate)
    stream = int(doc.xref_get_key(widget.xref, "AP/N")[1].split()[0])
    # BBox is laid out wide (the field as the viewer shows it), the matrix turns it
    assert doc.xref_get_key(stream, "BBox")[1] == "[0 0 200 30]"
    qpdf_check(out)


def test_widget_delete_removes_one_radio_button_through_the_xref_map(tmp_path):
    base = make_radio_group_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    kids = [w for w in inspect_pages(base)[0]["widgets"] if w["name"] == "color"]
    assert [k["onState"] for k in kids] == ["Red", "Green", "Blue"]
    objects = [
        {"id": "d1", "pageId": "p0", "type": "widgetDelete", "xref": kids[1]["xref"]},
        {"id": "d2", "pageId": "p0", "type": "widgetDelete", "xref": 99999},
    ]
    ops = ops_doc([base_ref("p0", 0)], objects)
    result = apply(
        {"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"}
    )
    assert [(w["code"], w["objectId"]) for w in result["warnings"]] == [
        ("ANNOT_NOT_FOUND", "d2")
    ]
    left = [w for w in inspect_pages(out)[0]["widgets"] if w["name"] == "color"]
    assert [k["onState"] for k in left] == ["Red", "Blue"]
    qpdf_check(out)


def test_widget_delete_on_the_last_button_drops_the_group(tmp_path):
    base = make_radio_group_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    kids = [w for w in inspect_pages(base)[0]["widgets"] if w["name"] == "color"]
    objects = [
        {"id": f"d{i}", "pageId": "p0", "type": "widgetDelete", "xref": k["xref"]}
        for i, k in enumerate(kids)
    ]
    apply(
        {
            "input": base,
            "output": out,
            "ops": ops_doc([base_ref("p0", 0)], objects),
            "author": "a",
            "date": "2026-12-22",
        }
    )
    assert [w["name"] for w in inspect_pages(out)[0]["widgets"]] == ["ok"]
    qpdf_check(out)


def crop_redaction_pdf(tmp_path):
    """One page with its own CropBox [100 50 600 800] (mediabox frame): the
    word OUTSIDEWORD sits left of it, USERCROPWORD inside it but outside the
    user crop the test applies, and "Visible target" inside both."""
    doc = fitz.open()
    page = doc.new_page(width=600, height=800)
    page.insert_text((20, 100), "OUTSIDEWORD", fontsize=12, fontname="helv")
    page.insert_text((150, 700), "USERCROPWORD", fontsize=12, fontname="helv")
    page.insert_text((200, 150), "Visible target here", fontsize=12, fontname="helv")
    page.set_cropbox(fitz.Rect(100, 50, 600, 800))
    path = os.path.join(str(tmp_path), "cropped.pdf")
    doc.save(path)
    doc.close()
    return path


def whole_page_text(path):
    doc = fitz.open(path)
    page = doc[0]
    page.set_cropbox(page.mediabox)
    return page.get_text()


def test_redaction_ignores_crops_and_user_crops_still_apply(tmp_path):
    base = crop_redaction_pdf(tmp_path)
    pages = inspect_pages(base)
    target = span_with(pages, 0, "Visible target")
    # "target" in the inspect (original crop) frame, as the web sends it.
    word = next(w for w in fitz.open(base)[0].get_text("words") if w[4] == "target")
    ref = {**base_ref("p", 0), "cropBox": r(0, 0, 400, 500)}
    ops = ops_doc(
        [ref],
        [{"id": "a", "pageId": "p", "type": "redaction", "rects": [r(*word[:4])],
          "fill": "#000000", "overlayText": ""}],
        document={
            "redactSearch": [
                {"query": q, "caseSensitive": False, "wholeWord": False, "pageIds": "all",
                 "fill": "#000000"}
                for q in ("OUTSIDEWORD", "USERCROPWORD")
            ]
        },
    )
    out = os.path.join(str(tmp_path), "out.pdf")
    result = apply({"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    assert [w for w in result["warnings"] if w["code"] == "REDACT_NO_MATCH"] == []
    text = whole_page_text(out)
    assert "OUTSIDEWORD" not in text and "USERCROPWORD" not in text
    assert "target" not in text and "Visible" in text and "here" in text
    assert target["text"].startswith("Visible")
    # The user crop is applied after the redaction pass, in the original frame.
    assert fitz.open(out)[0].cropbox == fitz.Rect(100, 50, 500, 550)


def test_objects_on_a_user_cropped_page_land_in_the_original_frame(tmp_path):
    base = crop_redaction_pdf(tmp_path)
    box = r(150, 300, 250, 340)
    ref = {**base_ref("p", 0), "cropBox": r(50, 50, 400, 500)}
    ops = ops_doc([ref], [{"id": "w", "pageId": "p", "type": "whiteout", "rect": box,
                           "color": "#ff0000"}])
    out = os.path.join(str(tmp_path), "out.pdf")
    apply({"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    page = fitz.open(out)[0]
    # The page now starts 50pt right and down: the box moved by the same amount.
    pix = page.get_pixmap()
    assert pix.pixel(150, 270) == (255, 0, 0)
    assert pix.pixel(205, 325) != (255, 0, 0)


def test_bookmark_on_a_user_cropped_page_keeps_its_u_space_y(tmp_path):
    base = crop_redaction_pdf(tmp_path)
    ref = {**base_ref("p", 0), "cropBox": r(50, 50, 400, 500)}
    ops = ops_doc(
        [ref], document={"bookmarks": [{"title": "Mark", "pageId": "p", "y": 100, "children": []}]}
    )
    out = os.path.join(str(tmp_path), "out.pdf")
    apply({"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    doc = fitz.open(out)
    xref = doc.get_toc(simple=False)[0][3]["xref"]
    dest = doc.xref_get_key(xref, "Dest")[1]
    y = float(re.search(r"/XYZ [\d.-]+ ([\d.-]+)", dest).group(1))
    # Original crop top is PDF y 750; U y = 100 is 650 whatever the user crop.
    assert y == pytest.approx(650)


LEAK_NEEDLES = ("secretword", "confidential", "confiden-")


def leaks(path):
    """Every place a needle survives in the saved file."""
    found = []

    def check(where, value):
        if value is None:
            return
        if isinstance(value, bytes):
            variants = [value.lower()]
            for codec in ("utf-8", "utf-16-le", "utf-16-be"):
                variants.append(value.decode(codec, errors="ignore").lower().encode())
            for needle in LEAK_NEEDLES:
                for form in (needle.encode(), needle.encode("utf-16-be"), needle.encode().hex().encode(),
                             needle.encode("utf-16-be").hex().encode()):
                    if any(form in v for v in variants):
                        found.append((where, needle))
            return
        text = str(value).lower()
        found.extend((where, n) for n in LEAK_NEEDLES if n in text)

    doc = fitz.open(path)
    for i, page in enumerate(doc):
        crop = page.cropbox
        page.set_cropbox(page.mediabox)
        check(f"text {i}", page.get_text())
        page.set_cropbox(crop)
        for w in page.widgets():
            check(f"widget {w.field_name}", w.field_value)
            check(f"widget DV {w.field_name}", doc.xref_get_key(w.xref, "DV")[1])
        for xref, _, _ in page.annot_xrefs():
            for key in ("Contents", "T", "Subj", "RC"):
                check(f"annot {xref} {key}", doc.xref_get_key(xref, key)[1])
        for link in page.get_links():
            check("link", link.get("uri"))
    for entry in doc.get_toc():
        check("outline", entry[1])
    check("metadata", doc.metadata)
    check("xmp", doc.get_xml_metadata())
    for name in doc.embfile_names():
        check("attachment name", name)
        check("attachment info", doc.embfile_info(name))
        check(f"attachment {name}", doc.embfile_get(name))
    for xref in range(1, doc.xref_length()):
        try:
            check(f"object {xref}", doc.xref_object(xref, compressed=True))
            if doc.xref_is_stream(xref):
                check(f"stream {xref}", doc.xref_stream(xref))
        except Exception:  # noqa: BLE001
            continue
    doc.close()
    with open(path, "rb") as f:
        check("file bytes", f.read())
    return sorted(set(found))


def leak_ops():
    return ops_doc(
        [base_ref("p0", 0), base_ref("p1", 1)],
        document={
            "formValues": {"later": "filled with SECRETWORD now"},
            "redactSearch": [
                {"query": q, "caseSensitive": False, "wholeWord": False, "pageIds": "all",
                 "fill": "#000000"}
                for q in ("secretword", "confidential")
            ],
        },
    )


def test_redaction_leaves_no_trace_of_the_term(tmp_path):
    from pdfedit_fixtures import make_leak_pdf

    base = make_leak_pdf(tmp_path)
    assert len(leaks(base)) > 10
    out = os.path.join(str(tmp_path), "out.pdf")
    result = apply({"input": base, "output": out, "ops": leak_ops(), "author": "a", "date": "2026-12-22"})
    assert leaks(out) == []
    codes = {w["code"]: w for w in result["warnings"]}
    assert "REDACT_REMOVED_ANNOT" in codes and codes["REDACT_REMOVED_ANNOT"]["objectId"] is None
    assert "REDACT_SCRUBBED_DOCUMENT" in codes
    assert "REDACT_NO_MATCH" not in codes

    doc = fitz.open(out)
    page = doc[0]
    # The harmless twins survive.
    assert "Customer" in page.get_text() and "Other line keeps going" in page.get_text()
    values = {w.field_name: w.field_value for w in page.widgets()}
    # "filled" shows the term in its appearance, so the page search boxes it
    # and the field is deleted; "later" was filled in this save and cleared.
    assert values["keep"] == "harmless" and "filled" not in values and values["later"] == ""
    assert any(a.info.get("content") == "harmless note" for a in page.annots())
    assert any(link.get("uri") == "https://keep.example/" for link in page.get_links())
    assert [e[1] for e in doc.get_toc()] == ["Chapter ", "Keep chapter"]
    assert doc.metadata["subject"] == "plain"
    assert sorted(doc.embfile_names()) == ["keep.txt"]
    assert "others" in doc.get_xml_metadata()
    doc.close()
    qpdf_check(out)


def test_scrub_metadata_with_redaction_also_leaves_no_trace(tmp_path):
    from pdfedit_fixtures import make_leak_pdf

    base = make_leak_pdf(tmp_path)
    out = os.path.join(str(tmp_path), "out.pdf")
    ops = leak_ops()
    ops["export"]["scrubMetadata"] = True
    apply({"input": base, "output": out, "ops": ops, "author": "a", "date": "2026-12-22"})
    assert leaks(out) == []
