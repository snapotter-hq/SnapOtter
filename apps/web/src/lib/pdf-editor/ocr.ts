import type { InspectDocument } from "@snapotter/shared";

/**
 * Text-recognition languages the editor's OCR accepts, in menu order. Mirrors
 * SUPPORTED_LANGUAGES in packages/ai/python/doc_editor_ocr.py.
 */
export const OCR_LANGUAGES = ["eng", "deu", "fra", "spa", "chi_sim", "jpn"] as const;

export type OcrLanguage = (typeof OCR_LANGUAGES)[number];

const BY_LOCALE: Record<string, OcrLanguage> = {
  de: "deu",
  fr: "fra",
  es: "spa",
  "zh-CN": "chi_sim",
  ja: "jpn",
};

/** The language a scan most likely uses: the reader's own when OCR knows it, else English. */
export function defaultOcrLanguage(locale: string): OcrLanguage {
  return BY_LOCALE[locale] ?? BY_LOCALE[locale.split("-")[0]] ?? "eng";
}

/** The "make editable" prompt shows for a scanned document until dismissed. */
export function showOcrBanner(document: InspectDocument | null, dismissed: boolean): boolean {
  return Boolean(document?.flags.scanned) && !dismissed;
}

export type OcrRun =
  | { phase: "idle" }
  | { phase: "confirm" }
  /** `percent` is null until a queued job reports progress. */
  | { phase: "running"; percent: number | null }
  | { phase: "error"; message: string };
