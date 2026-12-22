export type FontStyleKey = "regular" | "bold" | "italic" | "boldItalic";
export type FontClass = "sans" | "serif" | "mono";
export interface FontFile {
  file: string;
  /** Face index inside a .ttc collection. */
  index?: number;
}

export interface PdfEditorFont {
  id: string;
  label: string;
  class: FontClass;
  /** Unicode scripts this font is the preferred fallback for. */
  scripts: string[];
  files: Partial<Record<FontStyleKey, FontFile>> & { regular: FontFile };
  /** Base-14 used when the file is not installed. */
  builtin: Record<FontStyleKey, string>;
  /** Whether the browser can load it for previews (TTF/OTF, not TTC). */
  web: boolean;
}

const HELV = { regular: "helv", bold: "hebo", italic: "heit", boldItalic: "hebi" };
const TIMES = { regular: "tiro", bold: "tibo", italic: "tiit", boldItalic: "tibi" };
const COUR = { regular: "cour", bold: "cobo", italic: "coit", boldItalic: "cobi" };
const sansFour = (stem: string) => ({
  regular: { file: `${stem}-Regular.ttf` },
  bold: { file: `${stem}-Bold.ttf` },
  italic: { file: `${stem}-Italic.ttf` },
  boldItalic: { file: `${stem}-BoldItalic.ttf` },
});
const twoWeights = (stem: string) => ({
  regular: { file: `${stem}-Regular.ttf` },
  bold: { file: `${stem}-Bold.ttf` },
});
// Face order inside the Debian/Ubuntu fonts-noto-cjk collections: JP, KR, SC, TC, HK.
const cjk = (family: "Sans" | "Serif", index: number) => ({
  regular: { file: `Noto${family}CJK-Regular.ttc`, index },
  bold: { file: `Noto${family}CJK-Bold.ttc`, index },
});

export const PDF_EDITOR_FONTS: PdfEditorFont[] = [
  {
    id: "noto-sans",
    label: "Noto Sans",
    class: "sans",
    scripts: ["Latin", "Greek", "Cyrillic"],
    files: sansFour("NotoSans"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-serif",
    label: "Noto Serif",
    class: "serif",
    scripts: [],
    files: sansFour("NotoSerif"),
    builtin: TIMES,
    web: true,
  },
  {
    id: "noto-sans-mono",
    label: "Noto Sans Mono",
    class: "mono",
    scripts: [],
    files: twoWeights("NotoSansMono"),
    builtin: COUR,
    web: true,
  },
  {
    id: "noto-sans-arabic",
    label: "Noto Sans Arabic",
    class: "sans",
    scripts: ["Arabic"],
    files: twoWeights("NotoSansArabic"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-sans-hebrew",
    label: "Noto Sans Hebrew",
    class: "sans",
    scripts: ["Hebrew"],
    files: twoWeights("NotoSansHebrew"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-sans-devanagari",
    label: "Noto Sans Devanagari",
    class: "sans",
    scripts: ["Devanagari"],
    files: twoWeights("NotoSansDevanagari"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-sans-bengali",
    label: "Noto Sans Bengali",
    class: "sans",
    scripts: ["Bengali"],
    files: twoWeights("NotoSansBengali"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-sans-thai",
    label: "Noto Sans Thai",
    class: "sans",
    scripts: ["Thai"],
    files: twoWeights("NotoSansThai"),
    builtin: HELV,
    web: true,
  },
  {
    id: "noto-sans-cjk-sc",
    label: "Noto Sans CJK SC",
    class: "sans",
    scripts: ["Han", "Hiragana", "Katakana", "Hangul"],
    files: cjk("Sans", 2),
    builtin: HELV,
    web: false,
  },
  {
    id: "noto-sans-cjk-tc",
    label: "Noto Sans CJK TC",
    class: "sans",
    scripts: [],
    files: cjk("Sans", 3),
    builtin: HELV,
    web: false,
  },
  {
    id: "noto-sans-cjk-jp",
    label: "Noto Sans CJK JP",
    class: "sans",
    scripts: [],
    files: cjk("Sans", 0),
    builtin: HELV,
    web: false,
  },
  {
    id: "noto-sans-cjk-kr",
    label: "Noto Sans CJK KR",
    class: "sans",
    scripts: [],
    files: cjk("Sans", 1),
    builtin: HELV,
    web: false,
  },
  {
    id: "noto-serif-cjk-sc",
    label: "Noto Serif CJK SC",
    class: "serif",
    scripts: [],
    files: cjk("Serif", 2),
    builtin: TIMES,
    web: false,
  },
  {
    id: "noto-serif-cjk-jp",
    label: "Noto Serif CJK JP",
    class: "serif",
    scripts: [],
    files: cjk("Serif", 0),
    builtin: TIMES,
    web: false,
  },
  {
    id: "helvetica",
    label: "Helvetica",
    class: "sans",
    scripts: [],
    files: { regular: { file: "" } },
    builtin: HELV,
    web: false,
  },
  {
    id: "times",
    label: "Times",
    class: "serif",
    scripts: [],
    files: { regular: { file: "" } },
    builtin: TIMES,
    web: false,
  },
  {
    id: "courier",
    label: "Courier",
    class: "mono",
    scripts: [],
    files: { regular: { file: "" } },
    builtin: COUR,
    web: false,
  },
];

export const DEFAULT_PDF_EDITOR_FONT = "noto-sans";

export function findPdfEditorFont(id: string): PdfEditorFont | undefined {
  return PDF_EDITOR_FONTS.find((f) => f.id === id);
}

export function styleKey(bold: boolean, italic: boolean): FontStyleKey {
  if (bold && italic) return "boldItalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "regular";
}

/** File for a style, falling back bold-italic -> bold -> regular. Empty file means builtin only. */
export function resolveFontStyle(font: PdfEditorFont, key: FontStyleKey): FontFile {
  return (
    font.files[key] ?? (key === "boldItalic" ? font.files.bold : undefined) ?? font.files.regular
  );
}
