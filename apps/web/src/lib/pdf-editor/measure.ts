import type { MeasureKind, MeasureScale, Point } from "@snapotter/shared";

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

/** The saved appearance's label: Helvetica, 10 pt, black (pdfedit_annots.LABEL_SIZE). */
export const MEASURE_LABEL_SIZE = 10;
const LABEL_GAP = 3;
/** Distance from a two point measure's line to its caption's baseline, past half the stroke. */
const CAPTION_GAP = 2;

export interface MeasureLabelLayout {
  /** Baseline centre of the label, in U-space. */
  x: number;
  y: number;
  /** Degrees to turn the text about that point (a caption runs along its line). */
  angle: number;
  /** The points in the order the server stores them (a two point line, left to right). */
  ordered: Point[];
  /** A two point line is a Line annotation: butt ticks at both ends. */
  ticks: boolean;
}

function areaCentroid(points: readonly Point[]): Point {
  let twice = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const cross = p.x * q.y - q.x * p.y;
    twice += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  if (Math.abs(twice) < 1e-9) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    return {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    };
  }
  return { x: cx / (3 * twice), y: cy / (3 * twice) };
}

/**
 * Where the saved file puts a measurement's label (pdfedit_annots._label_spot
 * and the Line caption): a two point line has its caption above it, running
 * left to right (bottom to top when vertical); an area has it at the centroid;
 * other figures at the middle of the last segment (the longest, for a distance).
 */
export function measureLabelLayout(
  kind: MeasureKind,
  points: readonly Point[],
  strokeWidth: number,
): MeasureLabelLayout {
  if (kind !== "area" && points.length === 2) {
    const [a, b] = points;
    const forward = a.x < b.x || (a.x === b.x && a.y > b.y);
    const [from, to] = forward ? [a, b] : [b, a];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    // The side that is up when the line runs left to right.
    const lift = CAPTION_GAP + strokeWidth / 2;
    return {
      x: (from.x + to.x) / 2 + (dy / length) * lift,
      y: (from.y + to.y) / 2 - (dx / length) * lift,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      ordered: [from, to],
      ticks: true,
    };
  }
  if (kind === "area" && points.length >= 3) {
    const c = areaCentroid(points);
    return {
      x: c.x,
      y: c.y + MEASURE_LABEL_SIZE / 3,
      angle: 0,
      ordered: [...points],
      ticks: false,
    };
  }
  let segments = points.slice(1).map((to, i) => [points[i], to] as const);
  if (kind === "distance" && segments.length > 0) {
    segments = [
      segments.reduce((best, s) =>
        Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) >
        Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y)
          ? s
          : best,
      ),
    ];
  }
  const last = segments[segments.length - 1] ?? [points[0], points[0]];
  return {
    x: (last[0].x + last[1].x) / 2,
    y: (last[0].y + last[1].y) / 2 - LABEL_GAP,
    angle: 0,
    ordered: [...points],
    ticks: false,
  };
}
