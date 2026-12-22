"""Shared helpers for the pdf editor scripts: errors, colors, geometry, CLI runner.

Every CLI prints exactly one JSON line on stdout. Caller-fixable problems raise
InputError and come out as {"error", "code"} with exit 0, because the docs
bridge turns any nonzero exit into a generic failure and drops the code;
anything else is a plain {"error"} with exit 1.
"""

import json
import re
import sys


class InputError(ValueError):
    """A caller-fixable problem, reported with a machine-readable code."""

    def __init__(self, message, code="INVALID_SETTINGS"):
        super().__init__(message)
        self.code = code


def load_fitz():
    """Import PyMuPDF with its messages on stderr.

    stdout is a one-JSON-line protocol and MuPDF writes damage diagnostics to
    stdout by default (#843, #898), so the redirect happens before first use.
    """
    import pymupdf

    pymupdf.set_messages(stream=sys.stderr)
    return pymupdf


def decode_name(raw):
    """A PDF name with its #XX escapes decoded (UTF-8). PyMuPDF returns button
    state names undecoded."""
    data = re.sub(
        rb"#([0-9A-Fa-f]{2})",
        lambda m: bytes([int(m.group(1), 16)]),
        raw.encode("utf-8"),
    )
    return data.decode("utf-8", errors="replace")


def choice_options(doc, xref):
    """The /Opt entries of a choice field as [{"value", "label"}]. An entry is
    either a string (export and display alike) or an [export, display] pair;
    /Opt is inheritable. Widget.choice_values flattens a pair into the text of
    a Python tuple, so the object is read directly."""
    fitz = load_fitz()
    mupdf = fitz.mupdf
    pdf = fitz._as_pdf_document(doc)
    for _ in range(32):
        obj = mupdf.pdf_load_object(pdf, xref)
        opt = mupdf.pdf_dict_gets(obj, "Opt")
        if opt.m_internal and mupdf.pdf_is_array(opt):
            return [
                _option_entry(mupdf, mupdf.pdf_array_get(opt, i))
                for i in range(mupdf.pdf_array_len(opt))
            ]
        parent = mupdf.pdf_dict_gets(obj, "Parent")
        if not parent.m_internal:
            break
        xref = mupdf.pdf_to_num(parent)
    return []


def _option_entry(mupdf, entry):
    if mupdf.pdf_is_array(entry):
        export = mupdf.pdf_to_text_string(mupdf.pdf_array_get(entry, 0))
        label = mupdf.pdf_to_text_string(mupdf.pdf_array_get(entry, 1))
        return {"value": export, "label": label}
    text = mupdf.pdf_to_text_string(entry)
    return {"value": text, "label": text}


def hex_to_rgb(value):
    """'#rrggbb' to a 0..1 RGB tuple."""
    if not isinstance(value, str) or len(value) != 7 or value[0] != "#":
        raise InputError(f"invalid color: {value!r}", "INVALID_SETTINGS")
    try:
        return tuple(int(value[i : i + 2], 16) / 255 for i in (1, 3, 5))
    except ValueError:
        raise InputError(f"invalid color: {value!r}", "INVALID_SETTINGS") from None


def rgb_to_hex(rgb):
    """A 0..1 RGB tuple (or None / empty) to lowercase '#rrggbb', or None."""
    if not rgb:
        return None
    if len(rgb) == 1:
        rgb = (rgb[0],) * 3
    elif len(rgb) == 4:
        c, m, y, k = rgb
        rgb = tuple((1 - v) * (1 - k) for v in (c, m, y))
    elif len(rgb) != 3:
        return None
    return "#" + "".join(f"{round(max(0.0, min(1.0, v)) * 255):02x}" for v in rgb)


def int_to_hex(value):
    """A packed 0xRRGGBB integer (as PyMuPDF span colors) to '#rrggbb'."""
    return f"#{int(value) & 0xFFFFFF:06x}"


def rect(d):
    """{"x0","y0","x1","y1"} to fitz.Rect."""
    fitz = load_fitz()
    return fitz.Rect(float(d["x0"]), float(d["y0"]), float(d["x1"]), float(d["y1"]))


def point(d):
    """{"x","y"} to fitz.Point."""
    fitz = load_fitz()
    return fitz.Point(float(d["x"]), float(d["y"]))


def quad(q):
    """Four {"x","y"} points (ul, ur, ll, lr order as PyMuPDF Quad) to fitz.Quad."""
    fitz = load_fitz()
    if not isinstance(q, (list, tuple)) or len(q) != 4:
        raise InputError("a quad needs four points", "INVALID_SETTINGS")
    return fitz.Quad(*(point(p) for p in q))


def rect_dict(r):
    """fitz.Rect to the URect shape of the shared contract."""
    return {"x0": float(r.x0), "y0": float(r.y0), "x1": float(r.x1), "y1": float(r.y1)}


def point_dict(p):
    return {"x": float(p.x), "y": float(p.y)}


def warning(code, object_id, message):
    """An ApplyWarning dict of the shared contract."""
    return {"code": code, "objectId": object_id, "message": message}


def require_unrotated(page, module):
    """Raise unless the page is at rotation 0. A real exception, not assert,
    so python -O cannot strip the check."""
    if page.rotation != 0:
        raise RuntimeError(f"{module} needs the page at rotation 0")


def run(main, argv=None):
    """Run `main(args) -> dict` as a CLI: JSON in argv[1], one JSON line out."""
    argv = sys.argv if argv is None else argv
    try:
        load_fitz()
        args = json.loads(argv[1]) if len(argv) > 1 else {}
        result = main(args)
        print(json.dumps({"ok": True, **(result or {})}))
    except InputError as exc:
        print(json.dumps({"error": str(exc), "code": exc.code}))
        # A coded answer, not a crash: exit 0 so the docs bridge hands the
        # caller this line instead of a generic nonzero-exit failure that
        # drops the code (same as doc_annotate).
        sys.exit(0)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)
