"""HTML or Markdown to PDF via WeasyPrint (no-phone-home posture).
Every resource WeasyPrint would dereference (images, stylesheets, fonts, SVG
<image>, <object> data) is routed through the fetcher _make_url_fetcher builds,
which serves data: URIs and refuses every other scheme. A refusal is not fatal:
WeasyPrint logs it and lays the page out without that resource, so a document
that links to or embeds remote content still converts, with zero outbound
requests (#1157).
Args: {"path": in, "out": o, "mode": "html"|"markdown"}. Prints {"ok": true}
and, when a resource was refused, one {"warning": ...} line on stderr."""
import json
import sys

# A document can reference hundreds of distinct remote resources, and the bridge
# logs every stderr line it forwards, so name a handful and give the total.
MAX_NAMED_REFUSALS = 5


def _make_url_fetcher(fetcher_cls, refused=None):
    """Build the url_fetcher: serve data: URIs, refuse every other scheme.

    This is the single network chokepoint for the three tools that reach
    WeasyPrint. The 5-character scheme prefix is matched case-insensitively
    per RFC 3986 without lowercasing the rest of the URI (#1205); every other
    scheme fails closed. WeasyPrint's own allowed_protocols list enforces the
    same rule a second time, and redirects are off so a served URL can't turn
    into a fetched one.

    WeasyPrint 70 takes a URLFetcher instance rather than a plain function: it
    reads attributes off the fetcher and asserts the response type. main()
    passes the class in rather than this importing weasyprint itself, because
    WeasyPrint turns any exception a fetcher raises into an omitted resource.
    An ImportError in here would drop every data: image from the PDF and still
    report success; raised from main() it stops the job.

    Every refused URL is appended to `refused` when main() passes a list, so
    the refusal survives WeasyPrint swallowing the ValueError (#1203). The
    URL is cut to the same length as the error message: a document can carry a
    reference far longer than a log line should, and the notice names five.
    """

    class DataOnlyFetcher(fetcher_cls):
        def fetch(self, url, headers=None):
            if url[:5].lower() == "data:":
                return super().fetch(url, headers)
            if refused is not None:
                refused.append(url[:120])
            raise ValueError(f"remote resources are disabled: {url[:120]}")

    return DataOnlyFetcher(allowed_protocols=("data",), allow_redirects=False)


def _refusal_notice(refused):
    """One-line summary of the refused URLs, or None when nothing was refused.

    Deduped: the same resource can be referenced many times and must be named
    once. Wording is "not fetched" because the fetcher blocks file:// and
    ftp:// as well as http(s), so the resource is not always an image and not
    always remote.
    """
    distinct = list(dict.fromkeys(refused))
    if not distinct:
        return None
    named = ", ".join(distinct[:MAX_NAMED_REFUSALS])
    if len(distinct) > MAX_NAMED_REFUSALS:
        named += ", ..."
    noun = "resource" if len(distinct) == 1 else "resources"
    return f"{len(distinct)} {noun} not fetched (remote access is disabled): {named}"


def main():
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
    path, out, mode = args.get("path"), args.get("out"), args.get("mode", "html")
    if not path or not out or mode not in ("html", "markdown"):
        print(json.dumps({"error": "missing path/out or bad mode"}))
        sys.exit(1)
    try:
        from weasyprint import HTML
        from weasyprint.urls import URLFetcher
    except ImportError as exc:
        print(json.dumps({"error": f"weasyprint not usable: {exc}"}))
        sys.exit(1)

    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            source = fh.read()
        if mode == "markdown":
            try:
                import markdown as md
            except ImportError:
                print(json.dumps({"error": "markdown not installed"}))
                sys.exit(1)
            body = md.markdown(source, extensions=["tables", "fenced_code"])
            source = (
                "<!doctype html><html><head><meta charset=\"utf-8\">"
                "<style>body{font-family:sans-serif;max-width:46em;margin:2em auto;}"
                "code,pre{background:#f4f4f4;}table,td,th{border:1px solid #999;border-collapse:collapse;padding:4px;}</style>"
                f"</head><body>{body}</body></html>"
            )
        refused = []
        fetcher = _make_url_fetcher(URLFetcher, refused)
        HTML(string=source, url_fetcher=fetcher, base_url=None).write_pdf(out)
        print(json.dumps({"ok": True}))
        notice = _refusal_notice(refused)
        if notice:
            print(json.dumps({"warning": notice}), file=sys.stderr)
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        # str() is empty for an exception built with no args (MemoryError being
        # the one that matters here). Fall back to the exception class name so
        # the failure reason is never blank (#1157, #1204).
        print(json.dumps({"error": str(exc).strip() or type(exc).__name__}))
        sys.exit(1)


if __name__ == "__main__":
    main()
