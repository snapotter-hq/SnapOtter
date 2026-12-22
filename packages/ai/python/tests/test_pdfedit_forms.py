import json
import os
import shutil
import subprocess
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_common import InputError  # noqa: E402
from pdfedit_fixtures import make_form_pdf, make_pdf, make_radio_group_pdf  # noqa: E402
from pdfedit_forms import (  # noqa: E402
    create_fields,
    delete_fields,
    delete_widget_by_xref,
    fill_values,
)

RECT = {"x0": 72, "y0": 300, "x1": 200, "y1": 320}


def field(kind, name, **kw):
    obj = {
        "id": f"id-{name}-{kw.get('exportValue', '')}",
        "type": "formField",
        "fieldType": kind,
        "name": name,
        "rect": RECT,
    }
    obj.update(kw)
    return obj


def widgets(doc):
    return {w.field_name: w for p in doc for w in p.widgets()}


def kid_states(doc, name):
    return [w.on_state() for p in doc for w in p.widgets() if w.field_name == name]


def values(doc):
    return {w.field_name: w.field_value for p in doc for w in p.widgets()}


def reopen(doc, tmp_path, name="out.pdf"):
    path = os.path.join(str(tmp_path), name)
    doc.save(path, garbage=3)
    doc.close()
    return path, fitz.open(path)


def qpdf_clean(path):
    if shutil.which("qpdf") is None:
        pytest.skip("qpdf not installed")
    proc = subprocess.run(["qpdf", "--check", path], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def inspect_widgets(path):
    out = subprocess.run(
        [
            sys.executable,
            os.path.join(HERE, "..", "doc_editor_inspect.py"),
            json.dumps({"input": path}),
        ],
        capture_output=True,
        text=True,
    )
    assert out.returncode == 0, out.stdout + out.stderr
    data = json.loads(out.stdout)
    return {w["name"]: w for page in data["pages"] for w in page["widgets"]}


def test_fill_every_type_and_read_back(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    warnings = []
    fill_values(
        doc,
        {
            "name": "Grace",
            "agree": False,
            "choice": True,
            "country": "Spain",
            "tags": ["green"],
        },
        warnings,
    )
    assert warnings == []
    path, doc = reopen(doc, tmp_path)
    vals = values(doc)
    assert vals["name"] == "Grace"
    assert vals["country"] == "Spain"
    assert vals["agree"] in ("Off", False)
    out = inspect_widgets(path)
    assert out["name"]["value"] == "Grace"
    assert out["agree"]["value"] is False
    assert out["country"]["value"] == "Spain"
    assert out["tags"]["value"] == ["green"]
    qpdf_clean(path)


def test_checkbox_true_uses_on_state_and_false_is_off(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    fill_values(doc, {"ok": True}, [])
    path, doc = reopen(doc, tmp_path)
    assert inspect_widgets(path)["ok"]["value"] is True
    assert inspect_widgets(path)["ok"]["onState"] == "On"
    assert doc.xref_get_key(widgets(doc)["ok"].xref, "V")[1] == "/On"
    fill_values(doc, {"ok": False}, [])
    _path, doc = reopen(doc, tmp_path, "out2.pdf")
    assert doc.xref_get_key(widgets(doc)["ok"].xref, "V")[1] == "/Off"
    assert inspect_widgets(_path)["ok"]["value"] is False


def test_radio_group_selection_persists(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    warnings = []
    fill_values(doc, {"color": "Blue"}, warnings)
    assert warnings == []
    path, doc = reopen(doc, tmp_path)
    kids = [w for w in doc[0].widgets() if w.field_name == "color"]
    assert len(kids) == 3
    states = {doc.xref_get_key(w.xref, "AS")[1] for w in kids}
    assert states == {"/Off", "/Blue"}
    parent = doc.xref_get_key(kids[0].xref, "Parent")[1].split()[0]
    assert doc.xref_get_key(int(parent), "V")[1] == "/Blue"
    chosen = [
        w
        for w in inspect_widgets(path).values()
        if w["name"] == "color" and w["value"] is True
    ]
    assert len(chosen) == 1 and chosen[0]["onState"] == "Blue"
    qpdf_clean(path)


def test_radio_unknown_option_warns_and_false_clears(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    warnings = []
    fill_values(doc, {"color": "Purple"}, warnings)
    assert [w["code"] for w in warnings] == ["FIELD_NOT_FOUND"]
    fill_values(doc, {"color": False}, [])
    kids = [w for w in doc[0].widgets() if w.field_name == "color"]
    assert {doc.xref_get_key(w.xref, "AS")[1] for w in kids} == {"/Off"}


def test_unknown_field_names_warn(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    warnings = []
    fill_values(doc, {"nope": "x"}, warnings)
    delete_fields(doc, ["ghost"], warnings)
    assert [w["code"] for w in warnings] == ["FIELD_NOT_FOUND", "FIELD_NOT_FOUND"]


def test_read_only_field_is_filled_and_listed(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    page = doc[0]
    widget = next(w for w in page.widgets() if w.field_name == "name")
    widget.field_flags = 1
    widget.update()
    readonly = fill_values(doc, {"name": "Locked"}, [])
    assert readonly == ["name"]
    assert widgets(doc)["name"].field_value == "Locked"


def test_filled_values_are_visible_to_other_viewers(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    fill_values(doc, {"name": "Grace Hopper"}, [])
    path, doc = reopen(doc, tmp_path)
    # pdf.js falls back to the appearance stream when /V is missing; the text
    # must be in the regenerated appearance, with NeedAppearances unset.
    assert doc.xref_get_key(doc.pdf_catalog(), "AcroForm/NeedAppearances")[0] == "null"
    found = pdfjs_values(path)
    assert found["name"] == "Grace Hopper"


def pdfjs_rows(path):
    probe = os.path.join(
        HERE,
        "..",
        "..",
        "..",
        "..",
        "apps",
        "web",
        "node_modules",
        "pdfjs-dist",
        "legacy",
        "build",
        "pdf.mjs",
    )
    if shutil.which("node") is None or not os.path.exists(probe):
        pytest.skip("pdf.js not available")
    script = (
        f"import('{os.path.abspath(probe)}').then(async m=>{{"
        "const fs=await import('fs');"
        "const d=await m.getDocument({data:new Uint8Array(fs.readFileSync(process.argv[1]))}).promise;"
        "const a=await (await d.getPage(1)).getAnnotations();"
        "console.log(JSON.stringify(a.map(x=>[x.fieldName,x.buttonValue??null,x.fieldValue])));"
        "}).catch(e=>{console.error(e);process.exit(1)})"
    )
    out = subprocess.run(["node", "-e", script, path], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


def pdfjs_values(path):
    return {name: value for name, _button, value in pdfjs_rows(path)}


def test_radio_and_checkbox_values_are_visible_to_pdfjs(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    fill_values(doc, {"color": "Red", "ok": True}, [])
    path, doc = reopen(doc, tmp_path)
    rows = pdfjs_rows(path)
    assert {tuple(r) for r in rows if r[0] == "color"} == {
        ("color", "Red", "Red"),
        ("color", "Green", "Red"),
        ("color", "Blue", "Red"),
    }
    assert ["ok", None, "On"] in rows


def test_created_widgets_are_read_by_pdfjs(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    create_fields(
        doc[0],
        [
            field(
                "radio", "size", exportValue="S", rect={**RECT, "y0": 300, "y1": 314}
            ),
            field(
                "radio",
                "size",
                exportValue="M",
                rect={**RECT, "y0": 330, "y1": 344},
                defaultValue="M",
            ),
            field(
                "checkbox",
                "c",
                exportValue="Agreed",
                defaultValue="Agreed",
                rect={**RECT, "y0": 400, "y1": 414},
            ),
            field(
                "text", "t", defaultValue="hello", rect={**RECT, "y0": 450, "y1": 470}
            ),
        ],
        [],
    )
    path, doc = reopen(doc, tmp_path)
    rows = pdfjs_rows(path)
    assert {tuple(r) for r in rows if r[0] == "size"} == {
        ("size", "S", "M"),
        ("size", "M", "M"),
    }
    values = pdfjs_values(path)
    assert values["c"] == "Agreed" and values["t"] == "hello"


def test_create_one_of_each_field_type(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    objs = [
        field(
            "text",
            "t",
            required=True,
            multiline=True,
            tooltip="Your name",
            maxLength=40,
            fontSize=11,
            defaultValue="hi",
        ),
        field("text", "comb", comb=True, maxLength=8),
        field("checkbox", "c", exportValue="Agreed", defaultValue="Agreed"),
        field("combo", "cb", options=["a", "b"], defaultValue="b"),
        field("list", "l", options=["x", "y", "z"], readOnly=True),
        field("signature", "s"),
        field(
            "button",
            "go",
            buttonLabel="Go",
            buttonAction={"kind": "url", "url": "https://example.com/a?b=1"},
        ),
        field("button", "rst", buttonLabel="Reset", buttonAction={"kind": "reset"}),
    ]
    warnings = []
    made = create_fields(page, objs, warnings)
    assert warnings == [] and set(made) == {o["id"] for o in objs}
    path, doc = reopen(doc, tmp_path)
    page = doc[0]
    w = {x.field_name: x for x in page.widgets()}
    assert (
        w["t"].field_type_string == "Text"
        and w["t"].field_flags & 2
        and w["t"].field_flags & 4096
    )
    assert (
        w["t"].text_maxlen == 40
        and w["t"].field_label == "Your name"
        and w["t"].field_value == "hi"
    )
    assert w["comb"].field_flags & (1 << 24)
    assert w["c"].field_type_string == "CheckBox" and w["c"].field_value == "Agreed"
    assert w["c"].on_state() == "Agreed"
    assert w["cb"].field_type_string == "ComboBox" and w["cb"].choice_values == [
        "a",
        "b",
    ]
    assert w["cb"].field_value == "b"
    assert w["l"].field_type_string == "ListBox" and w["l"].field_flags & 1
    assert w["s"].field_type_string == "Signature"
    assert w["go"].field_type_string == "Button"
    assert doc.xref_get_key(w["go"].xref, "A/URI")[1] == "https://example.com/a?b=1"
    assert doc.xref_get_key(w["rst"].xref, "A/S")[1] == "/ResetForm"
    out = inspect_widgets(path)
    assert out["s"]["fieldType"] == "signature"
    assert out["c"]["value"] is True and out["c"]["onState"] == "Agreed"
    qpdf_clean(path)


def test_checkbox_export_value_respected_and_off_rejected(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    create_fields(doc[0], [field("checkbox", "c", exportValue="Y#es (1)")], [])
    path, doc = reopen(doc, tmp_path)
    page = doc[0]
    box = next(w for w in page.widgets() if w.field_name == "c")
    assert box.button_states()["normal"] == ["Off", "Y#23es#20#281#29"]
    fill_values(doc, {"c": True}, [])
    assert widgets(doc)["c"].field_value == "Y#es (1)"
    with pytest.raises(InputError):
        create_fields(doc[0], [field("checkbox", "bad", exportValue="Off")], [])


def test_created_radio_group_has_parent_kids_and_export_values(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    objs = [
        field("radio", "size", exportValue="S", rect={**RECT, "y0": 300, "y1": 314}),
        field(
            "radio",
            "size",
            exportValue="M",
            rect={**RECT, "y0": 330, "y1": 344},
            defaultValue="M",
        ),
        field("radio", "size", exportValue="L", rect={**RECT, "y0": 360, "y1": 374}),
    ]
    made = create_fields(doc[0], objs, [])
    assert len(set(made.values())) == 3
    path, doc = reopen(doc, tmp_path)
    assert kid_states(doc, "size") == ["S", "M", "L"]
    kids = [w for w in doc[0].widgets() if w.field_name == "size"]
    parents = {doc.xref_get_key(w.xref, "Parent")[1] for w in kids}
    assert len(parents) == 1
    fields = doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")[1]
    assert fields.count("0 R") == 1
    fill_values(doc, {"size": "L"}, [])
    path, doc = reopen(doc, tmp_path, "r2.pdf")
    chosen = [
        w
        for w in inspect_widgets(path).values()
        if w["name"] == "size" and w["value"] is True
    ]
    assert [c["onState"] for c in chosen] == ["L"]
    qpdf_clean(path)
    with pytest.raises(InputError):
        create_fields(
            doc[0],
            [
                field("radio", "dup", exportValue="A"),
                field("radio", "dup", exportValue="A"),
            ],
            [],
        )


def test_edit_replaces_widget_keeping_name(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    old = widgets(doc)["name"].xref
    warnings = []
    made = create_fields(
        doc[0],
        [field("text", "name", replacesXref=old, rect={**RECT, "y0": 400, "y1": 420})],
        warnings,
    )
    assert warnings == []
    _path, doc = reopen(doc, tmp_path)
    same = [w for w in doc[0].widgets() if w.field_name == "name"]
    assert len(same) == 1 and same[0].rect.y0 > 300
    assert made["id-name-"] > 0


def test_replace_one_radio_kid_joins_the_existing_group(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    kids = [w for w in doc[0].widgets() if w.field_name == "color"]
    blue = kids[2].xref
    create_fields(
        doc[0],
        [
            field(
                "radio",
                "color",
                exportValue="Cyan",
                replacesXref=blue,
                rect={**RECT, "y0": 200, "y1": 214},
            )
        ],
        [],
    )
    _path, doc = reopen(doc, tmp_path)
    assert sorted(kid_states(doc, "color")) == ["Cyan", "Green", "Red"]
    kids = [w for w in doc[0].widgets() if w.field_name == "color"]
    assert len({doc.xref_get_key(w.xref, "Parent")[1] for w in kids}) == 1
    assert doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")[1].count("0 R") == 2


def test_replacing_a_missing_xref_warns(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    warnings = []
    create_fields(doc[0], [field("text", "t", replacesXref=999)], warnings)
    assert [w["code"] for w in warnings] == ["ANNOT_NOT_FOUND"]
    assert not delete_widget_by_xref(doc[0], 999)


def test_delete_field_removes_widgets_parent_and_fields_entry(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    delete_fields(doc, ["color"], [])
    path, doc = reopen(doc, tmp_path)
    assert [w.field_name for w in doc[0].widgets()] == ["ok"]
    fields = doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")[1]
    assert fields.count("0 R") == 1
    qpdf_clean(path)
    doc = fitz.open(make_form_pdf(tmp_path))
    delete_fields(doc, ["choice", "name"], [])
    assert sorted(widgets(doc)) == ["agree", "country", "tags"]


def test_empty_signature_field_is_found_by_pyhanko(tmp_path):
    pytest.importorskip("pyhanko")
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.fields import enumerate_sig_fields

    doc = fitz.open(make_pdf(tmp_path))
    create_fields(doc[0], [field("signature", "Approver")], [])
    path, doc = reopen(doc, tmp_path)
    with open(path, "rb") as fh:
        found = [
            (name, value)
            for name, value, _ref in enumerate_sig_fields(PdfFileReader(fh))
        ]
    assert found == [("Approver", None)]


def test_duplicated_page_renamed_fields_are_fillable(tmp_path):
    from pdfedit_pages import build_document  # noqa: F401

    doc = fitz.open(make_form_pdf(tmp_path))
    doc.fullcopy_page(0)
    for i, w in enumerate(doc[1].widgets()):
        w.field_name = f"{w.field_name}#1"
        w.update()
    names = {w.field_name for p in doc for w in p.widgets()}
    assert "name#1" in names
    fill_values(doc, {"name#1": "Copy", "name": "Orig"}, [])
    vals = values(doc)
    assert vals["name#1"] == "Copy" and vals["name"] == "Orig"


def test_fill_on_rotated_page_keeps_geometry(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    doc[0].set_rotation(90)
    before = widgets(doc)["name"].rect
    fill_values(doc, {"name": "Rot"}, [])
    assert doc[0].rotation == 90
    assert widgets(doc)["name"].rect == before
    assert widgets(doc)["name"].field_value == "Rot"


def test_indirect_fields_array_is_updated(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    cat = doc.pdf_catalog()
    refs = doc.xref_get_key(cat, "AcroForm/Fields")[1]
    holder = doc.get_new_xref()
    doc.update_object(holder, refs)
    doc.xref_set_key(cat, "AcroForm/Fields", f"{holder} 0 R")
    delete_fields(doc, ["name"], [])
    create_fields(doc[0], [field("text", "fresh")], [])
    path, doc = reopen(doc, tmp_path)
    assert sorted(widgets(doc)) == ["agree", "choice", "country", "fresh", "tags"]
    assert "fresh" in inspect_widgets(path)


def _nested_form_pdf(tmp_path):
    """A text field "name" under a /T-only parent "person", with an INDIRECT
    AcroForm dictionary (what most real-world forms have)."""
    doc = fitz.open()
    page = doc.new_page()
    w = fitz.Widget()
    w.field_type = fitz.PDF_WIDGET_TYPE_TEXT
    w.field_name = "name"
    w.rect = fitz.Rect(72, 100, 272, 120)
    kid = page.add_widget(w).xref
    parent = doc.get_new_xref()
    doc.update_object(parent, f"<</T(person)/Kids[{kid} 0 R]>>")
    doc.xref_set_key(kid, "Parent", f"{parent} 0 R")
    cat = doc.pdf_catalog()
    form = doc.get_new_xref()
    doc.update_object(form, f"<</Fields[{parent} 0 R]/DA(/Helv 0 Tf 0 g)>>")
    doc.xref_set_key(cat, "AcroForm", f"{form} 0 R")
    path = os.path.join(str(tmp_path), "nested.pdf")
    doc.save(path)
    doc.close()
    return path


def test_replacing_a_nested_field_under_an_indirect_acroform(tmp_path):
    doc = fitz.open(_nested_form_pdf(tmp_path))
    page = doc[0]
    old = next(w for w in page.widgets() if w.field_name == "person.name").xref
    # editing the only kid empties its parent, which is dropped from /Fields
    create_fields(
        page, [field("text", "person.name", replacesXref=old, defaultValue="x")], []
    )
    path, doc = reopen(doc, tmp_path)
    assert [w.field_name for w in doc[0].widgets()] == ["person.name"]
    kind, value = doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")
    assert kind == "array" and value.count("0 R") == 1
    qpdf_clean(path)


def test_text_style_options_are_written_and_read_back(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    create_fields(
        doc[0],
        [
            field(
                "text", "secret", password=True, textColor="#ff0000", fontFamily="cour"
            ),
            field(
                "text", "mid", alignment="center", fontFamily="tiro", defaultValue="x"
            ),
            field("text", "right", alignment="right"),
            field(
                "combo", "ed", options=["a", "b"], editable=True, textColor="#0000ff"
            ),
            field("combo", "fixed", options=["a", "b"]),
            field("list", "many", options=["a", "b", "c"], multiSelect=True),
            field("list", "one", options=["a", "b", "c"]),
        ],
        [],
    )
    path, doc = reopen(doc, tmp_path)
    w = widgets(doc)
    assert w["secret"].field_flags & (1 << 13)
    assert not w["mid"].field_flags & (1 << 13)
    assert w["ed"].field_flags & (1 << 18) and not w["fixed"].field_flags & (1 << 18)
    assert w["many"].field_flags & (1 << 21) and not w["one"].field_flags & (1 << 21)
    assert tuple(round(c, 2) for c in w["secret"].text_color) == (1.0, 0.0, 0.0)
    assert [
        doc.xref_get_key(w[n].xref, "Q")[1] for n in ("secret", "mid", "right")
    ] == [
        "null",
        "1",
        "2",
    ]
    out = inspect_widgets(path)
    assert (out["secret"]["password"], out["secret"]["textColor"]) == (True, "#ff0000")
    assert (out["secret"]["fontFamily"], out["secret"]["alignment"]) == ("cour", "left")
    assert (out["mid"]["fontFamily"], out["mid"]["alignment"]) == ("tiro", "center")
    assert out["right"]["alignment"] == "right"
    assert out["ed"]["editable"] is True and out["fixed"]["editable"] is False
    assert out["many"]["multiSelect"] is True and out["one"]["multiSelect"] is False
    qpdf_clean(path)


def _ink_centroid_x(page, rect):
    pix = page.get_pixmap(clip=rect, dpi=144, colorspace=fitz.csGRAY)
    xs = [
        x
        for x in range(pix.width)
        for y in range(pix.height)
        if pix.pixel(x, y)[0] < 128
    ]
    return (sum(xs) / len(xs)) / pix.width if xs else None


def test_alignment_moves_the_drawn_value(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    wide = {**RECT, "x1": 400}
    create_fields(
        doc[0],
        [
            field("text", "l", defaultValue="Hi", rect={**wide, "y0": 100, "y1": 130}),
            field(
                "text",
                "c",
                defaultValue="Hi",
                alignment="center",
                rect={**wide, "y0": 200, "y1": 230},
            ),
            field(
                "text",
                "r",
                defaultValue="Hi",
                alignment="right",
                rect={**wide, "y0": 300, "y1": 330},
            ),
        ],
        [],
    )
    positions = [
        _ink_centroid_x(doc[0], fitz.Rect(72, y, 400, y + 30)) for y in (100, 200, 300)
    ]
    assert positions[0] < 0.2 and 0.4 < positions[1] < 0.6 and positions[2] > 0.8


def _rendered_equals_reference(tmp_path, rotation, kind="text", **extra):
    """A widget made for a /Rotate page must draw exactly like the same widget
    made on an unrotated page at the displayed position."""
    tall = {"x0": 100, "y0": 100, "x1": 130, "y1": 300}
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    created = create_fields(
        page,
        [field(kind, "f", rect=tall, defaultValue="Hello", **extra)],
        [],
        rotation=rotation,
    )
    page.set_rotation(rotation)
    shown = (
        fitz.Rect(tall["x0"], tall["y0"], tall["x1"], tall["y1"]) * page.rotation_matrix
    )
    path, doc = reopen(doc, tmp_path, f"rot{rotation}.pdf")
    got = doc[0].get_pixmap(clip=shown, dpi=144, colorspace=fitz.csGRAY)

    ref = fitz.open()
    ref_page = ref.new_page(width=doc[0].rect.width, height=doc[0].rect.height)
    box = {"x0": shown.x0, "y0": shown.y0, "x1": shown.x1, "y1": shown.y1}
    create_fields(
        ref_page, [field(kind, "f", rect=box, defaultValue="Hello", **extra)], []
    )
    want = ref_page.get_pixmap(clip=shown, dpi=144, colorspace=fitz.csGRAY)
    assert (got.width, got.height) == (want.width, want.height)
    diff = sum(abs(a - b) for a, b in zip(got.samples, want.samples, strict=True))
    assert diff / len(got.samples) < 2, diff / len(got.samples)
    ink = sum(1 for v in got.samples if v < 128)
    assert ink > 20
    return doc, created


@pytest.mark.parametrize("rotation", [90, 180, 270])
def test_text_field_on_a_rotated_page_reads_upright(tmp_path, rotation):
    doc, created = _rendered_equals_reference(tmp_path, rotation)
    xref = created["id-f-"]
    assert doc.xref_get_key(xref, "MK/R")[1] == str(rotation)
    ap = int(doc.xref_get_key(xref, "AP/N")[1].split()[0])
    assert doc.xref_get_key(ap, "Matrix")[1] != "[1 0 0 1 0 0]"
    page = doc[0]
    assert next(w for w in page.widgets()).field_value == "Hello"


@pytest.mark.parametrize("rotation", [90, 270])
def test_checkbox_and_filled_value_on_a_rotated_page(tmp_path, rotation):
    doc = fitz.open(make_pdf(tmp_path))
    tall = {"x0": 100, "y0": 100, "x1": 130, "y1": 300}
    create_fields(
        doc[0],
        [
            field("text", "t", rect=tall),
            field(
                "checkbox",
                "c",
                rect={**tall, "x0": 200, "x1": 230, "y0": 100, "y1": 130},
            ),
        ],
        [],
        rotation=rotation,
    )
    doc[0].set_rotation(rotation)
    path, doc = reopen(doc, tmp_path)
    fill_values(doc, {"t": "Filled", "c": True}, [])
    assert doc[0].rotation == rotation
    shown = fitz.Rect(100, 100, 130, 300) * doc[0].rotation_matrix
    after = doc[0].get_pixmap(clip=shown, dpi=144, colorspace=fitz.csGRAY)
    # the refilled appearance keeps the quarter turn: same render as a fresh upright field
    ref = fitz.open()
    ref_page = ref.new_page(width=doc[0].rect.width, height=doc[0].rect.height)
    create_fields(
        ref_page,
        [
            field(
                "text",
                "t",
                rect={"x0": shown.x0, "y0": shown.y0, "x1": shown.x1, "y1": shown.y1},
            )
        ],
        [],
    )
    fill_values(ref, {"t": "Filled"}, [])
    ref_page = ref[0]
    want = ref_page.get_pixmap(clip=shown, dpi=144, colorspace=fitz.csGRAY)
    diff = sum(abs(a - b) for a, b in zip(after.samples, want.samples, strict=True))
    assert diff / len(after.samples) < 2
    out = {w.field_name: w for w in doc[0].widgets()}
    assert out["c"].field_value == "Yes"
    qpdf_clean(path)


def test_name_conflicts_warn_but_still_create(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    warnings = []
    made = create_fields(
        doc[0],
        [
            field("text", "name"),
            field("text", "fresh", rect={**RECT, "y0": 400, "y1": 420}),
            field("text", "fresh", rect={**RECT, "y0": 430, "y1": 450}),
            field("text", "choice", rect={**RECT, "y0": 460, "y1": 480}),
            field(
                "radio", "choice", exportValue="Z", rect={**RECT, "y0": 500, "y1": 514}
            ),
        ],
        warnings,
    )
    assert [(w["code"], w["objectId"]) for w in warnings] == [
        ("FIELD_NAME_CONFLICT", "id-name-"),
        ("FIELD_NAME_CONFLICT", "id-fresh-"),
        ("FIELD_NAME_CONFLICT", "id-choice-"),
    ]
    assert made
    assert sum(1 for w in doc[0].widgets() if w.field_name == "fresh") == 2


def test_replacing_a_field_under_its_own_name_is_not_a_conflict(tmp_path):
    doc = fitz.open(make_form_pdf(tmp_path))
    old = widgets(doc)["name"].xref
    warnings = []
    create_fields(doc[0], [field("text", "name", replacesXref=old)], warnings)
    assert warnings == []


def test_radio_joining_its_own_group_is_not_a_conflict(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    warnings = []
    create_fields(
        doc[0],
        [
            field(
                "radio",
                "color",
                exportValue="Cyan",
                rect={**RECT, "y0": 200, "y1": 214},
            )
        ],
        warnings,
    )
    assert warnings == []


def test_delete_one_radio_kid_keeps_the_group_until_the_last(tmp_path):
    doc = fitz.open(make_radio_group_pdf(tmp_path))
    page = doc[0]
    kids = [w.xref for w in page.widgets() if w.field_name == "color"]
    assert delete_widget_by_xref(page, kids[1])
    path, doc = reopen(doc, tmp_path)
    assert sorted(kid_states(doc, "color")) == ["Blue", "Red"]
    assert doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")[1].count("0 R") == 2
    page = doc[0]
    for xref in [w.xref for w in page.widgets() if w.field_name == "color"]:
        assert delete_widget_by_xref(page, xref)
    path, doc = reopen(doc, tmp_path, "gone.pdf")
    assert [w.field_name for w in doc[0].widgets()] == ["ok"]
    assert doc.xref_get_key(doc.pdf_catalog(), "AcroForm/Fields")[1].count("0 R") == 1
    qpdf_clean(path)


def test_choice_options_with_labels_write_export_display_pairs(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    options = [
        {"value": "us", "label": "United States"},
        "ca",
        {"value": "uk", "label": "uk"},
    ]
    objs = [
        field("combo", "country", options=options, defaultValue="us"),
        field(
            "list",
            "pick",
            options=options,
            multiSelect=True,
            rect={**RECT, "y0": 340, "y1": 380},
        ),
    ]
    warnings = []
    create_fields(doc[0], objs, warnings)
    assert warnings == []
    path, doc = reopen(doc, tmp_path)
    w = {x.field_name: x for x in doc[0].widgets()}
    for name in ("country", "pick"):
        assert (
            doc.xref_get_key(w[name].xref, "Opt")[1]
            == "[[(us)(United States)](ca)(uk)]"
        )
    assert w["country"].field_value == "us"
    out = inspect_widgets(path)
    assert out["country"]["options"] == [
        {"value": "us", "label": "United States"},
        {"value": "ca", "label": "ca"},
        {"value": "uk", "label": "uk"},
    ]
    assert out["country"]["value"] == "us"
    fill_values(doc, {"pick": ["us", "uk"]}, [])
    pick = next(x for x in doc[0].widgets() if x.field_name == "pick")
    assert doc.xref_get_key(pick.xref, "I")[1] == "[0 2]"
    assert doc.xref_get_key(pick.xref, "V")[1] == "[(us)(uk)]"


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_inspect_reports_the_widget_rotation(tmp_path, rotation):
    doc = fitz.open(make_pdf(tmp_path))
    create_fields(doc[0], [field("text", "turned")], [], rotation=rotation)
    doc[0].set_rotation(rotation)
    path, _doc = reopen(doc, tmp_path)
    assert inspect_widgets(path)["turned"]["rotation"] == rotation


def _pair_choice_pdf(tmp_path):
    doc = fitz.open(make_pdf(tmp_path))
    page = doc[0]
    for i, (kind, name) in enumerate(
        (
            (fitz.PDF_WIDGET_TYPE_COMBOBOX, "country"),
            (fitz.PDF_WIDGET_TYPE_LISTBOX, "many"),
        )
    ):
        w = fitz.Widget()
        w.field_type = kind
        w.field_name = name
        w.rect = fitz.Rect(72, 100 + 80 * i, 260, 130 + 80 * i)
        w.choice_values = ["a", "b"]
        page.add_widget(w)
    for w in page.widgets():
        doc.xref_set_key(w.xref, "Opt", "[[(us)(United States)][(fr)(France)]]")
    path = os.path.join(str(tmp_path), "pairs.pdf")
    doc.save(path)
    return path


def test_combo_appearance_shows_the_label_and_keeps_the_export_value(tmp_path):
    doc = fitz.open(_pair_choice_pdf(tmp_path))
    fill_values(doc, {"country": "us"}, [])
    path, doc = reopen(doc, tmp_path)
    combo = next(w for w in doc[0].widgets() if w.field_name == "country")
    assert doc.xref_get_key(combo.xref, "V")[1] == "us"
    ap = int(doc.xref_get_key(combo.xref, "AP/N")[1].split()[0])
    stream = doc.xref_stream(ap)
    assert b"(United States)" in stream and b"(us)" not in stream
    baked = fitz.open(path)
    baked.bake(annots=True, widgets=True)
    assert "United States" in baked[0].get_text()
    assert pdfjs_values(path)["country"] in ("us", ["us"])
    assert inspect_widgets(path)["country"]["value"] == "us"
    qpdf_clean(path)


def test_choice_without_a_distinct_label_and_lists_are_unchanged(tmp_path):
    doc = fitz.open(_pair_choice_pdf(tmp_path))
    fill_values(doc, {"country": "fr", "many": ["us", "fr"]}, [])
    path, doc = reopen(doc, tmp_path)
    widgets_by_name = {w.field_name: w for w in doc[0].widgets()}
    assert doc.xref_get_key(widgets_by_name["country"].xref, "V")[1] == "fr"
    lst = widgets_by_name["many"]
    ap = int(doc.xref_get_key(lst.xref, "AP/N")[1].split()[0])
    stream = doc.xref_stream(ap)
    assert b"(United States)" in stream and b"(France)" in stream
    assert inspect_widgets(path)["many"]["value"] == ["us"]
    # an export value outside /Opt is written as given
    fill_values(doc, {"country": "zz"}, [])
    assert (
        doc.xref_get_key(
            next(w for w in doc[0].widgets() if w.field_name == "country").xref, "V"
        )[1]
        == "zz"
    )
