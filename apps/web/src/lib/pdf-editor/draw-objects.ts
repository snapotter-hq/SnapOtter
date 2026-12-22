import {
  type EditObject,
  type MeasureKind,
  type MeasureScale,
  normalizeRect,
  type Point,
  type Rect,
} from "@snapotter/shared";
import { EMPTY_META } from "./comments";
import {
  constrainAngle,
  constrainSquare,
  type InkStyle,
  type ShapeKind,
  type ShapeStyle,
} from "./draw";
import { MIN_DRAG_PT } from "./placement";

/*
 * Builders for the objects the drawing tools make, pure so the tools stay thin
 * and the shapes they produce are unit-tested. Every annotation starts with an
 * empty comment that carries its creation time.
 */

export type InkObject = Extract<EditObject, { type: "ink" }>;
export type ShapeObject = Extract<EditObject, { type: "shape" }>;
export type StampObject = Extract<EditObject, { type: "stamp" }>;
export type MeasureObject = Extract<EditObject, { type: "measure" }>;

const meta = (now: Date) => ({ ...EMPTY_META, createdAt: now.toISOString() });

export function inkObject(
  id: string,
  pageId: string,
  strokes: Point[][],
  style: InkStyle,
  now = new Date(),
): InkObject {
  return {
    id,
    pageId,
    type: "ink",
    strokes,
    color: style.color,
    width: style.width,
    opacity: style.opacity,
    meta: meta(now),
  };
}

/** Whether a shape is two corner points (a box) rather than a path. */
export function isBoxShape(kind: ShapeKind): kind is "rect" | "ellipse" {
  return kind === "rect" || kind === "ellipse";
}

export function minPointsFor(kind: ShapeKind): number {
  return kind === "polygon" || kind === "cloud" ? 3 : 2;
}

export function maxPointsFor(kind: ShapeKind): number {
  return isBoxShape(kind) || kind === "line" || kind === "arrow" ? 2 : 1000;
}

/** Where Shift sends the pointer for a shape: a square box, or the nearest 45 degrees. */
export function constrainShapePoint(kind: ShapeKind, points: readonly Point[], p: Point): Point {
  if (points.length === 0) return p;
  if (isBoxShape(kind)) return constrainSquare(points[0], p);
  return constrainAngle(points[points.length - 1], p);
}

/** A shape from its points, or null while there are too few (or a box has no size). */
export function shapeObject(
  id: string,
  pageId: string,
  kind: ShapeKind,
  points: readonly Point[],
  style: ShapeStyle,
  now = new Date(),
): ShapeObject | null {
  if (points.length < minPointsFor(kind)) return null;
  const look = {
    color: style.color,
    fill: style.fill,
    width: style.width,
    dash: style.dash,
    opacity: style.opacity,
    meta: meta(now),
  };
  const base = { id, pageId, type: "shape" as const };
  if (kind === "rect" || kind === "ellipse") {
    const rect: Rect = normalizeRect(points[0], points[1]);
    if (rect.x1 - rect.x0 < MIN_DRAG_PT && rect.y1 - rect.y0 < MIN_DRAG_PT) return null;
    return { ...base, shape: kind, rect, ...look };
  }
  if (kind === "line" || kind === "arrow") {
    if (Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < MIN_DRAG_PT) return null;
    return { ...base, shape: kind, points: [points[0], points[1]], ...look };
  }
  return { ...base, shape: kind, points: [...points], ...look };
}

export function minMeasurePoints(kind: MeasureKind): number {
  return kind === "area" ? 3 : 2;
}

/** Where Shift sends the pointer for a measurement: the nearest 45 degrees from the last point. */
export function constrainMeasurePoint(points: readonly Point[], p: Point): Point {
  return points.length === 0 ? p : constrainAngle(points[points.length - 1], p);
}

export function measureObject(
  id: string,
  pageId: string,
  kind: MeasureKind,
  points: readonly Point[],
  scale: MeasureScale,
  look: { color: string; width: number },
  now = new Date(),
): MeasureObject | null {
  if (points.length < minMeasurePoints(kind)) return null;
  return {
    id,
    pageId,
    type: "measure",
    kind,
    points: [...points],
    scale,
    color: look.color,
    width: look.width,
    meta: meta(now),
  };
}

export function stampObject(
  id: string,
  pageId: string,
  box: { rect: Rect; rotation: number },
  stamp: StampObject["stamp"],
  now = new Date(),
): StampObject {
  return {
    id,
    pageId,
    type: "stamp",
    rect: box.rect,
    rotation: ((((Math.round(box.rotation / 90) * 90) % 360) + 360) %
      360) as StampObject["rotation"],
    stamp,
    meta: meta(now),
  };
}
