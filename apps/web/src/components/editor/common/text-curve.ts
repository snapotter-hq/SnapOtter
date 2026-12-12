// apps/web/src/components/editor/common/text-curve.ts

import type { TextCurve } from "@/types/editor";

/**
 * SVG path geometry for curved text (Konva TextPath draws glyphs along `data`).
 *
 * Angles are degrees in screen space: 0 points right, 90 points down. The arc
 * always sits on a circle of `radius` pixels, and the path is traversed left to
 * right so the text reads forwards.
 *
 * `up` runs over the top of the circle (the badge-heading case). `down` runs
 * under the bottom; the glyphs end up upright with their tops toward the
 * center, which is the case naive implementations flip upside down.
 *
 * The path is anchored at the arc's start point, so a text object's x/y stays
 * the place where its first glyph sits. `startOffset` moves that first glyph
 * along the arc without moving the object.
 */

export const DEFAULT_TEXT_CURVE: TextCurve = {
  radius: 200,
  angle: 180,
  direction: "up",
  startOffset: 0,
};

const MIN_RADIUS = 10;
const MAX_RADIUS = 100_000;
const MIN_ANGLE = 1;
const MAX_ANGLE = 360;
// A single SVG arc segment can't close the full circle (start and end points
// coincide), so a tiny gap keeps the path drawable.
const MAX_SWEEP = 359.9;

export interface TextCurvePath {
  /** SVG path data in object-local coordinates; the arc's start is 0,0. */
  data: string;
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Round to three decimals and drop trailing zeros, so path strings compare equal. */
function coord(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function sanitize(curve: TextCurve): Required<TextCurve> {
  return {
    radius: clamp(finiteOr(curve.radius, DEFAULT_TEXT_CURVE.radius), MIN_RADIUS, MAX_RADIUS),
    angle: clamp(finiteOr(curve.angle, DEFAULT_TEXT_CURVE.angle), MIN_ANGLE, MAX_ANGLE),
    direction: curve.direction === "down" ? "down" : "up",
    startOffset: Math.max(0, finiteOr(curve.startOffset, 0)),
  };
}

interface ArcAngles {
  /** Where the path begins, in degrees. Offset extends it behind this. */
  anchor: number;
  start: number;
  end: number;
  sweepFlag: 0 | 1;
}

/**
 * The start and end angles of the arc, plus the SVG sweep flag, for a sanitized
 * curve. `startOffset` extends the path behind the anchor, so the first glyph
 * lands that many pixels along the arc while the anchor stays put.
 */
function arcAngles(curve: Required<TextCurve>): ArcAngles {
  const half = curve.angle / 2;
  const offsetDegrees = (curve.startOffset / curve.radius) * (180 / Math.PI);

  if (curve.direction === "up") {
    // Left end to right end over the top: angles increase through 270.
    const anchor = 270 - half;
    const end = 270 + half;
    const start = Math.max(anchor - offsetDegrees, end - MAX_SWEEP);
    return { anchor, start, end, sweepFlag: 1 };
  }

  // Right end to left end under the bottom, traversed from left to right:
  // angles decrease through 90, which keeps the glyphs upright.
  const anchor = 90 + half;
  const end = 90 - half;
  const start = Math.min(anchor + offsetDegrees, end + MAX_SWEEP);
  return { anchor, start, end, sweepFlag: 0 };
}

function pointOnCircle(radius: number, degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  return { x: radius * Math.cos(radians), y: radius * Math.sin(radians) };
}

/**
 * Bounding box of the arc itself, before any glyph height. The extreme points
 * are the two ends plus whichever axis crossings (0, 90, 180, 270 degrees) the
 * arc passes through.
 */
function arcBounds(
  radius: number,
  start: number,
  end: number,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const points = [pointOnCircle(radius, start), pointOnCircle(radius, end)];
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  for (let axis = Math.ceil(low / 90) * 90; axis <= high; axis += 90) {
    points.push(pointOnCircle(radius, axis));
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Path data for a curved text object, in coordinates relative to the arc's
 * start point so the object's x/y is where its first glyph sits.
 */
export function textCurvePath(curve: TextCurve): TextCurvePath {
  const safe = sanitize(curve);
  const { anchor, start, end, sweepFlag } = arcAngles(safe);
  const anchorPoint = pointOnCircle(safe.radius, anchor);
  const startPoint = pointOnCircle(safe.radius, start);
  const endPoint = pointOnCircle(safe.radius, end);
  const bounds = arcBounds(safe.radius, start, end);
  const largeArc = Math.abs(end - start) > 180 ? 1 : 0;

  const local = (point: { x: number; y: number }) => ({
    x: point.x - anchorPoint.x,
    y: point.y - anchorPoint.y,
  });
  const localStart = local(startPoint);
  const localEnd = local(endPoint);

  const data = [
    `M ${coord(localStart.x)} ${coord(localStart.y)}`,
    `A ${coord(safe.radius)} ${coord(safe.radius)} 0 ${largeArc} ${sweepFlag}`,
    `${coord(localEnd.x)} ${coord(localEnd.y)}`,
  ].join(" ");

  return {
    data,
    width: round(bounds.maxX - bounds.minX),
    height: round(bounds.maxY - bounds.minY),
  };
}
