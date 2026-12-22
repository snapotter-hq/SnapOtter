import type { z } from "zod";
import type { Matrix } from "./inspect-types.js";
import type { measureScaleSchema, Point, Quad, Rect } from "./ops.js";

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a, b, c, d, e, f] = m1;
  const [A, B, C, D, E, F] = m2;
  return [
    a * A + b * C,
    a * B + b * D,
    c * A + d * C,
    c * B + d * D,
    e * A + f * C + E,
    e * B + f * D + F,
  ];
}

export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (det === 0) throw new Error("singular matrix");
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** U-space -> pdf.js viewport pixels. `pageTransform` maps PDF user space to U-space. */
export function uToViewportMatrix(pageTransform: Matrix, viewportTransform: Matrix): Matrix {
  return multiply(invert(pageTransform), viewportTransform);
}

export function viewportToUMatrix(pageTransform: Matrix, viewportTransform: Matrix): Matrix {
  return invert(uToViewportMatrix(pageTransform, viewportTransform));
}

export function rectToViewport(m: Matrix, r: Rect): Rect {
  const pts = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x0, y: r.y1 },
    { x: r.x1, y: r.y1 },
  ].map((p) => applyMatrix(m, p));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}

export function quadFromRect(r: Rect): Quad {
  return [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x0, y: r.y1 },
    { x: r.x1, y: r.y1 },
  ];
}

export function uprightRotation(pageRotate: number): number {
  return (360 - (((pageRotate % 360) + 360) % 360)) % 360;
}

export function clampRectToPage(r: Rect, page: Rect): Rect {
  const w = Math.min(r.x1 - r.x0, page.x1 - page.x0);
  const h = Math.min(r.y1 - r.y0, page.y1 - page.y0);
  const x0 = Math.min(Math.max(r.x0, page.x0), page.x1 - w);
  const y0 = Math.min(Math.max(r.y0, page.y0), page.y1 - h);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export type MeasureScale = z.infer<typeof measureScaleSchema>;

export function measureLength(points: Point[], scale: MeasureScale, closed = false): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  if (closed && points.length > 2) total += distance(points[points.length - 1], points[0]);
  return (total / scale.pdfPoints) * scale.value;
}

export function measureArea(points: Point[], scale: MeasureScale): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    twice += p.x * q.y - q.x * p.y;
  }
  const ratio = scale.value / scale.pdfPoints;
  return (Math.abs(twice) / 2) * ratio * ratio;
}

export type MeasureKind = "distance" | "perimeter" | "area";

/**
 * Two decimals, rounding an exact tie to even like Python's format(): the
 * server writes the same string into the annotation (pdfedit_annots.measure_label).
 * Only values of the form odd/8 are exact ties in binary; every other value
 * rounds the same way in toFixed and in Python.
 */
function twoDecimals(value: number): string {
  const eighths = value * 8;
  if (Number.isInteger(eighths) && eighths % 2 !== 0) {
    const hundredths = value * 100;
    const even = Math.floor(hundredths) % 2 === 0 ? Math.floor(hundredths) : Math.ceil(hundredths);
    return (even / 100).toFixed(2);
  }
  return value.toFixed(2);
}

/** The label of a measurement, identical to the text the server stores in the annotation. */
export function formatMeasureLabel(
  kind: MeasureKind,
  points: Point[],
  scale: MeasureScale,
): string {
  if (kind === "area") return `${twoDecimals(measureArea(points, scale))} ${scale.unit}\u00b2`;
  const closed = kind === "perimeter" && points.length >= 3;
  return `${twoDecimals(measureLength(points, scale, closed))} ${scale.unit}`;
}

/**
 * Viewport transform that mirrors pdf.js PageViewport (userUnit 1, no extra offset, flipped y).
 * `viewBox` is the page's cropbox in PDF user space and `rotation` is the total displayed
 * rotation (the page /Rotate plus any view rotation).
 */
export function pdfjsViewportTransform(
  viewBox: [number, number, number, number],
  scale: number,
  rotation: number,
): Matrix {
  const centerX = (viewBox[2] + viewBox[0]) / 2;
  const centerY = (viewBox[3] + viewBox[1]) / 2;
  let rotateA: number;
  let rotateB: number;
  let rotateC: number;
  let rotateD: number;
  const r = ((rotation % 360) + 360) % 360;
  switch (r) {
    case 180:
      [rotateA, rotateB, rotateC, rotateD] = [-1, 0, 0, 1];
      break;
    case 90:
      [rotateA, rotateB, rotateC, rotateD] = [0, 1, 1, 0];
      break;
    case 270:
      [rotateA, rotateB, rotateC, rotateD] = [0, -1, -1, 0];
      break;
    case 0:
      [rotateA, rotateB, rotateC, rotateD] = [1, 0, 0, -1];
      break;
    default:
      throw new Error("pdfjsViewportTransform: rotation must be a multiple of 90 degrees.");
  }
  const offsetCanvasX =
    (rotateA === 0 ? Math.abs(centerY - viewBox[1]) : Math.abs(centerX - viewBox[0])) * scale;
  const offsetCanvasY =
    (rotateA === 0 ? Math.abs(centerX - viewBox[0]) : Math.abs(centerY - viewBox[1])) * scale;
  return [
    rotateA * scale,
    rotateB * scale,
    rotateC * scale,
    rotateD * scale,
    offsetCanvasX - rotateA * scale * centerX - rotateC * scale * centerY,
    offsetCanvasY - rotateB * scale * centerX - rotateD * scale * centerY,
  ];
}
