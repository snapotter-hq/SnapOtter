import {
  DEFAULT_PDF_EDITOR_FONT,
  findPdfEditorFont,
  PDF_EDITOR_FONTS,
  type PdfEditorFont,
  resolveFontStyle,
  styleKey,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const BASE_14 = new Set([
  "helv",
  "heit",
  "hebo",
  "hebi",
  "tiro",
  "tiit",
  "tibo",
  "tibi",
  "cour",
  "coit",
  "cobo",
  "cobi",
]);

const LOCALE_SCRIPTS = [
  "Latin",
  "Cyrillic",
  "Greek",
  "Arabic",
  "Hebrew",
  "Devanagari",
  "Bengali",
  "Thai",
  "Han",
  "Hiragana",
  "Katakana",
  "Hangul",
];

function font(id: string): PdfEditorFont {
  const f = findPdfEditorFont(id);
  if (!f) throw new Error(`missing font ${id}`);
  return f;
}

describe("font catalog", () => {
  it("has unique ids", () => {
    const ids = PDF_EDITOR_FONTS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every font a regular file entry", () => {
    for (const f of PDF_EDITOR_FONTS) {
      expect(f.files.regular, f.id).toBeDefined();
      expect(typeof f.files.regular.file, f.id).toBe("string");
    }
  });

  it("maps every builtin to a PyMuPDF base-14 name for all four styles", () => {
    for (const f of PDF_EDITOR_FONTS) {
      for (const key of ["regular", "bold", "italic", "boldItalic"] as const) {
        expect(BASE_14.has(f.builtin[key]), `${f.id}.${key}=${f.builtin[key]}`).toBe(true);
      }
    }
  });

  it("covers every script the 21 locales need", () => {
    const covered = new Set(PDF_EDITOR_FONTS.flatMap((f) => f.scripts));
    for (const script of LOCALE_SCRIPTS) expect(covered.has(script), script).toBe(true);
  });

  it("uses a catalog font as the default", () => {
    expect(findPdfEditorFont(DEFAULT_PDF_EDITOR_FONT)).toBeDefined();
  });

  it("marks .ttc collections as not web-loadable and gives them a face index", () => {
    for (const f of PDF_EDITOR_FONTS) {
      const files = Object.values(f.files);
      if (files.some((x) => x.file.endsWith(".ttc"))) {
        expect(f.web, f.id).toBe(false);
        for (const x of files) expect(x.index, f.id).toBeTypeOf("number");
      }
    }
  });

  it("orders the Noto CJK faces JP, KR, SC, TC", () => {
    expect(font("noto-sans-cjk-jp").files.regular.index).toBe(0);
    expect(font("noto-sans-cjk-kr").files.regular.index).toBe(1);
    expect(font("noto-sans-cjk-sc").files.regular.index).toBe(2);
    expect(font("noto-sans-cjk-tc").files.regular.index).toBe(3);
  });

  it("returns undefined for an unknown id", () => {
    expect(findPdfEditorFont("nope")).toBeUndefined();
  });
});

describe("styleKey", () => {
  it("maps the bold and italic flags", () => {
    expect(styleKey(false, false)).toBe("regular");
    expect(styleKey(true, false)).toBe("bold");
    expect(styleKey(false, true)).toBe("italic");
    expect(styleKey(true, true)).toBe("boldItalic");
  });
});

describe("resolveFontStyle", () => {
  it("picks the exact style when the font has it", () => {
    expect(resolveFontStyle(font("noto-sans"), "boldItalic").file).toBe("NotoSans-BoldItalic.ttf");
    expect(resolveFontStyle(font("noto-sans"), "italic").file).toBe("NotoSans-Italic.ttf");
  });

  it("falls back bold-italic to bold, then to regular", () => {
    const arabic = font("noto-sans-arabic");
    expect(resolveFontStyle(arabic, "boldItalic").file).toBe("NotoSansArabic-Bold.ttf");
    expect(resolveFontStyle(arabic, "italic").file).toBe("NotoSansArabic-Regular.ttf");
    expect(resolveFontStyle(arabic, "bold").file).toBe("NotoSansArabic-Bold.ttf");
  });

  it("falls back to regular for builtin-only fonts", () => {
    expect(resolveFontStyle(font("helvetica"), "bold").file).toBe("");
  });

  it("keeps the face index of a collection", () => {
    expect(resolveFontStyle(font("noto-sans-cjk-sc"), "italic")).toEqual({
      file: "NotoSansCJK-Regular.ttc",
      index: 2,
    });
  });
});
