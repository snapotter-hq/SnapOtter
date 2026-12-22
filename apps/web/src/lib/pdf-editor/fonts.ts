import {
  DEFAULT_PDF_EDITOR_FONT,
  type FontClass,
  type FontSpec,
  type FontStyleKey,
  findPdfEditorFont,
  type PdfEditorFont,
  resolveFontStyle,
  styleKey,
} from "@snapotter/shared";
import { fetchFontData } from "./api";

/*
 * Fonts for the in-browser preview of text boxes. A catalog font the browser
 * can load (`web: true`) is fetched from the server once per face and added
 * as a FontFace, so the preview uses the same file the server embeds. Until it
 * loads, when the server does not have it installed (404), and for fonts the
 * browser cannot load (CJK collections, the base-14 names), the preview uses a
 * CSS stack of look-alike system fonts.
 */

const CLASS_STACKS: Record<FontClass, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", Times, serif',
  mono: 'ui-monospace, Menlo, Consolas, "Courier New", monospace',
};

// Stacks for fonts the browser cannot fetch, ordered by how close each family
// is to what the server draws.
const NAMED_STACKS: Record<string, string> = {
  "noto-sans-cjk-sc":
    '"Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", sans-serif',
  "noto-sans-cjk-tc":
    '"Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif',
  "noto-sans-cjk-jp":
    '"Noto Sans CJK JP", "Noto Sans JP", "Source Han Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, sans-serif',
  "noto-sans-cjk-kr":
    '"Noto Sans CJK KR", "Noto Sans KR", "Source Han Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif',
  "noto-serif-cjk-sc":
    '"Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "Songti SC", SimSun, serif',
  "noto-serif-cjk-jp":
    '"Noto Serif CJK JP", "Noto Serif JP", "Source Han Serif JP", "Hiragino Mincho ProN", "Yu Mincho", serif',
};

// The server draws a font it does not have with the base-14 face named in the
// catalog's `builtin`; these stacks are metric look-alikes of those faces.
const BASE14_STACKS: Record<string, string> = {
  helv: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif',
  tiro: 'Times, "Times New Roman", "Liberation Serif", "Nimbus Roman", serif',
  cour: 'Courier, "Courier New", "Liberation Mono", "Nimbus Mono PS", monospace',
};

/** The stack matching the base-14 face the server falls back to for this font. */
export function base14Stack(font: PdfEditorFont): string {
  return BASE14_STACKS[font.builtin.regular] ?? BASE14_STACKS.helv;
}

export interface PreviewFontCss {
  fontFamily: string;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
}

export interface PreviewFontDeps {
  /** The font file, or null when the server has none (its 404). */
  fetchFont: (fontId: string, style: FontStyleKey) => Promise<ArrayBuffer | null>;
  /** Register the bytes as a document font face under `family`. */
  addFace: (family: string, data: ArrayBuffer) => Promise<void>;
}

type FaceState = "loading" | "loaded" | "missing";

function catalogFont(family: string): PdfEditorFont {
  return findPdfEditorFont(family) ?? (findPdfEditorFont(DEFAULT_PDF_EDITOR_FONT) as PdfEditorFont);
}

/** The catalog style whose file the server embeds for a requested style. */
export function resolvedStyleKey(font: PdfEditorFont, requested: FontStyleKey): FontStyleKey {
  const file = resolveFontStyle(font, requested);
  const keys: FontStyleKey[] = [requested, "bold", "regular", "italic", "boldItalic"];
  return keys.find((key) => font.files[key] === file) ?? "regular";
}

/** The CSS stack a font previews with when its own file is not in use. */
export function fallbackStack(font: PdfEditorFont): string {
  const named = NAMED_STACKS[font.id];
  if (named) return named;
  return `"${font.label}", ${CLASS_STACKS[font.class]}`;
}

function faceFamily(fontId: string, key: FontStyleKey): string {
  return `PdfEditor ${fontId} ${key}`;
}

function styleCss(key: FontStyleKey): Pick<PreviewFontCss, "fontWeight" | "fontStyle"> {
  return {
    fontWeight: key === "bold" || key === "boldItalic" ? "bold" : "normal",
    fontStyle: key === "italic" || key === "boldItalic" ? "italic" : "normal",
  };
}

/**
 * CSS for text the server draws with a base-14 face in the asked-for style:
 * annotation text boxes (FreeText can only name standard fonts).
 */
export function base14FontCss(spec: FontSpec): PreviewFontCss {
  return {
    fontFamily: base14Stack(catalogFont(spec.family)),
    ...styleCss(styleKey(spec.bold, spec.italic)),
  };
}

export function createPreviewFonts(deps: PreviewFontDeps) {
  const faces = new Map<string, FaceState>();
  const listeners = new Set<() => void>();
  let version = 0;

  const notify = () => {
    version++;
    for (const listener of listeners) listener();
  };

  /** Start loading the face a spec previews with; resolves once it is settled. */
  const ensure = async (spec: FontSpec): Promise<void> => {
    const font = catalogFont(spec.family);
    if (!font.web) return;
    const key = resolvedStyleKey(font, styleKey(spec.bold, spec.italic));
    const id = `${font.id}:${key}`;
    if (faces.has(id)) return;
    faces.set(id, "loading");
    let state: FaceState = "missing";
    try {
      const data = await deps.fetchFont(font.id, key);
      if (data) {
        await deps.addFace(faceFamily(font.id, key), data);
        state = "loaded";
      }
    } catch {
      // A face that fails to fetch or decode previews with the stack, like a missing one.
    }
    faces.set(id, state);
    notify();
  };

  /** CSS for a spec as of now; call ensure() to load its face. */
  const css = (spec: FontSpec): PreviewFontCss => {
    const font = catalogFont(spec.family);
    const requested = styleKey(spec.bold, spec.italic);
    const builtinOnly = font.files.regular.file === "";
    if (builtinOnly) return { fontFamily: base14Stack(font), ...styleCss(requested) };
    const key = resolvedStyleKey(font, requested);
    if (!font.web) return { fontFamily: fallbackStack(font), ...styleCss(key) };
    const state = faces.get(`${font.id}:${key}`);
    if (state === "loaded") {
      // The face itself is the weight and slant: no synthetic bold or italic on top.
      return {
        fontFamily: `"${faceFamily(font.id, key)}", ${fallbackStack(font)}`,
        fontWeight: "normal",
        fontStyle: "normal",
      };
    }
    // A face the server lacks is drawn with the base-14 font in the asked-for style.
    if (state === "missing") return { fontFamily: base14Stack(font), ...styleCss(requested) };
    return { fontFamily: fallbackStack(font), ...styleCss(key) };
  };

  return {
    ensure,
    css,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
  };
}

export type PreviewFonts = ReturnType<typeof createPreviewFonts>;

async function addDocumentFace(family: string, data: ArrayBuffer): Promise<void> {
  if (typeof FontFace === "undefined" || typeof document === "undefined") {
    throw new Error("FontFace is not available");
  }
  const face = new FontFace(family, data);
  await face.load();
  document.fonts.add(face);
}

export const previewFonts: PreviewFonts = createPreviewFonts({
  fetchFont: (fontId, style) => fetchFontData(fontId, style),
  addFace: addDocumentFace,
});
