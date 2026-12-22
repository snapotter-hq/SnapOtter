import { describe, expect, it } from "vitest";
import {
  defaultOcrLanguage,
  OCR_LANGUAGES,
  showOcrBanner,
} from "../../../apps/web/src/lib/pdf-editor/ocr.js";

describe("defaultOcrLanguage", () => {
  it("picks the reader's language when OCR knows it", () => {
    expect(defaultOcrLanguage("de")).toBe("deu");
    expect(defaultOcrLanguage("fr")).toBe("fra");
    expect(defaultOcrLanguage("es")).toBe("spa");
    expect(defaultOcrLanguage("zh-CN")).toBe("chi_sim");
    expect(defaultOcrLanguage("ja")).toBe("jpn");
  });

  it("falls back to English, also for Traditional Chinese (no traineddata for it)", () => {
    expect(defaultOcrLanguage("en")).toBe("eng");
    expect(defaultOcrLanguage("pt-BR")).toBe("eng");
    expect(defaultOcrLanguage("zh-TW")).toBe("eng");
  });

  it("only ever answers a supported code", () => {
    for (const locale of ["de", "ko", "ar", "zh-CN", "xx"]) {
      expect(OCR_LANGUAGES).toContain(defaultOcrLanguage(locale));
    }
  });
});

describe("showOcrBanner", () => {
  const doc = (scanned: boolean) => ({ flags: { scanned } }) as never;

  it("shows for a scanned document until dismissed", () => {
    expect(showOcrBanner(doc(true), false)).toBe(true);
    expect(showOcrBanner(doc(true), true)).toBe(false);
    expect(showOcrBanner(doc(false), false)).toBe(false);
    expect(showOcrBanner(null, false)).toBe(false);
  });
});
