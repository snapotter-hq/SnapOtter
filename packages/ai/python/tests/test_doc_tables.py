"""doc_tables turns find_tables output into spreadsheet rows.

The PyMuPDF-backed main() is covered by the fleet integration suite, which is
the only place fitz exists. Everything that decides what a sheet holds is pure,
so it is exercised here with page and table stand-ins.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import doc_tables  # noqa: E402


class _Table:
    def __init__(self, rows):
        self._rows = rows

    def extract(self):
        return self._rows


class _Found:
    def __init__(self, tables):
        self.tables = tables


class _Page:
    def __init__(self, text="", tables=(), number=0):
        self._text = text
        self._found = _Found(tables)
        self.number = number

    def get_text(self, *args):
        return self._text

    def find_tables(self):
        return self._found


class _Doc:
    def __init__(self, pages):
        self._pages = pages

    def __getitem__(self, index):
        return self._pages[index]


def _collect(pages, mode="tables", wanted=None):
    doc = _Doc(pages)
    return doc_tables.collect(
        doc,
        wanted or list(range(1, len(pages) + 1)),
        mode,
        lambda _message: None,
    )


def test_rows_pad_ragged_rows_and_keep_leading_zeros(monkeypatch):
    table = _Table([["Account", "Amount"], ["001234", "9.99", None]])
    assert doc_tables._rows(table) == [
        ["Account", "Amount", ""],
        ["001234", "9.99", ""],
    ]


def test_rows_drop_tables_whose_cells_are_all_blank():
    assert doc_tables._rows(_Table([["", None], [None, "  "]])) == []


def test_rows_skip_blank_rows_but_keep_their_column_count():
    assert doc_tables._rows(_Table([["a", "b"], ["", ""], ["c", "d"]])) == [["a", "b"], ["c", "d"]]


def test_tables_mode_reports_each_table_with_its_page():
    pages = [
        _Page("Invoice", [_Table([["Name", "Qty"], ["Widget", "2"]])], number=0),
        _Page("Terms", tables=(), number=1),
    ]
    sheets, stats = _collect(pages)
    assert sheets == [{"page": 1, "rows": [["Name", "Qty"], ["Widget", "2"]]}]
    assert stats == {
        "pages": 2,
        "sheets": 1,
        "tables": 1,
        "textPages": 2,
        "scannedPages": 0,
        "chars": len("Invoice") + len("Terms"),
    }


def test_text_mode_writes_one_sheet_per_page_of_lines():
    pages = [_Page("first line\nsecond line\n", number=0), _Page("", number=1)]
    sheets, stats = _collect(pages, mode="text")
    assert sheets == [{"page": 1, "rows": [["first line"], ["second line"]]}]
    assert stats["sheets"] == 1
    assert stats["textPages"] == 1
    assert stats["scannedPages"] == 1


def test_a_page_with_no_text_and_no_table_counts_as_scanned():
    sheets, stats = _collect([_Page("", number=0)])
    assert sheets == []
    assert stats["textPages"] == 0
    assert stats["scannedPages"] == 1


def test_a_finder_failure_costs_the_page_not_the_run():
    class _BrokenPage(_Page):
        def find_tables(self):
            raise RuntimeError("finder blew up")

    warnings = []
    sheets, stats = doc_tables.collect(
        _Doc([_BrokenPage("text", number=0)]), [1], "tables", warnings.append
    )
    assert sheets == []
    assert stats["textPages"] == 1
    assert stats["scannedPages"] == 0
    assert warnings and "finder blew up" in warnings[0]


def test_an_unreadable_table_is_skipped_and_the_rest_still_land():
    class _BrokenTable:
        def extract(self):
            raise ValueError("bad cells")

    pages = [_Page("text", [_BrokenTable(), _Table([["ok"]])], number=0)]
    warnings = []
    sheets, _stats = doc_tables.collect(_Doc(pages), [1], "tables", warnings.append)
    assert sheets == [{"page": 1, "rows": [["ok"]]}]
    assert warnings and "bad cells" in warnings[0]


def test_only_the_selected_pages_are_read():
    pages = [_Page("one", number=0), _Page("two", number=1), _Page("three", number=2)]
    sheets, stats = _collect(pages, mode="text", wanted=[3])
    assert sheets == [{"page": 3, "rows": [["three"]]}]
    assert stats["pages"] == 1
