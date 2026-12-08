/**
 * #1043: the PDF OCR page cap was a hardcoded 50 in tesseract-pdf.ts and
 * ocr_runtime.py, with no env override. MAX_OCR_PDF_PAGES keeps 50 as the
 * default so existing installs behave the same, and 0 lifts the cap.
 */
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";

describe("MAX_OCR_PDF_PAGES", () => {
  it("defaults to 50", () => {
    expect(loadEnv({}).MAX_OCR_PDF_PAGES).toBe(50);
  });

  it("accepts a raised or lowered cap", () => {
    expect(loadEnv({ MAX_OCR_PDF_PAGES: "10" }).MAX_OCR_PDF_PAGES).toBe(10);
    expect(loadEnv({ MAX_OCR_PDF_PAGES: "500" }).MAX_OCR_PDF_PAGES).toBe(500);
  });

  it("keeps 0 as the unlimited sentinel", () => {
    expect(loadEnv({ MAX_OCR_PDF_PAGES: "0" }).MAX_OCR_PDF_PAGES).toBe(0);
  });

  it("treats a blank value as unset", () => {
    expect(loadEnv({ MAX_OCR_PDF_PAGES: "  " }).MAX_OCR_PDF_PAGES).toBe(50);
  });

  it("rejects a negative cap", () => {
    expect(() => loadEnv({ MAX_OCR_PDF_PAGES: "-1" })).toThrow();
  });
});
