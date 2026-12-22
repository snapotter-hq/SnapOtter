import { describe, expect, it } from "vitest";
import {
  canOpenLibraryFileInPdfEditor,
  canOpenResultInPdfEditor,
  isPdfFile,
} from "../../../apps/web/src/lib/pdf-editor/entry-points";
import {
  clearPdfEditorHandoff,
  consumePdfEditorHandoff,
  setPdfEditorHandoff,
} from "../../../apps/web/src/lib/pdf-editor/handoff";

describe("isPdfFile", () => {
  it("accepts the PDF mime type or a pdf extension", () => {
    expect(isPdfFile({ mimeType: "application/pdf" })).toBe(true);
    expect(isPdfFile({ extension: ".pdf" })).toBe(true);
    expect(isPdfFile({ extension: "PDF" })).toBe(true);
  });

  it("rejects other formats", () => {
    expect(isPdfFile({ mimeType: "image/png", extension: "png" })).toBe(false);
    expect(isPdfFile({})).toBe(false);
  });
});

describe("canOpenLibraryFileInPdfEditor", () => {
  it("shows for PDFs by mime or by name, on mobile too (no mobile input)", () => {
    expect(canOpenLibraryFileInPdfEditor({ mimeType: "application/pdf" })).toBe(true);
    expect(
      canOpenLibraryFileInPdfEditor({ mimeType: "application/octet-stream", name: "a.PDF" }),
    ).toBe(true);
  });

  it("hides for non-PDFs", () => {
    expect(canOpenLibraryFileInPdfEditor({ mimeType: "image/jpeg", name: "a.jpg" })).toBe(false);
    expect(canOpenLibraryFileInPdfEditor({ mimeType: "application/zip", name: "pdf" })).toBe(false);
  });
});

describe("canOpenResultInPdfEditor", () => {
  const base = {
    processing: false,
    isDataOutput: false,
    isMultiOutput: false,
    isBatch: false,
    downloadUrl: "/api/v1/download/x/out.pdf",
    extension: "pdf",
  };

  it("shows for a finished single PDF result", () => {
    expect(canOpenResultInPdfEditor(base)).toBe(true);
  });

  it.each([
    ["processing", { processing: true }],
    ["data output", { isDataOutput: true }],
    ["multi output", { isMultiOutput: true }],
    ["batch", { isBatch: true }],
    ["no url", { downloadUrl: null }],
    ["image result", { extension: "png" }],
  ])("hides for %s", (_name, patch) => {
    expect(canOpenResultInPdfEditor({ ...base, ...patch })).toBe(false);
  });
});

describe("pdf editor handoff", () => {
  it("carries fileId and replaceConfirmed once", () => {
    const file = new File(["x"], "a.pdf", { type: "application/pdf" });
    setPdfEditorHandoff({ file, fileId: "f1", replaceConfirmed: true });
    expect(consumePdfEditorHandoff()).toEqual({ file, fileId: "f1", replaceConfirmed: true });
    expect(consumePdfEditorHandoff()).toBeNull();
    clearPdfEditorHandoff();
  });
});
