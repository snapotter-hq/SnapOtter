"""A refused resource is reported once on stderr as {"warning": ...} (#1203).

WeasyPrint attaches a NullHandler to its own logger, so its "Failed to load
image ..." ERROR never reaches the API log. The fetcher _make_url_fetcher
returns is the only code that sees every refusal, so main() collects them and
prints at most one warning line after write_pdf returns. That line is what the
bridge forwards as "[python] ..." (packages/ai/src/bridge.ts).

The cases stub weasyprint the way it behaves: write_pdf routes each ref through
the fetcher and swallows the ValueError. That keeps the suite runnable on a
bare python3 with no weasyprint installed, and the collector/fetcher cases
cover the logic even when the real library is absent.

Stdlib unittest: CI runners have no pytest.
"""

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import types
import unittest

PYTHON_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODULE_PATH = os.path.join(PYTHON_DIR, "doc_html_pdf.py")

WARNING_PREFIX = '{"warning":'
REMOTE_URL = "https://example.com/tracker.png"


def _load_module():
    spec = importlib.util.spec_from_file_location("doc_html_pdf_refusal_notice", MODULE_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _install_stubs(state):
    """Fake weasyprint whose write_pdf walks state["refs"] through the fetcher."""

    class FakeHTML:
        def __init__(self, string=None, url_fetcher=None, base_url=None):
            self.url_fetcher = url_fetcher

        def write_pdf(self, out):
            for url in state["refs"]:
                try:
                    self.url_fetcher(url)
                except ValueError:
                    pass
            with open(out, "wb") as fh:
                fh.write(b"%PDF-1.7 stub")

    weasyprint = types.ModuleType("weasyprint")
    weasyprint.HTML = FakeHTML
    urls = types.ModuleType("weasyprint.urls")

    class FakeURLFetcher:
        def __init__(self, **kwargs):
            pass

        def fetch(self, url, headers=None):
            return {"string": b"DELEGATED", "url": url}

        def __call__(self, url):
            return self.fetch(url)

    urls.URLFetcher = FakeURLFetcher
    weasyprint.urls = urls
    sys.modules["weasyprint"] = weasyprint
    sys.modules["weasyprint.urls"] = urls
    return urls


class RefusedResourceNoticeTest(unittest.TestCase):
    def setUp(self):
        self.mod = _load_module()
        self.state = {"refs": []}
        self.addCleanup(sys.modules.pop, "weasyprint", None)
        self.addCleanup(sys.modules.pop, "weasyprint.urls", None)
        _install_stubs(self.state)

    def run_main(self, refs):
        """Run main() over a document and return (stdout, stderr)."""
        self.state["refs"] = list(refs)
        scratch = tempfile.mkdtemp()
        src = os.path.join(scratch, "doc.html")
        out = os.path.join(scratch, "out.pdf")
        with open(src, "w", encoding="utf-8") as fh:
            fh.write("<html><body>doc</body></html>")
        argv = sys.argv
        sys.argv = ["doc_html_pdf.py", json.dumps({"path": src, "out": out, "mode": "html"})]
        stdout, stderr = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                self.mod.main()
        finally:
            sys.argv = argv
        return stdout.getvalue(), stderr.getvalue()

    @staticmethod
    def warnings(stderr):
        return [
            json.loads(line)
            for line in stderr.splitlines()
            if line.startswith(WARNING_PREFIX)
        ]

    def test_one_remote_image_yields_one_warning_naming_it(self):
        stdout, stderr = self.run_main([REMOTE_URL])
        self.assertEqual(len(self.warnings(stderr)), 1)
        message = self.warnings(stderr)[0]["warning"]
        self.assertIn(REMOTE_URL, message)
        self.assertIn("not fetched", message)
        self.assertNotIn("image skipped", message)
        # One line, not one per mention and not a traceback around it.
        self.assertEqual(len(stderr.strip().splitlines()), 1)
        self.assertEqual(stdout.strip(), '{"ok": true}')

    def test_repeating_one_url_names_it_once(self):
        stdout, stderr = self.run_main([REMOTE_URL] * 3)
        self.assertEqual(len(self.warnings(stderr)), 1)
        message = self.warnings(stderr)[0]["warning"]
        self.assertEqual(message.count(REMOTE_URL), 1)
        self.assertEqual(len(stderr.strip().splitlines()), 1)
        self.assertEqual(stdout.strip(), '{"ok": true}')

    def test_many_distinct_urls_yield_one_notice_with_the_total(self):
        refs = [f"https://cdn.example.com/{i}.png" for i in range(500)]
        stdout, stderr = self.run_main(refs)
        self.assertEqual(len(self.warnings(stderr)), 1)
        message = self.warnings(stderr)[0]["warning"]
        self.assertIn("500", message)
        named = [url for url in refs if url in message]
        self.assertEqual(named, refs[:5], "at most five URLs are named, in order")
        self.assertNotIn(refs[5], message)
        self.assertEqual(len(stderr.strip().splitlines()), 1)
        self.assertEqual(stdout.strip(), '{"ok": true}')

    def test_file_and_ftp_refusals_are_named_as_not_fetched(self):
        refs = ["file:///etc/passwd", "ftp://example.com/x.png"]
        _, stderr = self.run_main(refs)
        self.assertEqual(len(self.warnings(stderr)), 1)
        message = self.warnings(stderr)[0]["warning"]
        self.assertIn("file:///etc/passwd", message)
        self.assertIn("ftp://example.com/x.png", message)
        self.assertIn("not fetched", message)

    def test_a_hostile_long_url_is_cut_to_keep_one_line_bounded(self):
        long_url = "https://example.com/" + "a" * 5000 + ".png"
        _, stderr = self.run_main([long_url])
        self.assertEqual(len(self.warnings(stderr)), 1)
        message = self.warnings(stderr)[0]["warning"]
        self.assertLess(len(message), 600)
        self.assertIn(long_url[:120], message)

    def test_no_remote_refs_yields_no_warning(self):
        stdout, stderr = self.run_main([])
        self.assertEqual(stderr, "")
        lines = [line for line in stdout.splitlines() if line.strip()]
        self.assertEqual(lines, ['{"ok": true}'])

    def test_stdout_stays_exactly_one_json_line(self):
        stdout, _ = self.run_main([f"https://example.com/{i}.png" for i in range(50)])
        lines = [line for line in stdout.splitlines() if line.strip()]
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0]), {"ok": True})

    def test_fetcher_records_a_refusal_and_leaves_data_uris_alone(self):
        urls = _install_stubs(self.state)
        collected = []
        fetcher = self.mod._make_url_fetcher(urls.URLFetcher, collected)
        with self.assertRaises(ValueError):
            fetcher("https://example.com/a.png")
        self.assertEqual(collected, ["https://example.com/a.png"])
        self.assertEqual(fetcher("data:image/png;base64,AA==")["string"], b"DELEGATED")
        self.assertEqual(collected, ["https://example.com/a.png"])

    def test_fetcher_without_a_collector_still_refuses(self):
        urls = _install_stubs(self.state)
        fetcher = self.mod._make_url_fetcher(urls.URLFetcher)
        with self.assertRaises(ValueError):
            fetcher("https://example.com/a.png")


if __name__ == "__main__":
    unittest.main()
