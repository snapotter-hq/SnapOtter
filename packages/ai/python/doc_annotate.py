"""Add text boxes, rectangles and lines to PDF pages. Args: {"input": in,
"output": out, "items": [item, ...]} where every item carries "page" (0-based)
and the placement fractions "x", "y", "w", "h" (top-left origin, the page as
displayed) plus:
  text: "text", "fontSize" (pt), "font" helv|tiro|cour, "bold", "color" "#rrggbb"
  rect: "color" (outline), "fill" ("#rrggbb" or null), "strokeWidth" (pt)
  line: "color", "strokeWidth", "flip" (false: top-left to bottom-right,
        true: bottom-left to top-right)
Fonts are PyMuPDF's built-in Base-14 set, so nothing depends on fonts in the
image; they cover Latin text only. Page rotation and CropBox offsets are mapped
by doc_place. The drawing goes into page content, so the output is flattened.
Prints {"ok": true, "placed": N}."""
import json
import sys

KINDS = ("text", "rect", "line")
# Base-14 font name by (family, bold).
FONTS = {
    ("helv", False): "helv",
    ("helv", True): "hebo",
    ("tiro", False): "tiro",
    ("tiro", True): "tibo",
    ("cour", False): "cour",
    ("cour", True): "cobo",
}
MIN_FONT_SIZE = 4.0


class InputError(ValueError):
    """A caller-fixable value problem, reported with a machine-readable code."""

    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


def parse_color(value, default=(0, 0, 0)):
    """'#rrggbb' to a 0..1 RGB tuple; None when value is None."""
    if value is None:
        return None
    if not isinstance(value, str) or len(value) != 7 or value[0] != "#":
        return default
    try:
        return tuple(int(value[i : i + 2], 16) / 255 for i in (1, 3, 5))
    except ValueError:
        return default


def draw_item(fitz, page, rotation, item):
    from doc_place import placement_point, placement_rect

    kind = item.get("kind")
    fx, fy, fw, fh = (float(item[k]) for k in ("x", "y", "w", "h"))
    color = parse_color(item.get("color"))
    width = float(item.get("strokeWidth") or 1)
    if kind == "text":
        text = str(item.get("text") or "")
        rect = placement_rect(fitz, page, rotation, fx, fy, fw, fh)
        family = item.get("font") if item.get("font") in ("helv", "tiro", "cour") else "helv"
        fontname = FONTS[(family, bool(item.get("bold")))]
        font = fitz.Font(fontname)
        missing = sorted({c for c in text if c != "\n" and not font.has_glyph(ord(c))})
        if missing:
            raise ValueError("text has characters the font cannot draw: " + "".join(missing))
        size = float(item.get("fontSize") or 12)
        # insert_textbox returns a negative number when the text does not fit;
        # shrink until it does so a long note never silently vanishes.
        while True:
            # A shape only writes to the page on commit, so a try that does not
            # fit is simply dropped.
            shape = page.new_shape()
            spare = shape.insert_textbox(
                rect, text, fontname=fontname, fontsize=size, color=color, rotate=rotation
            )
            if spare >= 0:
                shape.commit()
                return
            size -= 0.5
            if size < MIN_FONT_SIZE:
                raise InputError("text does not fit in its box; make the box larger", "INVALID_SETTINGS")
    if kind == "rect":
        rect = placement_rect(fitz, page, rotation, fx, fy, fw, fh)
        fill = parse_color(item.get("fill"))
        page.draw_rect(rect, color=color, fill=fill, width=width)
        return
    if kind == "line":
        flip = bool(item.get("flip"))
        p1 = placement_point(fitz, page, rotation, fx, fy + (fh if flip else 0))
        p2 = placement_point(fitz, page, rotation, fx + fw, fy + (0 if flip else fh))
        page.draw_line(p1, p2, color=color, width=width)
        return
    raise ValueError(f"unknown item kind {kind!r}")


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out, items = args.get("input"), args.get("output"), args.get("items") or []
    if not path or not out or not isinstance(items, list) or not items:
        print(json.dumps({"error": "missing input/output/items"}))
        sys.exit(1)
    try:
        # PyMuPDF's message system writes to sys.stdout by default, and MuPDF
        # damage diagnostics ("error: cannot find object in xref (14 0 R)")
        # are routed through it. This stdout is a one-JSON-line protocol; keep
        # library messages on stderr (#843/#898, Sentry NODE-5M/NODE-60).
        # Redirect before importing fitz so the alias deprecation notice lands
        # on stderr too.
        import pymupdf

        pymupdf.set_messages(stream=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        # Degraded mode: MuPDF noise will share the JSON channel. Leave a
        # breadcrumb on stderr so the failed redirect is visible in bridge logs.
        print(f"[doc_annotate] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
    except ImportError:
        print(json.dumps({"error": "PyMuPDF not installed"}))
        sys.exit(1)
    try:
        from doc_place import upright

        doc = fitz.open(path)
        try:
            for item in items:
                page_no = item.get("page")
                if not isinstance(page_no, int) or page_no < 0 or page_no >= doc.page_count:
                    print(
                        json.dumps(
                            {
                                "error": f"page index {page_no} out of range (0..{doc.page_count - 1})",
                                "code": "PAGE_OUT_OF_RANGE",
                            }
                        )
                    )
                    # A coded answer, not a crash: exit 0 so the caller reads
                    # the code instead of the bridge losing it to a generic
                    # nonzero-exit failure.
                    sys.exit(0)
                if item.get("kind") not in KINDS:
                    print(json.dumps({"error": f"unknown item kind {item.get('kind')!r}"}))
                    sys.exit(1)
                page = doc[page_no]
                with upright(page) as rotation:
                    draw_item(fitz, page, rotation, item)
            doc.save(out, garbage=4, deflate=True)
        finally:
            doc.close()
        print(json.dumps({"ok": True, "placed": len(items)}))
    except SystemExit:
        raise
    except InputError as exc:
        print(json.dumps({"error": str(exc), "code": exc.code}))
        sys.exit(0)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
