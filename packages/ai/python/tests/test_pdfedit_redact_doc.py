import os
import sys

import pytest

fitz = pytest.importorskip("fitz")

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))

from pdfedit_redact_doc import redact_terms  # noqa: E402


def spec(query, **extra):
    return {"query": query, "caseSensitive": False, "wholeWord": False, "pageIds": "all", **extra}


def all_pages(doc):
    return lambda _spec: range(doc.page_count)


def codes(warnings):
    return {w["code"]: w["message"] for w in warnings}


def test_whole_word_cuts_only_whole_words():
    doc = fitz.open()
    page = doc.new_page()
    note = page.add_text_annot((50, 50), "art cart art.")
    xref = note.xref
    redact_terms(doc, [spec("art", wholeWord=True)], all_pages(doc))
    assert doc.xref_get_key(xref, "Contents")[1] == " cart ."


def test_page_scoped_specs_leave_other_pages_alone():
    doc = fitz.open()
    a = doc.new_page().add_text_annot((50, 50), "CLASSIFIED one").xref
    b = doc.new_page().add_text_annot((50, 50), "CLASSIFIED two").xref
    redact_terms(doc, [spec("classified")], lambda _s: [1])
    assert doc.xref_get_key(a, "Contents")[1] == "CLASSIFIED one"
    assert doc.xref_get_key(b, "Contents")[1] == " two"


def test_file_attachment_annotation_with_the_term_is_deleted():
    doc = fitz.open()
    page = doc.new_page()
    page.add_file_annot((50, 50), "the CLASSIFIED inside".encode("utf-16-le"), "plain.txt")
    page.add_file_annot((90, 50), b"harmless", "keep.txt")
    warnings = redact_terms(doc, [spec("classified")], all_pages(doc))
    assert [a.file_info["filename"] for a in doc[0].annots()] == ["keep.txt"]
    assert "1 annotations" in codes(warnings)["REDACT_REMOVED_ANNOT"]


def test_replies_go_with_a_deleted_annotation():
    doc = fitz.open()
    page = doc.new_page()
    free = page.add_freetext_annot(fitz.Rect(50, 50, 250, 90), "CLASSIFIED plan", fontsize=10)
    reply = page.add_text_annot((60, 60), "agreed")
    reply.set_irt_xref(free.xref)
    redact_terms(doc, [spec("classified")], all_pages(doc))
    assert list(doc[0].annots()) == []


def test_choice_options_with_the_term_are_dropped():
    doc = fitz.open()
    page = doc.new_page()
    widget = fitz.Widget()
    widget.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
    widget.field_name = "pick"
    widget.rect = fitz.Rect(50, 50, 200, 70)
    widget.choice_values = ["alpha", "CLASSIFIED beta", "gamma"]
    widget.field_value = "alpha"
    page.add_widget(widget)
    redact_terms(doc, [spec("classified")], all_pages(doc))
    field = doc[0].first_widget
    assert field.choice_values == ["alpha", "gamma"]
    assert field.field_value == "alpha"


def test_xmp_with_the_term_in_markup_is_dropped():
    doc = fitz.open()
    doc.new_page()
    doc.set_xml_metadata("<x:xmpmeta xmlns:x='adobe:ns:meta/'><classified:a>v</classified:a></x:xmpmeta>")
    warnings = redact_terms(doc, [spec("classified")], all_pages(doc))
    assert doc.get_xml_metadata() == ""
    assert "1 metadata" in codes(warnings)["REDACT_SCRUBBED_DOCUMENT"]


def test_nothing_to_redact_gives_no_warnings():
    doc = fitz.open()
    page = doc.new_page()
    page.add_text_annot((50, 50), "harmless")
    assert redact_terms(doc, [spec("classified")], all_pages(doc)) == []
    assert redact_terms(doc, [], all_pages(doc)) == []


def test_annotations_deleted_on_pages_are_counted():
    doc = fitz.open()
    doc.new_page()
    warnings = redact_terms(doc, [], all_pages(doc), removed_on_pages=3)
    assert "3 annotations" in codes(warnings)["REDACT_REMOVED_ANNOT"]
