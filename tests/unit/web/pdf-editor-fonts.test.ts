import { findPdfEditorFont, type PdfEditorFont } from "@snapotter/shared";
import { describe, expect, it, vi } from "vitest";
import {
  base14FontCss,
  base14Stack,
  createPreviewFonts,
  fallbackStack,
  resolvedStyleKey,
} from "../../../apps/web/src/lib/pdf-editor/fonts.js";

const spec = (family: string, bold = false, italic = false) => ({ family, bold, italic });
const font = (id: string) => findPdfEditorFont(id) as PdfEditorFont;

function setup(available: (id: string, style: string) => boolean = () => true) {
  const fetchFont = vi.fn(async (id: string, style: string) =>
    available(id, style) ? new ArrayBuffer(8) : null,
  );
  const addFace = vi.fn(async () => {});
  return { fonts: createPreviewFonts({ fetchFont, addFace }), fetchFont, addFace };
}

describe("resolvedStyleKey", () => {
  it("keeps a style the catalog has", () => {
    expect(resolvedStyleKey(font("noto-sans"), "boldItalic")).toBe("boldItalic");
  });
  it("falls back the way the server does for two-weight families", () => {
    expect(resolvedStyleKey(font("noto-sans-mono"), "boldItalic")).toBe("bold");
    expect(resolvedStyleKey(font("noto-sans-mono"), "italic")).toBe("regular");
  });
});

describe("preview fonts", () => {
  it("loads a web font face once per family and style, then names it first", async () => {
    const { fonts, fetchFont, addFace } = setup();
    const before = fonts.css(spec("noto-sans", true));
    expect(before.fontFamily).not.toContain("PdfEditor");
    await Promise.all([
      fonts.ensure(spec("noto-sans", true)),
      fonts.ensure(spec("noto-sans", true)),
    ]);
    expect(fetchFont).toHaveBeenCalledTimes(1);
    expect(fetchFont).toHaveBeenCalledWith("noto-sans", "bold");
    expect(addFace).toHaveBeenCalledWith("PdfEditor noto-sans bold", expect.any(ArrayBuffer));
    const after = fonts.css(spec("noto-sans", true));
    expect(after.fontFamily.startsWith('"PdfEditor noto-sans bold"')).toBe(true);
    // The face is already bold: no synthetic bold on top.
    expect(after.fontWeight).toBe("normal");
  });

  it("asks for the file the server would use for a missing style", async () => {
    const { fonts, fetchFont } = setup();
    await fonts.ensure(spec("noto-sans-mono", false, true));
    expect(fetchFont).toHaveBeenCalledWith("noto-sans-mono", "regular");
    expect(fonts.css(spec("noto-sans-mono", false, true)).fontStyle).toBe("normal");
  });

  it("remembers a 404 and previews with the class stack in the asked-for style", async () => {
    const { fonts, fetchFont, addFace } = setup(() => false);
    await fonts.ensure(spec("noto-serif", false, true));
    await fonts.ensure(spec("noto-serif", false, true));
    expect(fetchFont).toHaveBeenCalledTimes(1);
    expect(addFace).not.toHaveBeenCalled();
    const css = fonts.css(spec("noto-serif", false, true));
    // The server draws a missing font with its base-14 stand-in: Times for serif.
    expect(css.fontFamily.startsWith("Times,")).toBe(true);
    expect(css.fontFamily).not.toContain("Noto");
    expect(css.fontStyle).toBe("italic");
  });

  it("previews each missing font class with its base-14 metric stack", async () => {
    const { fonts } = setup(() => false);
    for (const family of ["noto-sans", "noto-sans-mono", "noto-sans-arabic"]) {
      await fonts.ensure(spec(family));
    }
    const sans = fonts.css(spec("noto-sans")).fontFamily;
    expect(sans.startsWith("Helvetica, Arial")).toBe(true);
    expect(sans).toContain('"Liberation Sans"');
    expect(sans).toContain('"Nimbus Sans"');
    expect(fonts.css(spec("noto-sans-arabic")).fontFamily.startsWith("Helvetica,")).toBe(true);
    const mono = fonts.css(spec("noto-sans-mono")).fontFamily;
    expect(mono.startsWith('Courier, "Courier New"')).toBe(true);
    expect(mono).toContain('"Nimbus Mono PS"');
  });

  it("gives annotation boxes the base-14 face in the asked-for style", () => {
    expect(base14FontCss(spec("noto-serif", true, true))).toEqual({
      fontFamily: base14Stack(font("noto-serif")),
      fontWeight: "bold",
      fontStyle: "italic",
    });
    expect(base14FontCss(spec("noto-sans-cjk-sc")).fontFamily.startsWith("Helvetica,")).toBe(true);
  });

  it("uses the base-14 stack for the standard font names and on request", () => {
    const { fonts } = setup();
    expect(fonts.css(spec("times")).fontFamily).toContain('"Nimbus Roman"');
    expect(base14Stack(font("noto-serif")).startsWith("Times,")).toBe(true);
  });

  it("treats a failed fetch like a missing font", async () => {
    const fetchFont = vi.fn(async () => {
      throw new Error("offline");
    });
    const fonts = createPreviewFonts({ fetchFont, addFace: async () => {} });
    await fonts.ensure(spec("noto-sans"));
    expect(fonts.css(spec("noto-sans")).fontFamily).toContain("sans-serif");
  });

  it("never fetches fonts the browser cannot load", async () => {
    const { fonts, fetchFont } = setup();
    await fonts.ensure(spec("noto-sans-cjk-sc", true));
    await fonts.ensure(spec("helvetica"));
    expect(fetchFont).not.toHaveBeenCalled();
    const cjk = fonts.css(spec("noto-sans-cjk-sc", true, true));
    expect(cjk.fontFamily).toContain('"PingFang SC"');
    expect(cjk.fontFamily).toContain('"Microsoft YaHei"');
    expect(cjk.fontWeight).toBe("bold");
    // CJK collections have no italic face; the server draws them upright.
    expect(cjk.fontStyle).toBe("normal");
    const helvetica = fonts.css(spec("helvetica", true, true));
    expect(helvetica.fontFamily.startsWith("Helvetica, Arial")).toBe(true);
    expect(helvetica).toMatchObject({ fontWeight: "bold", fontStyle: "italic" });
  });

  it("tells subscribers when a face settles", async () => {
    const { fonts } = setup();
    const listener = vi.fn();
    const stop = fonts.subscribe(listener);
    const v = fonts.version();
    await fonts.ensure(spec("noto-sans"));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(fonts.version()).toBe(v + 1);
    stop();
  });

  it("has a stack per class and per CJK variant", () => {
    expect(fallbackStack(font("noto-sans-mono"))).toContain("monospace");
    expect(fallbackStack(font("noto-sans-cjk-jp"))).toContain('"Hiragino Sans"');
    expect(fallbackStack(font("noto-sans-cjk-kr"))).toContain('"Malgun Gothic"');
    expect(fallbackStack(font("noto-serif-cjk-sc"))).toContain("serif");
  });
});
