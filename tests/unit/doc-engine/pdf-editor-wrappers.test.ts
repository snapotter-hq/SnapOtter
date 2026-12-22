import { beforeEach, describe, expect, it, vi } from "vitest";

const runDocsScript = vi.fn();
vi.mock("@snapotter/ai", () => ({
  runDocsScript: (...args: unknown[]) => runDocsScript(...args),
}));

import { isToolInputError } from "@snapotter/shared";
import {
  pdfEditorApplyPy,
  pdfEditorInspectPy,
  pdfEditorOcrPy,
  pdfEditorSignPy,
  pdfEditorSigsPy,
} from "../../../packages/doc-engine/src/python-docs.js";

beforeEach(() => runDocsScript.mockReset());

const TWO_MINUTES = 120_000;
const TEN_MINUTES = 600_000;

describe("pdfEditorInspectPy", () => {
  it("passes args with a 2 minute default timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "document": null, "pages": []}');
    const result = await pdfEditorInspectPy({ input: "/in.pdf", pages: [0, 9] });
    expect(result).toEqual({ document: null, pages: [] });
    expect(runDocsScript).toHaveBeenCalledWith(
      "doc_editor_inspect",
      { input: "/in.pdf", password: null, pages: [0, 9], includeDocument: false },
      { timeoutMs: TWO_MINUTES },
    );
  });

  it("lets the caller override the timeout and pass a signal", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "document": null, "pages": []}');
    const signal = new AbortController().signal;
    await pdfEditorInspectPy({ input: "/in.pdf" }, { timeoutMs: 5, signal });
    expect(runDocsScript.mock.calls[0][2]).toEqual({ timeoutMs: 5, signal });
  });

  it("maps a coded script error to a ToolInputError", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"error": "password needed", "code": "PASSWORD_REQUIRED"}',
    );
    const err = await pdfEditorInspectPy({ input: "/in.pdf" }).catch((e: unknown) => e);
    expect(isToolInputError(err)).toBe(true);
    expect(err).toMatchObject({ message: "password needed", code: "PASSWORD_REQUIRED" });
  });

  it("keeps an uncoded script error a plain failure", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "boom"}');
    const err = await pdfEditorInspectPy({ input: "/in.pdf" }).catch((e: unknown) => e);
    expect(isToolInputError(err)).toBe(false);
    expect(err).toMatchObject({ message: "doc_editor_inspect failed: boom" });
  });

  it("classifies MuPDF damage output as PDF_DAMAGED", async () => {
    runDocsScript.mockResolvedValueOnce("MuPDF error: format error: cannot find startxref");
    const err = await pdfEditorInspectPy({ input: "/in.pdf" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "PDF_DAMAGED" });
  });
});

describe("pdfEditorApplyPy", () => {
  const base = {
    input: "/in.pdf",
    output: "/out.pdf",
    ops: { pages: [] },
    author: "sam",
    date: "2026-12-22",
  };

  it("fills defaults, uses a 10 minute timeout and returns normalized results", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"ok": true, "pages": 3, "warnings": [{"code": "FONT_FALLBACK", "objectId": "a", "message": "m"}], "replaceSkipped": 1, "readOnlyFilled": ["f"]}',
    );
    const result = await pdfEditorApplyPy(base);
    expect(result).toEqual({
      pages: 3,
      warnings: [{ code: "FONT_FALLBACK", objectId: "a", message: "m" }],
      replaceSkipped: 1,
      readOnlyFilled: ["f"],
    });
    expect(runDocsScript).toHaveBeenCalledWith(
      "doc_editor_apply",
      { password: null, sources: {}, images: {}, attachments: {}, fonts: {}, ...base },
      { timeoutMs: TEN_MINUTES },
    );
  });

  it("refuses a reply with no page count", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true}');
    await expect(pdfEditorApplyPy(base)).rejects.toThrow(/doc_editor_apply failed/);
  });

  it("maps WRONG_PASSWORD to a ToolInputError", async () => {
    runDocsScript.mockResolvedValueOnce('{"error": "nope", "code": "WRONG_PASSWORD"}');
    const err = await pdfEditorApplyPy(base).catch((e: unknown) => e);
    expect(isToolInputError(err)).toBe(true);
    expect(err).toMatchObject({ code: "WRONG_PASSWORD" });
  });
});

describe("pdfEditorSignPy", () => {
  const args = {
    input: "/in.pdf",
    output: "/out.pdf",
    cert: "/c.p12",
    certPassword: "pw",
    field: { kind: "invisible" as const },
  };

  it("passes the field spec through and returns the field name", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "field": "Signature1"}');
    await expect(pdfEditorSignPy(args)).resolves.toEqual({ field: "Signature1" });
    expect(runDocsScript).toHaveBeenCalledWith(
      "doc_editor_sign",
      { password: null, ...args },
      { timeoutMs: TEN_MINUTES },
    );
  });

  it("maps CERT_PASSWORD to a ToolInputError without echoing the password", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"error": "bad certificate password", "code": "CERT_PASSWORD"}',
    );
    const err = await pdfEditorSignPy(args).catch((e: unknown) => e);
    expect(isToolInputError(err)).toBe(true);
    expect(err).toMatchObject({ code: "CERT_PASSWORD" });
    expect(String((err as Error).message)).not.toContain("pw");
  });
});

describe("pdfEditorSigsPy", () => {
  it("returns the signature list with a 2 minute timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "signatures": []}');
    await expect(pdfEditorSigsPy({ input: "/in.pdf" })).resolves.toEqual({ signatures: [] });
    expect(runDocsScript).toHaveBeenCalledWith(
      "doc_editor_sigs",
      { password: null, input: "/in.pdf" },
      { timeoutMs: TWO_MINUTES },
    );
  });
});

describe("pdfEditorOcrPy", () => {
  it("defaults to English over every page with a 10 minute timeout", async () => {
    runDocsScript.mockResolvedValueOnce('{"ok": true, "pagesProcessed": 2, "wordCount": 40}');
    await expect(pdfEditorOcrPy({ input: "/in.pdf", output: "/out.pdf" })).resolves.toEqual({
      pagesProcessed: 2,
      wordCount: 40,
    });
    expect(runDocsScript).toHaveBeenCalledWith(
      "doc_editor_ocr",
      { password: null, language: "eng", pages: null, input: "/in.pdf", output: "/out.pdf" },
      { timeoutMs: TEN_MINUTES },
    );
  });

  it("maps OCR_UNAVAILABLE to a ToolInputError", async () => {
    runDocsScript.mockResolvedValueOnce(
      '{"error": "no tesseract data", "code": "OCR_UNAVAILABLE"}',
    );
    const err = await pdfEditorOcrPy({ input: "/in.pdf", output: "/o.pdf" }).catch(
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: "OCR_UNAVAILABLE" });
  });
});
