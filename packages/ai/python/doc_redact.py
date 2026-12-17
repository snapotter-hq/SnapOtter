"""True redaction: remove every occurrence of the given terms and everything
inside the given areas, then VERIFY none of it remains extractable. Args:
{"path": in, "out": out, "terms": [".."], "caseSensitive": false,
"areas": [{"page": 0-based, "x": 0..1, "y": 0..1, "w": 0..1, "h": 0..1}],
"fill": "black"|"white"}. At least one of terms/areas is required. Areas are
fractions of the page as displayed (top-left origin, /Rotate and CropBox
applied); doc_place maps them to PyMuPDF space. Prints {"found": N, "areas": M,
"verified": true}; `found` counts term hits.

Case sensitivity: fitz.Page.search_for is ALWAYS case-insensitive, so when
caseSensitive=true we post-filter the hits to only those whose on-page glyphs
match the term's exact case (checked with get_textbox). caseSensitive=false
redacts every case variant. The verification pass applies the same casing
rule, so it proves the intended occurrences are gone."""
import json
import sys

FILLS = {"black": (0, 0, 0), "white": (1, 1, 1)}


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out, terms = args.get("path"), args.get("out"), args.get("terms") or []
    areas = args.get("areas") or []
    fill = FILLS.get(args.get("fill") or "black")
    case_sensitive = bool(args.get("caseSensitive", False))
    if (
        not path
        or not out
        or not isinstance(terms, list)
        or not isinstance(areas, list)
        or not (terms or areas)
        or fill is None
    ):
        print(json.dumps({"error": "missing path/out/terms or areas"}))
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
        print(f"[doc_redact] pymupdf message redirect unavailable: {exc}", file=sys.stderr)
    try:
        import fitz
        from doc_place import placement_rect, upright
    except ImportError:
        print(json.dumps({"error": "PyMuPDF not installed"}))
        sys.exit(1)
    try:
        doc = fitz.open(path)
        try:
            for area in areas:
                page_no = area.get("page")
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
            flags = fitz.TEXT_DEHYPHENATE
            found = 0
            # (page, rect) of each area in unrotated page space, for the verify pass.
            area_rects = []
            for page_no, page in enumerate(doc):
                # search_for and add_redact_annot both work in unrotated page
                # space, so the whole page is handled with /Rotate held at 0.
                with upright(page) as rotation:
                    for term in terms:
                        if case_sensitive:
                            # search_for is always case-insensitive; keep only the
                            # exact-case hits by checking the glyphs under each quad.
                            quads = [
                                q
                                for q in page.search_for(term, quads=True, flags=flags)
                                if term in page.get_textbox(q.rect)
                            ]
                        else:
                            quads = page.search_for(term, quads=True)
                        for quad in quads:
                            page.add_redact_annot(quad, fill=fill)
                            found += 1
                    for area in areas:
                        if area["page"] != page_no:
                            continue
                        rect = placement_rect(
                            fitz,
                            page,
                            rotation,
                            float(area["x"]),
                            float(area["y"]),
                            float(area["w"]),
                            float(area["h"]),
                        )
                        page.add_redact_annot(rect, fill=fill)
                        area_rects.append((page_no, rect))
                    page.apply_redactions()
            doc.save(out, garbage=4, deflate=True)
        finally:
            doc.close()
        # Verification pass: reopen and prove no term is extractable anymore, and
        # that no text is left inside a redacted area. Word boxes come back in the
        # same unrotated space the areas were built in.
        check = fitz.open(out)
        try:
            leaked = []
            for page in check:
                text = page.get_text()
                haystack = text if case_sensitive else text.lower()
                for term in terms:
                    needle = term if case_sensitive else term.lower()
                    if needle and needle in haystack:
                        leaked.append(term)
            for page_no, rect in area_rects:
                for word in check[page_no].get_text("words"):
                    cx, cy = (word[0] + word[2]) / 2, (word[1] + word[3]) / 2
                    if rect.x0 <= cx <= rect.x1 and rect.y0 <= cy <= rect.y1:
                        leaked.append(f"area text on page {page_no + 1}")
        finally:
            check.close()
        if leaked:
            print(json.dumps({"error": f"verification failed: still extractable: {sorted(set(leaked))}"}))
            sys.exit(1)
        print(json.dumps({"found": found, "areas": len(areas), "verified": True}))
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
