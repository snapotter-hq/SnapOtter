"""Pins the inspect output to the keys of inspect-types.ts (packages/shared/src/pdf-editor).

When an interface there changes, update the key lists here in the same commit.
"""

import json
import os
import subprocess
import sys

import pytest

pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
SCRIPT = os.path.join(HERE, "..", "doc_editor_inspect.py")
sys.path.insert(0, HERE)

from pdfedit_fixtures import make_annot_pdf, make_form_pdf, make_pdf  # noqa: E402

INSPECT_PAGE = {
    "index", "rotation", "rect", "mediabox", "cropbox", "transform", "label",
    "spans", "widgets", "annots", "links",
}  # fmt: skip
INSPECT_SPAN = {"id", "text", "bbox", "origin", "dir", "font", "invisible", "lineId"}
INSPECT_SPAN_FONT = {"name", "xref", "flags", "size", "color", "embedded", "ascender", "descender"}
INSPECT_WIDGET = {
    "xref", "name", "fieldType", "rect", "value", "options", "onState", "required",
    "readOnly", "multiline", "comb", "password", "maxLength", "fontSize", "textColor", "tooltip", "multiSelect", "editable", "alignment", "fontFamily",
}  # fmt: skip
INSPECT_ANNOT = {
    "xref", "type", "rect", "color", "fill", "opacity", "width", "dash", "contents",
    "author", "created", "modified", "rd", "irtXref", "state", "appearance",
}  # fmt: skip
INSPECT_ANNOT_OPTIONAL = {"quads", "points", "inkList", "lineEnds", "icon", "clouds"}
INSPECT_LINK = {"xref", "rect", "kind"}
INSPECT_DOCUMENT = {
    "pageCount", "metadata", "outline", "attachments", "layers", "pageLabels", "flags", "fieldNames",
}  # fmt: skip
INSPECT_METADATA = {"title", "author", "subject", "keywords", "creator", "producer"}
INSPECT_FLAGS = {"tagged", "xfa", "hasSignatures", "hasForms", "encrypted", "scanned"}
URECT = {"x0", "y0", "x1", "y1"}


def run_inspect(path, **extra):
    args = {"input": path, "includeDocument": True, **extra}
    proc = subprocess.run(
        [sys.executable, SCRIPT, json.dumps(args)], capture_output=True, text=True
    )
    assert proc.returncode == 0, proc.stdout
    return json.loads(proc.stdout)


def test_page_span_widget_annot_link_keys(tmp_path):
    form = run_inspect(make_form_pdf(tmp_path))["pages"][0]
    assert INSPECT_PAGE <= set(form)
    assert set(form["rect"]) == URECT
    assert set(form["mediabox"]) == URECT
    assert set(form["cropbox"]) == URECT
    assert len(form["transform"]) == 6
    for widget in form["widgets"]:
        assert INSPECT_WIDGET <= set(widget)
        assert set(widget["rect"]) == URECT

    text = run_inspect(make_pdf(tmp_path))["pages"][0]
    for span in text["spans"]:
        assert INSPECT_SPAN <= set(span)
        assert INSPECT_SPAN_FONT <= set(span["font"])
        assert set(span["bbox"]) == URECT
        assert len(span["dir"]) == 2

    annots = run_inspect(make_annot_pdf(tmp_path))["pages"][0]
    for annot in annots["annots"]:
        assert INSPECT_ANNOT <= set(annot)
        assert set(annot) <= INSPECT_ANNOT | INSPECT_ANNOT_OPTIONAL
    for link in annots["links"]:
        assert INSPECT_LINK <= set(link)


def test_document_keys(tmp_path):
    document = run_inspect(make_pdf(tmp_path))["document"]
    assert INSPECT_DOCUMENT <= set(document)
    assert INSPECT_METADATA <= set(document["metadata"])
    assert INSPECT_FLAGS <= set(document["flags"])
