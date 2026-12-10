"""Fill AcroForm form fields via PyMuPDF, optionally baking them flat.

Args: {"path": in, "out": out, "fields": {name: value}, "flatten": bool}
Prints a single JSON object. A form the tool cannot fill carries a `kind`
("xfa", "no_form" or "scan") next to the error, so the caller can say which
case it is instead of reporting a generic failure.
"""
import json
import sys

TEXT = 7
CHECKBOX = 2
RADIO = 5
COMBOBOX = 3
LISTBOX = 4
SIGNATURE = 6

FLAG_READ_ONLY = 1

FILLABLE = {TEXT, CHECKBOX, RADIO, COMBOBOX, LISTBOX}


def _fail(error, kind=None):
    payload = {"kind": kind, "error": error} if kind else {"error": error}
    print(json.dumps(payload))
    # A classified fault is an answer, not a crash: exit 0 so the caller reads
    # `kind` and maps it to its own 400/503 code. A nonzero exit becomes a
    # generic bridge failure and loses the kind, which is how these answers
    # turned into 422s in the first place.
    sys.exit(0 if kind else 1)


def _on_states(widget):
    """The non-Off appearance states of a button widget."""
    try:
        normal = widget.button_states().get("normal") or []
    except Exception:  # noqa: BLE001 - a malformed /AP is not worth failing on
        return []
    return [state for state in normal if state != "Off"]


def _collect_widgets(doc):
    """Every page with its widgets.

    The page objects stay in the returned list on purpose: PyMuPDF widgets hold
    a weak page reference, and a widget whose page was garbage-collected fails
    every mutation with "Annot is not bound to a page".
    """
    pages = []
    xfa = doc.xref_get_key(doc.pdf_catalog(), "AcroForm/XFA")
    for page_number in range(doc.page_count):
        page = doc[page_number]
        pages.append((page_number, page, list(page.widgets())))
    return pages, xfa[0] != "null"


def _form_kind(pages, has_xfa):
    if has_xfa:
        return "xfa"
    if any(widget.field_type in FILLABLE for _n, _p, widgets in pages for widget in widgets):
        return None
    text = "".join(page.get_text() for _n, page, _widgets in pages).strip()
    # A page with no text layer and no fields is a scan: filling needs fields,
    # and telling the two apart is the difference between "add fields" and
    # "this isn't a form".
    return "scan" if len(text) < 20 else "no_form"


def _fill_widget(widget, value):
    field_type = widget.field_type
    if field_type == TEXT:
        widget.field_value = str(value)
    elif field_type == CHECKBOX:
        widget.field_value = bool(value)
    elif field_type == RADIO:
        # A radio group's widgets share one field name, and each widget only
        # owns its own on-state. Assign the state to the widget that matches
        # (PyMuPDF then clears the rest of the group in update()) and leave the
        # others alone, or every widget would try to turn itself on.
        state = str(value)
        if state not in _on_states(widget):
            return False
        widget.field_value = state
    elif field_type in (COMBOBOX, LISTBOX):
        if isinstance(value, list):
            widget.field_value = [str(item) for item in value]
        else:
            widget.field_value = str(value)
    else:
        return False
    widget.update()
    return True


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out = args.get("path"), args.get("out")
    if not path or not out:
        _fail("missing path/out")
    try:
        # PyMuPDF's message system writes to sys.stdout by default, and MuPDF
        # damage diagnostics are routed through it. This stdout is a
        # one-JSON-line protocol; keep library messages on stderr (#843/#898).
        # Redirect before importing fitz so the alias deprecation notice lands
        # on stderr too.
        import pymupdf

        pymupdf.set_messages(stream=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        # Degraded mode: MuPDF noise will share the JSON channel. Leave a
        # breadcrumb on stderr so the failed redirect is visible in bridge logs.
        print(f"[doc_form] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
    except ImportError:
        _fail("PyMuPDF not installed", "unavailable")
    try:
        doc = fitz.open(path)
    except Exception as exc:  # noqa: BLE001
        _fail(str(exc).strip() or type(exc).__name__)
    try:
        pages, has_xfa = _collect_widgets(doc)
        kind = _form_kind(pages, has_xfa)
        if kind == "xfa":
            _fail(
                "This PDF uses an XFA form, which is not an AcroForm and cannot be filled here.",
                "xfa",
            )
        if kind == "no_form":
            _fail("This PDF has no fillable form fields.", "no_form")
        if kind == "scan":
            _fail("This PDF looks like a scan, not a fillable form.", "scan")

        requested = args.get("fields") or {}
        matched = set()
        skipped_read_only = set()
        for _page_number, _page, widgets in pages:
            for widget in widgets:
                name = widget.field_name or ""
                if name not in requested:
                    continue
                if widget.field_flags & FLAG_READ_ONLY:
                    skipped_read_only.add(name)
                    continue
                if _fill_widget(widget, requested[name]):
                    matched.add(name)

        if args.get("flatten", True):
            doc.bake()
        doc.save(out)
        print(
            json.dumps(
                {
                    "ok": True,
                    "filled": len(matched),
                    "unmatched": sorted(set(requested) - matched - skipped_read_only),
                    "readOnly": sorted(skipped_read_only),
                }
            )
        )
    except Exception as exc:  # noqa: BLE001
        _fail(str(exc).strip() or type(exc).__name__)
    finally:
        doc.close()


if __name__ == "__main__":
    main()
