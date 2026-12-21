// @vitest-environment jsdom
import { en, loadTranslations, SUPPORTED_LOCALES } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { PdfEditorError } from "../../../apps/web/src/lib/pdf-editor/api";
import { pdfEditorErrorMessage } from "../../../apps/web/src/lib/pdf-editor/error-messages";

const CODES = [
  "WRONG_PASSWORD",
  "PASSWORD_REQUIRED",
  "SESSION_NOT_FOUND",
  "SESSION_LIMIT",
  "TOO_MANY_PAGES",
  "TOO_MANY_OBJECTS",
  "TOO_MANY_ASSETS",
  "PDF_DAMAGED",
  "INVALID_PDF",
  "OPS_TOO_LARGE",
  "ASSET_TOO_LARGE",
  "ASSET_MISSING",
  "INVALID_ASSET",
  "CERT_INVALID",
  "CERT_PASSWORD",
  "FIELD_NOT_FOUND",
  "FIELD_ALREADY_SIGNED",
  "OCR_UNAVAILABLE",
  "OCR_LANGUAGE",
  "INVALID_SETTINGS",
  "INVALID_OPS",
  "ENGINE_UNAVAILABLE",
  "NETWORK",
  "JOB_FAILED",
  "JOB_STALLED",
  "INVALID_RESPONSE",
  "RESULT_GONE",
];

describe("pdfEditorErrorMessage", () => {
  it.each(CODES)("has its own English copy for %s", (code) => {
    const msg = pdfEditorErrorMessage(en, new PdfEditorError(code, 400));
    expect(msg).not.toBe(en.errors.generic);
    expect(msg.length).toBeGreaterThan(10);
  });

  it("reads the password copy from the editor, not the Office text", () => {
    expect(pdfEditorErrorMessage(en, new PdfEditorError("PASSWORD_REQUIRED", 400))).toBe(
      en.pdfEditor.password.title,
    );
  });

  it("falls back to the generic copy for an unknown code", () => {
    expect(pdfEditorErrorMessage(en, new PdfEditorError("HTTP_500", 500))).toBe(en.errors.generic);
  });

  it("uses the load failure copy for a non-editor error", () => {
    expect(pdfEditorErrorMessage(en, new Error("x"))).toBe(en.pdfEditor.errors.loadFailed);
  });

  it("translates every code in every locale", async () => {
    for (const { code: locale } of SUPPORTED_LOCALES) {
      if (locale === "en") continue;
      const t = await loadTranslations(locale);
      for (const code of CODES) {
        if (code === "PASSWORD_REQUIRED") continue;
        const msg = pdfEditorErrorMessage(t, new PdfEditorError(code, 400));
        const english = pdfEditorErrorMessage(en, new PdfEditorError(code, 400));
        expect(msg, `${locale} ${code}`).not.toBe(english);
      }
    }
  });
});
