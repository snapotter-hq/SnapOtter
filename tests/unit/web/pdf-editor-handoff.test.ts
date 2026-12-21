import { afterEach, describe, expect, it } from "vitest";
import {
  clearPdfEditorHandoff,
  consumePdfEditorHandoff,
  hasPdfEditorHandoff,
  setPdfEditorHandoff,
} from "../../../apps/web/src/lib/pdf-editor/handoff.js";

describe("pdf editor handoff", () => {
  afterEach(clearPdfEditorHandoff);

  it("holds one file until consumed, then empties", () => {
    const file = new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" });
    expect(hasPdfEditorHandoff()).toBe(false);
    setPdfEditorHandoff({ file, fileId: "lib-1", replaceConfirmed: true });
    expect(hasPdfEditorHandoff()).toBe(true);
    expect(consumePdfEditorHandoff()).toEqual({ file, fileId: "lib-1", replaceConfirmed: true });
    expect(hasPdfEditorHandoff()).toBe(false);
    expect(consumePdfEditorHandoff()).toBeNull();
  });

  it("clear drops a pending handoff", () => {
    setPdfEditorHandoff({ file: new File(["x"], "b.pdf") });
    clearPdfEditorHandoff();
    expect(consumePdfEditorHandoff()).toBeNull();
  });
});
