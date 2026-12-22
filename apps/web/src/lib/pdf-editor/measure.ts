import type { MeasureKind, MeasureScale } from "@snapotter/shared";

export const MEASURE_KINDS: readonly MeasureKind[] = ["distance", "perimeter", "area"];
export const MEASURE_KIND_OPTION = "measureKind";
export const MEASURE_STYLE_OPTION = "measureStyle";
export const MEASURE_UNITS = [
  "mm",
  "cm",
  "m",
  "in",
  "ft",
] as const satisfies readonly MeasureScale["unit"][];
export const MEASURE_COLOR_PRESETS = ["#e11d48", "#2563eb", "#16a34a", "#000000", "#ea580c"];

export interface MeasureStyle {
  color: string;
  width: number;
}

export function measureKind(toolOptions: Readonly<Record<string, unknown>>): MeasureKind {
  const saved = toolOptions[MEASURE_KIND_OPTION];
  return (MEASURE_KINDS as readonly unknown[]).includes(saved)
    ? (saved as MeasureKind)
    : "distance";
}

export function measureStyle(toolOptions: Readonly<Record<string, unknown>>): MeasureStyle {
  const saved = toolOptions[MEASURE_STYLE_OPTION] as Partial<MeasureStyle> | undefined;
  return { color: "#e11d48", width: 1.5, ...saved };
}

/** Points per unit of a page length, for typing the length measured on the page. */
export const PAGE_LENGTH_UNITS = {
  pt: 1,
  mm: 72 / 25.4,
  cm: 72 / 2.54,
  in: 72,
} as const;
export type PageLengthUnit = keyof typeof PAGE_LENGTH_UNITS;

/** The scale that `pageLength` (in `pageUnit`) on the page stands for `real` of `unit` in the world. */
export function scaleFromRatio(
  pageLength: number,
  pageUnit: PageLengthUnit,
  real: number,
  unit: MeasureScale["unit"],
): MeasureScale | null {
  const pdfPoints = pageLength * PAGE_LENGTH_UNITS[pageUnit];
  if (!(pdfPoints > 0) || !(real > 0) || !Number.isFinite(pdfPoints) || !Number.isFinite(real)) {
    return null;
  }
  return { pdfPoints, value: real, unit };
}
