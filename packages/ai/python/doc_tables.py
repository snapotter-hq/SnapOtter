"""Extract a PDF's tables, or its page text line by line, as rows for a spreadsheet.

Args: {"path": in.pdf, "out": out.json, "mode": "tables"|"text", "pages": [1, 2, 3]}

The JSON written to `out` is {"sheets": [{"page": N, "rows": [["cell", ...], ...]}]},
one entry per detected table in "tables" mode and per page with any text in
"text" mode. Sheet names are made by the caller, which also writes the workbook;
this script only has PyMuPDF, not a spreadsheet library.

Prints {"pages": N, "sheets": N, "tables": N, "textPages": N, "scannedPages": N,
"chars": N}.

Table detection is PyMuPDF's find_tables(), the same finder doc_markdown uses.
It keys off ruling lines, so a table drawn with whitespace alone can come back
merged, split, or missing; that is inherent to the input rather than a bug this
script can fix. A page with no text layer (a scan) yields no cells at all, and
the caller counts it as scanned instead of writing an empty sheet (#1067).
"""
import json
import sys


def _rows(table):
    """Cell text as rows of strings, ragged rows padded to the widest one.

    Table.extract() returns None for a cell it could not read. ExcelJS turns a
    null cell into a blank one either way, but a short row would shift the rest
    of the columns left, so pad first.
    """
    raw = [["" if cell is None else str(cell) for cell in row] for row in table.extract()]
    rows = [row for row in raw if any(cell.strip() for cell in row)]
    if not rows:
        return []
    width = max(len(row) for row in rows)
    return [row + [""] * (width - len(row)) for row in rows]


def _page_tables(page, warn):
    """Rows for each table on the page; a finder or extraction failure is not fatal.

    One page whose table the finder chokes on, or one table whose cells it
    cannot return, costs that table rather than the whole document. The
    warning goes to stderr so the JSON channel stays clean.
    """
    try:
        found = page.find_tables()
    except Exception as exc:  # noqa: BLE001
        warn(f"[doc_tables] table detection skipped on page {page.number + 1}: {exc!r}")
        return []
    sheets = []
    for table in getattr(found, "tables", ()):
        try:
            rows = _rows(table)
        except Exception as exc:  # noqa: BLE001
            warn(f"[doc_tables] table skipped on page {page.number + 1}: {exc!r}")
            continue
        if rows:
            sheets.append(rows)
    return sheets


def _page_lines(page):
    """The page's text as one-cell rows, blank trailing lines dropped."""
    lines = [line.rstrip() for line in page.get_text("text").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return [[line] for line in lines]


def collect(doc, pages, mode, warn):
    """(sheets, stats) for the selected 1-based page numbers."""
    sheets = []
    text_pages = scanned_pages = tables = chars = 0
    for number in pages:
        page = doc[number - 1]
        text = page.get_text("text")
        has_text = bool(text.strip())
        if has_text:
            text_pages += 1
            chars += len(text)
        if mode == "tables":
            found = _page_tables(page, warn)
            tables += len(found)
            sheets.extend({"page": number, "rows": rows} for rows in found)
            produced = bool(found)
        else:
            produced = has_text
            if produced:
                sheets.append({"page": number, "rows": _page_lines(page)})
        # A page with no text and nothing found is a scan: the caller says so
        # rather than write an empty sheet for it.
        if not has_text and not produced:
            scanned_pages += 1
    return sheets, {
        "pages": len(pages),
        "sheets": len(sheets),
        "tables": tables,
        "textPages": text_pages,
        "scannedPages": scanned_pages,
        "chars": chars,
    }


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out = args.get("path"), args.get("out")
    mode = args.get("mode", "tables")
    pages = args.get("pages") or []
    if not path or not out:
        print(json.dumps({"error": "missing path/out"}))
        sys.exit(1)
    if mode not in ("tables", "text"):
        print(json.dumps({"error": f"unknown mode {mode}"}))
        sys.exit(1)
    if not pages or not all(isinstance(page, int) and page > 0 for page in pages):
        print(json.dumps({"error": "pages must be a non-empty list of 1-based page numbers"}))
        sys.exit(1)
    try:
        # Keep MuPDF diagnostics off the one-JSON-line stdout (#843/#898).
        import pymupdf

        pymupdf.set_messages(stream=sys.stderr)
        # find_tables() print()s a one-time "consider pymupdf_layout" nag
        # straight to stdout, outside the message system.
        if hasattr(pymupdf, "no_recommend_layout"):
            pymupdf.no_recommend_layout()
    except Exception as exc:  # noqa: BLE001
        print(f"[doc_tables] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
    except ImportError:
        print(json.dumps({"error": "PyMuPDF not installed"}))
        sys.exit(1)
    try:
        doc = fitz.open(path)
        try:
            if max(pages) > doc.page_count:
                print(
                    json.dumps(
                        {"error": f"page {max(pages)} is past the last page ({doc.page_count})"}
                    )
                )
                sys.exit(1)
            sheets, stats = collect(
                doc,
                pages,
                mode,
                lambda message: print(message, file=sys.stderr),
            )
        finally:
            doc.close()
        with open(out, "w", encoding="utf-8") as fh:
            json.dump({"sheets": sheets}, fh, ensure_ascii=False)
        print(json.dumps(stats))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
