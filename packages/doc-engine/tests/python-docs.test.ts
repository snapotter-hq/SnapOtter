import {
  isSafeMessageError,
  isToolInputError,
  type SafeError,
  type SignPlacement,
  toolInputErrorCode,
} from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * python-docs.ts wraps runDocsScript (from @snapotter/ai) around the doc_* Python
 * scripts. We mock only runDocsScript and use the real @snapotter/shared SafeError
 * so parseDocsJson's error type is exercised faithfully.
 */
const runDocsScript = vi.fn<(script: string, args: unknown, opts?: unknown) => Promise<string>>();
// The docs helpers that need the sidecar's stderr warnings call this wrapper.
// Delegating to runDocsScript keeps every existing stdout/timeout assertion
// below meaningful, and a test that cares about warnings overrides it.
const runDocsScriptWithWarnings = vi.fn(async (script: string, args: unknown, opts?: unknown) => ({
  stdout: await runDocsScript(script, args, opts),
  warnings: [] as string[],
}));
vi.mock("@snapotter/ai", () => ({
  runDocsScript: (script: string, args: unknown, opts?: unknown) =>
    runDocsScript(script, args, opts),
  runDocsScriptWithWarnings: (script: string, args: unknown, opts?: unknown) =>
    runDocsScriptWithWarnings(script, args, opts),
}));

function firstCall() {
  return runDocsScript.mock.calls[0];
}

beforeEach(() => {
  runDocsScript.mockReset();
  runDocsScriptWithWarnings.mockClear();
});

describe("pdfPageCountPy", () => {
  it("calls doc_pagecount with the path and returns the page count", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 7}');
    const n = await import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/abs/doc.pdf"));
    expect(n).toBe(7);
    expect(firstCall()).toEqual(["doc_pagecount", { path: "/abs/doc.pdf" }, undefined]);
  });

  it("throws the reported error message", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "corrupt xref"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf")),
    ).rejects.toThrow("doc_pagecount failed: corrupt xref");
  });

  it("throws a non-empty failure reason when error is an empty string", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf")),
    ).rejects.toThrow('doc_pagecount failed: {"error": ""}');
  });

  it("throws when error is an empty string even if pages is a number", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 3, "error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf")),
    ).rejects.toThrow('doc_pagecount failed: {"pages": 3, "error": ""}');
  });

  it("throws when pages is not a number", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": "seven"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf")),
    ).rejects.toThrow("doc_pagecount failed:");
  });

  it("returns 0 pages faithfully", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 0}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf")),
    ).resolves.toBe(0);
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 4}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfPageCountPy("/x.pdf", { signal: ac.signal, timeoutMs: 15_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_pagecount",
      { path: "/x.pdf" },
      { signal: ac.signal, timeoutMs: 15_000 },
    ]);
  });

  it("omits options when opts is empty", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 4}');
    await import("../src/python-docs.js").then((m) => m.pdfPageCountPy("/x.pdf", {}));
    expect(firstCall()).toEqual(["doc_pagecount", { path: "/x.pdf" }, undefined]);
  });

  it("forwards signal without a timeoutMs key when only signal is provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"pages": 4}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfPageCountPy("/x.pdf", { signal: ac.signal }),
    );
    expect(firstCall()).toEqual(["doc_pagecount", { path: "/x.pdf" }, { signal: ac.signal }]);
  });
});

describe("parseDocsJson (via pdfFlattenPy non-JSON)", () => {
  it("resolves on a valid ok:true payload", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf")),
    ).resolves.toBeUndefined();
  });

  it("passes path + out to doc_flatten", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf"));
    expect(firstCall()).toEqual(["doc_flatten", { path: "/in.pdf", out: "/out.pdf" }, undefined]);
  });

  it("wraps non-JSON stdout in a SafeError with kind bug, script code, and raw cause", async () => {
    runDocsScript.mockResolvedValueOnce("Traceback (most recent call last): boom");
    try {
      await import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf"));
      throw new Error("should have thrown");
    } catch (e) {
      const err = e as {
        message: string;
        name: string;
        kind?: string;
        code?: string;
        cause?: Error;
      };
      expect(err.name).toBe("SafeError");
      expect(err.message).toBe("Document tool returned non-JSON output");
      expect(err.kind).toBe("bug");
      expect(err.code).toBe("doc_flatten");
      expect(err.cause?.message).toContain("doc_flatten stdout (first 200 chars):");
      expect(err.cause?.message).toContain("Traceback");
    }
  });

  it("truncates the raw stdout to 200 chars in the SafeError cause", async () => {
    const huge = `X${"y".repeat(500)}`; // not JSON
    runDocsScript.mockResolvedValueOnce(huge);
    try {
      await import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf"));
      throw new Error("should have thrown");
    } catch (e) {
      const cause = (e as { cause?: Error }).cause;
      const snippet = cause?.message.split("chars): ")[1] ?? "";
      expect(snippet.length).toBe(200);
    }
  });

  it("surfaces a script-reported error (JSON with error field) as a plain Error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "flatten blew up"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf")),
    ).rejects.toThrow("doc_flatten failed: flatten blew up");
  });

  it("rejects when error is an empty string instead of treating it as success", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfFlattenPy("/in.pdf", "/out.pdf")),
    ).rejects.toThrow('doc_flatten failed: {"error": ""}');
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfFlattenPy("/in.pdf", "/out.pdf", { signal: ac.signal, timeoutMs: 30_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_flatten",
      { path: "/in.pdf", out: "/out.pdf" },
      { signal: ac.signal, timeoutMs: 30_000 },
    ]);
  });
});

describe("pdfScrubProducerPy", () => {
  it("calls doc_scrub_meta with path + out and resolves on ok", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) => m.pdfScrubProducerPy("/in.pdf", "/out.pdf"));
    expect(firstCall()).toEqual([
      "doc_scrub_meta",
      { path: "/in.pdf", out: "/out.pdf" },
      undefined,
    ]);
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "scrub failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfScrubProducerPy("/in.pdf", "/out.pdf")),
    ).rejects.toThrow("doc_scrub_meta failed: scrub failed");
  });

  it("rejects when error is an empty string", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfScrubProducerPy("/in.pdf", "/out.pdf")),
    ).rejects.toThrow('doc_scrub_meta failed: {"error": ""}');
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfScrubProducerPy("/in.pdf", "/out.pdf", { signal: ac.signal, timeoutMs: 20_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_scrub_meta",
      { path: "/in.pdf", out: "/out.pdf" },
      { signal: ac.signal, timeoutMs: 20_000 },
    ]);
  });
});

describe("pdfRedactPy", () => {
  it("passes terms + caseSensitive and returns the found count", async () => {
    runDocsScript.mockResolvedValueOnce('{"found": 3, "verified": true}');
    const res = await import("../src/python-docs.js").then((m) =>
      m.pdfRedactPy("/in.pdf", "/out.pdf", ["ssn", "dob"], true),
    );
    expect(res).toEqual({ found: 3 });
    expect(firstCall()).toEqual([
      "doc_redact",
      { path: "/in.pdf", out: "/out.pdf", terms: ["ssn", "dob"], caseSensitive: true },
      undefined,
    ]);
  });

  it("forwards caseSensitive: false verbatim", async () => {
    runDocsScript.mockResolvedValueOnce('{"found": 0}');
    await import("../src/python-docs.js").then((m) =>
      m.pdfRedactPy("/in.pdf", "/out.pdf", ["x"], false),
    );
    expect((firstCall()[1] as { caseSensitive: boolean }).caseSensitive).toBe(false);
  });

  it("returns found: 0 when nothing matched", async () => {
    runDocsScript.mockResolvedValueOnce('{"found": 0, "verified": true}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfRedactPy("/in.pdf", "/out.pdf", ["x"], true),
      ),
    ).resolves.toEqual({ found: 0 });
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "redaction verify failed"}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfRedactPy("/in.pdf", "/out.pdf", ["x"], true),
      ),
    ).rejects.toThrow("doc_redact failed: redaction verify failed");
  });

  it("rejects when error is an empty string even if found is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"found": 0, "error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfRedactPy("/in.pdf", "/out.pdf", ["x"], true),
      ),
    ).rejects.toThrow('doc_redact failed: {"found": 0, "error": ""}');
  });

  it("throws when found is missing but no error field is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"verified": true}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfRedactPy("/in.pdf", "/out.pdf", ["x"], true),
      ),
    ).rejects.toThrow("doc_redact failed:");
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"found": 1, "verified": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfRedactPy("/in.pdf", "/out.pdf", ["ssn"], false, {
        signal: ac.signal,
        timeoutMs: 60_000,
      }),
    );
    expect(firstCall()).toEqual([
      "doc_redact",
      { path: "/in.pdf", out: "/out.pdf", terms: ["ssn"], caseSensitive: false },
      { signal: ac.signal, timeoutMs: 60_000 },
    ]);
  });
});

describe("pdfTextPy", () => {
  it("passes path + out and returns chars + hasText", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 128, "hasText": true}');
    const res = await import("../src/python-docs.js").then((m) =>
      m.pdfTextPy("/in.pdf", "/out.txt"),
    );
    expect(res).toEqual({ chars: 128, hasText: true });
    expect(firstCall()).toEqual(["doc_text", { path: "/in.pdf", out: "/out.txt" }, undefined]);
  });

  it("respects an explicit hasText:false even with chars > 0", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 50, "hasText": false}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 50, hasText: false });
  });

  it("derives hasText=true from chars>0 when hasText is absent", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 5}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 5, hasText: true });
  });

  it("derives hasText=false from chars===0 when hasText is absent", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 0}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 0, hasText: false });
  });

  it("passes the per-page counts through (#954)", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"chars": 52, "hasText": true, "pages": 3, "emptyPages": 1, "unreadablePages": 1}',
    );
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 52, hasText: true, pages: 3, emptyPages: 1, unreadablePages: 1 });
  });

  it("passes the partly unreadable page count through (#4947)", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"chars": 52, "hasText": true, "pages": 3, "emptyPages": 0, "unreadablePages": 0, "partlyUnreadablePages": 2}',
    );
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({
      chars: 52,
      hasText: true,
      pages: 3,
      emptyPages: 0,
      unreadablePages: 0,
      partlyUnreadablePages: 2,
    });
  });

  it("keeps the page counts when a #954-era sidecar sends no partly unreadable count", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"chars": 52, "hasText": true, "pages": 3, "emptyPages": 0, "unreadablePages": 1, "partlyUnreadablePages": "2"}',
    );
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 52, hasText: true, pages: 3, emptyPages: 0, unreadablePages: 1 });
  });

  it("leaves the per-page counts off when an older sidecar omits or garbles them", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 9, "hasText": true, "pages": "3"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).resolves.toEqual({ chars: 9, hasText: true });
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "text extract failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).rejects.toThrow("doc_text failed: text extract failed");
  });

  it("rejects when error is an empty string even if chars is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 0, "error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).rejects.toThrow('doc_text failed: {"chars": 0, "error": ""}');
  });

  it("throws when chars is not a number and no error field is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"hasText": true}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfTextPy("/in.pdf", "/out.txt")),
    ).rejects.toThrow("doc_text failed:");
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 10, "hasText": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfTextPy("/in.pdf", "/out.txt", { signal: ac.signal, timeoutMs: 45_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_text",
      { path: "/in.pdf", out: "/out.txt" },
      { signal: ac.signal, timeoutMs: 45_000 },
    ]);
  });
});

describe("pdfToMarkdownPy", () => {
  it("calls doc_markdown with a 5-minute timeout and returns the char count", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 120}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToMarkdownPy("/in.pdf", "/out.md")),
    ).resolves.toEqual({ chars: 120 });
    expect(firstCall()).toEqual([
      "doc_markdown",
      { path: "/in.pdf", out: "/out.md" },
      { timeoutMs: 300_000 },
    ]);
  });

  it("forwards signal alongside the default timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"chars": 1}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfToMarkdownPy("/in.pdf", "/out.md", { signal: ac.signal }),
    );
    expect(firstCall()).toEqual([
      "doc_markdown",
      { path: "/in.pdf", out: "/out.md" },
      { timeoutMs: 300_000, signal: ac.signal },
    ]);
  });

  it("throws the reported error, including an empty one", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "cannot open"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToMarkdownPy("/in.pdf", "/out.md")),
    ).rejects.toThrow("doc_markdown failed: cannot open");
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToMarkdownPy("/in.pdf", "/out.md")),
    ).rejects.toThrow('doc_markdown failed: {"error": ""}');
  });

  it("throws when chars is missing", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToMarkdownPy("/in.pdf", "/out.md")),
    ).rejects.toThrow("doc_markdown failed:");
  });
});

describe("pdfToWordPy", () => {
  it("calls doc_to_word with a 5-minute timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) => m.pdfToWordPy("/in.pdf", "/out.docx"));
    expect(firstCall()).toEqual([
      "doc_to_word",
      { path: "/in.pdf", out: "/out.docx" },
      { timeoutMs: 300_000 },
    ]);
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "pdf2docx failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToWordPy("/in.pdf", "/out.docx")),
    ).rejects.toThrow("doc_to_word failed: pdf2docx failed");
  });

  it("rejects when error is an empty string", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfToWordPy("/in.pdf", "/out.docx")),
    ).rejects.toThrow('doc_to_word failed: {"error": ""}');
  });

  it("forwards signal alongside the default 5-minute timeout and allows custom timeoutMs", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfToWordPy("/in.pdf", "/out.docx", { signal: ac.signal }),
    );
    expect(firstCall()).toEqual([
      "doc_to_word",
      { path: "/in.pdf", out: "/out.docx" },
      { timeoutMs: 300_000, signal: ac.signal },
    ]);

    runDocsScript.mockReset();
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) =>
      m.pdfToWordPy("/in.pdf", "/out.docx", { timeoutMs: 180_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_to_word",
      { path: "/in.pdf", out: "/out.docx" },
      { timeoutMs: 180_000 },
    ]);
  });
});

describe("pdfMetadataGetPy", () => {
  it("calls doc_metadata mode:get and returns the metadata object", async () => {
    runDocsScript.mockResolvedValueOnce('{"metadata": {"Title": "Report", "Author": "Otter"}}');
    const meta = await import("../src/python-docs.js").then((m) => m.pdfMetadataGetPy("/in.pdf"));
    expect(meta).toEqual({ Title: "Report", Author: "Otter" });
    expect(firstCall()).toEqual(["doc_metadata", { path: "/in.pdf", mode: "get" }, undefined]);
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "docinfo read failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfMetadataGetPy("/in.pdf")),
    ).rejects.toThrow("doc_metadata get failed: docinfo read failed");
  });

  it("rejects when error is an empty string even if metadata is an object", async () => {
    runDocsScript.mockResolvedValueOnce('{"metadata": {}, "error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfMetadataGetPy("/in.pdf")),
    ).rejects.toThrow('doc_metadata get failed: {"metadata": {}, "error": ""}');
  });

  it("throws when metadata is missing/not an object", async () => {
    runDocsScript.mockResolvedValueOnce('{"metadata": "not-an-object"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfMetadataGetPy("/in.pdf")),
    ).rejects.toThrow("doc_metadata get failed:");
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"metadata": {"Title": "Report"}}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataGetPy("/in.pdf", { signal: ac.signal, timeoutMs: 15_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", mode: "get" },
      { signal: ac.signal, timeoutMs: 15_000 },
    ]);
  });
});

describe("pdfMetadataSetPy", () => {
  it("calls doc_metadata mode:set with the metadata payload", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataSetPy("/in.pdf", "/out.pdf", { Title: "New Title" }),
    );
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", out: "/out.pdf", mode: "set", metadata: { Title: "New Title" } },
      undefined,
    ]);
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "docinfo write failed"}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfMetadataSetPy("/in.pdf", "/out.pdf", { Title: "X" }),
      ),
    ).rejects.toThrow("doc_metadata set failed: docinfo write failed");
  });

  it("rejects when error is an empty string", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfMetadataSetPy("/in.pdf", "/out.pdf", { Title: "X" }),
      ),
    ).rejects.toThrow('doc_metadata set failed: {"error": ""}');
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataSetPy(
        "/in.pdf",
        "/out.pdf",
        { Title: "New Title" },
        { signal: ac.signal, timeoutMs: 25_000 },
      ),
    );
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", out: "/out.pdf", mode: "set", metadata: { Title: "New Title" } },
      { signal: ac.signal, timeoutMs: 25_000 },
    ]);
  });
});

describe("pdfMetadataStripPy", () => {
  it("calls doc_metadata mode:strip and returns what was removed", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"ok": true, "removed": ["Author", "Creator"], "xmpRemoved": true, "pdfa": "2B", "objectXmpRemoved": 3, "pieceInfoRemoved": 1, "attachmentsRemoved": 2}',
    );
    const result = await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataStripPy("/in.pdf", "/out.pdf", { Title: "Public" }),
    );
    expect(result).toEqual({
      removed: ["Author", "Creator"],
      xmpRemoved: true,
      pdfa: "2B",
      objectXmpRemoved: 3,
      pieceInfoRemoved: 1,
      attachmentsRemoved: 2,
    });
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", out: "/out.pdf", mode: "strip", metadata: { Title: "Public" } },
      undefined,
    ]);
  });

  it("normalizes a missing PDF/A level, XMP flag and object and attachment counts", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "removed": [], "pdfa": ""}');
    const result = await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataStripPy("/in.pdf", "/out.pdf", {}),
    );
    expect(result).toEqual({
      removed: [],
      xmpRemoved: false,
      pdfa: null,
      objectXmpRemoved: 0,
      pieceInfoRemoved: 0,
      attachmentsRemoved: 0,
    });
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "cannot open"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfMetadataStripPy("/in.pdf", "/out.pdf", {})),
    ).rejects.toThrow("doc_metadata strip failed: cannot open");
  });

  it("throws when removed is missing", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfMetadataStripPy("/in.pdf", "/out.pdf", {})),
    ).rejects.toThrow("doc_metadata strip failed:");
  });

  it("passes removeAttachments to the script only when set", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "removed": []}');
    await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataStripPy("/in.pdf", "/out.pdf", {}, { removeAttachments: true }),
    );
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", out: "/out.pdf", mode: "strip", metadata: {}, removeAttachments: true },
      undefined,
    ]);
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "removed": []}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfMetadataStripPy("/in.pdf", "/out.pdf", {}, { signal: ac.signal, timeoutMs: 25_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_metadata",
      { path: "/in.pdf", out: "/out.pdf", mode: "strip", metadata: {} },
      { signal: ac.signal, timeoutMs: 25_000 },
    ]);
  });
});

describe("htmlToPdfPy", () => {
  it("calls doc_html_pdf with the mode and a 2-minute timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html"),
    );
    expect(firstCall()).toEqual([
      "doc_html_pdf",
      { path: "/in.html", out: "/out.pdf", mode: "html" },
      { timeoutMs: 120_000 },
    ]);
  });

  it("forwards the markdown mode verbatim", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.md", "/out.pdf", "markdown"),
    );
    expect((firstCall()[1] as { mode: string }).mode).toBe("markdown");
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "weasyprint failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.htmlToPdfPy("/in.html", "/out.pdf", "html")),
    ).rejects.toThrow("doc_html_pdf failed: weasyprint failed");
  });

  it("rejects when error is an empty string", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) => m.htmlToPdfPy("/in.html", "/out.pdf", "html")),
    ).rejects.toThrow('doc_html_pdf failed: {"error": ""}');
  });

  it("forwards signal and custom timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html", { signal: ac.signal, timeoutMs: 300_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_html_pdf",
      { path: "/in.html", out: "/out.pdf", mode: "html" },
      { timeoutMs: 300_000, signal: ac.signal },
    ]);
  });

  it("omits the signal key when opts has only timeoutMs", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html", { timeoutMs: 300_000 }),
    );
    expect(firstCall()).toEqual([
      "doc_html_pdf",
      { path: "/in.html", out: "/out.pdf", mode: "html" },
      { timeoutMs: 300_000 },
    ]);
  });

  it("preserves the 2-minute default timeoutMs when opts has only signal", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html", { signal: ac.signal }),
    );
    expect(firstCall()).toEqual([
      "doc_html_pdf",
      { path: "/in.html", out: "/out.pdf", mode: "html" },
      { timeoutMs: 120_000, signal: ac.signal },
    ]);
  });

  it("returns the forwarded warnings alongside a successful conversion (#5699)", async () => {
    const warning =
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css";
    runDocsScriptWithWarnings.mockResolvedValueOnce({
      stdout: '{"ok": true}',
      warnings: [warning],
    });

    const result = await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html"),
    );

    expect(result).toEqual({ warnings: [warning] });
  });

  it("returns an empty warnings list when the sidecar reported none", async () => {
    runDocsScriptWithWarnings.mockResolvedValueOnce({ stdout: '{"ok": true}', warnings: [] });

    const result = await import("../src/python-docs.js").then((m) =>
      m.htmlToPdfPy("/in.html", "/out.pdf", "html"),
    );

    expect(result).toEqual({ warnings: [] });
  });
});

describe("pdfSignPy", () => {
  const placements: SignPlacement[] = [{ sig: 0, page: 1, x: 0.1, y: 0.2, w: 0.3, h: 0.4 }];

  it("uses input/output keys and passes signatures + placements, returning placed", async () => {
    runDocsScript.mockResolvedValueOnce('{"placed": 2, "ok": true}');
    const res = await import("../src/python-docs.js").then((m) =>
      m.pdfSignPy("/in.pdf", "/out.pdf", ["sig0.png", "sig1.png"], placements),
    );
    expect(res).toEqual({ placed: 2 });
    expect(firstCall()).toEqual([
      "doc_sign",
      {
        input: "/in.pdf",
        output: "/out.pdf",
        signatures: ["sig0.png", "sig1.png"],
        placements,
      },
      undefined,
    ]);
  });

  it("returns placed: 0 faithfully", async () => {
    runDocsScript.mockResolvedValueOnce('{"placed": 0}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfSignPy("/in.pdf", "/out.pdf", ["s.png"], placements),
      ),
    ).resolves.toEqual({ placed: 0 });
  });

  it("throws the reported error", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "sign failed"}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfSignPy("/in.pdf", "/out.pdf", ["s.png"], placements),
      ),
    ).rejects.toThrow("doc_sign failed: sign failed");
  });

  it("rejects when error is an empty string even if placed is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"placed": 1, "error": ""}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfSignPy("/in.pdf", "/out.pdf", ["s.png"], placements),
      ),
    ).rejects.toThrow('doc_sign failed: {"placed": 1, "error": ""}');
  });

  it("throws when placed is missing but no error field is present", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfSignPy("/in.pdf", "/out.pdf", ["s.png"], placements),
      ),
    ).rejects.toThrow("doc_sign failed:");
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"placed": 1, "ok": true}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfSignPy("/in.pdf", "/out.pdf", ["s.png"], placements, {
        signal: ac.signal,
        timeoutMs: 90_000,
      }),
    );
    expect(firstCall()).toEqual([
      "doc_sign",
      {
        input: "/in.pdf",
        output: "/out.pdf",
        signatures: ["s.png"],
        placements,
      },
      { signal: ac.signal, timeoutMs: 90_000 },
    ]);
  });
});

describe("pdfFillFormPy", () => {
  const fields = { full_name: "Jane Doe", subscribed: true, tags: ["a", "b"] };

  it("calls doc_form mode:fill and returns the fill counters", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"ok": true, "filled": 2, "unmatched": ["nope"], "readOnly": ["reference"]}',
    );
    const result = await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", fields, true),
    );
    expect(result).toEqual({ filled: 2, unmatched: ["nope"], readOnly: ["reference"] });
    expect(firstCall()).toEqual([
      "doc_form",
      { mode: "fill", path: "/in.pdf", out: "/out.pdf", fields, flatten: true },
      undefined,
    ]);
  });

  it("defaults missing counter lists to empty arrays", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "filled": 0}');
    await expect(
      import("../src/python-docs.js").then((m) =>
        m.pdfFillFormPy("/in.pdf", "/out.pdf", {}, false),
      ),
    ).resolves.toEqual({ filled: 0, unmatched: [], readOnly: [] });
  });

  it("forwards signal and timeoutMs to runDocsScript when provided", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "filled": 1}');
    const ac = new AbortController();
    await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", fields, false, {
        signal: ac.signal,
        timeoutMs: 45_000,
      }),
    );
    expect(firstCall()).toEqual([
      "doc_form",
      { mode: "fill", path: "/in.pdf", out: "/out.pdf", fields, flatten: false },
      { signal: ac.signal, timeoutMs: 45_000 },
    ]);
  });

  it("maps an XFA form to a ToolInputError with its own code", async () => {
    runDocsScript.mockResolvedValueOnce('{"kind": "xfa", "error": "xfa form"}');
    const caught = await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", fields, true).catch((error: unknown) => error),
    );
    expect(isToolInputError(caught)).toBe(true);
    expect(toolInputErrorCode(caught)).toBe("XFA_FORM_UNSUPPORTED");
    expect((caught as Error).message).toContain("XFA");
  });

  it.each([
    ["no_form", "This PDF has no fillable form fields."],
    ["scan", "This PDF looks like a scan"],
  ])("maps a %s form to NO_FORM_FIELDS with a distinct message", async (kind, message) => {
    runDocsScript.mockResolvedValueOnce(`{"kind": "${kind}", "error": "unfillable"}`);
    const caught = await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", {}, true).catch((error: unknown) => error),
    );
    expect(isToolInputError(caught)).toBe(true);
    expect(toolInputErrorCode(caught)).toBe("NO_FORM_FIELDS");
    expect((caught as Error).message).toContain(message);
  });

  it("reports an unavailable sidecar as a 503 engine-unavailable SafeError", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"kind": "unavailable", "error": "PyMuPDF not installed"}',
    );
    const caught = await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", {}, true).catch((error: unknown) => error),
    );
    expect(isSafeMessageError(caught)).toBe(true);
    expect((caught as SafeError).code).toBe("ENGINE_UNAVAILABLE");
    expect((caught as SafeError).statusCode).toBe(503);
  });

  it("still maps a legacy PyMuPDF-not-installed error without a kind", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "PyMuPDF not installed"}');
    const caught = await import("../src/python-docs.js").then((m) =>
      m.pdfFillFormPy("/in.pdf", "/out.pdf", {}, true).catch((error: unknown) => error),
    );
    expect(isSafeMessageError(caught)).toBe(true);
    expect((caught as SafeError).code).toBe("ENGINE_UNAVAILABLE");
  });

  it("throws the reported error for any other failure", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "save failed"}');
    await expect(
      import("../src/python-docs.js").then((m) => m.pdfFillFormPy("/in.pdf", "/out.pdf", {}, true)),
    ).rejects.toThrow("doc_form failed: save failed");
  });
});
