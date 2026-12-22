import type { EditObject, Point, Quad, Rect } from "@snapotter/shared";

/*
 * Object geometry for hit testing, bounds and marquee selection, all in
 * U-space (PDF points, y down, unrotated crop box). Pure: callers convert a
 * screen tolerance to U-space with `tolerance(px, scale)`.
 *
 * Every object type maps to one HitShape, so later code that hit-tests other
 * things (existing annotations from inspect, eraser strokes) can build a shape
 * and reuse the same tests.
 */

/** PyMuPDF draws a sticky note as a 16 x 16 pt icon with its top-left at the point. */
export const NOTE_ICON_SIZE = 16;
/** Screen pixels a pointer may miss a thin stroke by and still hit it. */
export const HIT_TOLERANCE_PX = 4;
/** The same for a finger on a coarse pointer. */
export const HIT_TOLERANCE_COARSE_PX = 12;

export type HitShape =
  /** A box turned `rotation` degrees clockwise about its centre. */
  | { kind: "rect"; rect: Rect; rotation: number }
  /** Several boxes that act as one (redaction areas). */
  | { kind: "rects"; rects: Rect[] }
  /** One line through the points; `closed` joins the last point to the first and fills. */
  | { kind: "path"; points: Point[]; closed: boolean; width: number }
  /** Separate freehand strokes. */
  | { kind: "strokes"; strokes: Point[][]; width: number }
  /** Text markup quads, PyMuPDF order: UL, UR, LL, LR. */
  | { kind: "quads"; quads: Quad[] };

export function tolerance(px: number, scale: number): number {
  return scale > 0 ? px / scale : px;
}

export function rectCenter(r: Rect): Point {
  return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
}

/** Rotate `p` clockwise (y down) by `degrees` about `c`. */
export function rotatePoint(p: Point, c: Point, degrees: number): Point {
  if (degrees % 360 === 0) return p;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

/** Corners of a turned box, clockwise from its own top-left. */
export function rotatedCorners(r: Rect, rotation: number): [Point, Point, Point, Point] {
  const c = rectCenter(r);
  return [
    rotatePoint({ x: r.x0, y: r.y0 }, c, rotation),
    rotatePoint({ x: r.x1, y: r.y0 }, c, rotation),
    rotatePoint({ x: r.x1, y: r.y1 }, c, rotation),
    rotatePoint({ x: r.x0, y: r.y1 }, c, rotation),
  ];
}

function boundsOfPoints(points: readonly Point[], pad = 0): Rect | null {
  if (points.length === 0) return null;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  return rects.reduce((a, b) => ({
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }));
}

/** Quad corners in drawing order (UL, UR, LR, LL), for polygons and outlines. */
export function quadOutline(q: Quad): Point[] {
  return [q[0], q[1], q[3], q[2]];
}

/** The hit shape of an object, or null for types that never show on a page. */
export function objectShape(object: EditObject): HitShape | null {
  switch (object.type) {
    case "textBox":
    case "image":
    case "stamp":
      return { kind: "rect", rect: object.rect, rotation: object.rotation };
    case "whiteout":
    case "link":
    case "formField":
      return { kind: "rect", rect: object.rect, rotation: 0 };
    case "textEdit":
      return { kind: "rect", rect: object.bbox, rotation: 0 };
    case "note":
      return {
        kind: "rect",
        rect: {
          x0: object.point.x,
          y0: object.point.y,
          x1: object.point.x + NOTE_ICON_SIZE,
          y1: object.point.y + NOTE_ICON_SIZE,
        },
        rotation: 0,
      };
    case "redaction":
      return { kind: "rects", rects: object.rects };
    case "markup":
      return { kind: "quads", quads: object.quads };
    case "ink":
      return { kind: "strokes", strokes: object.strokes, width: object.width };
    case "measure":
      return {
        kind: "path",
        points: object.points,
        closed: object.kind === "area" || (object.kind === "perimeter" && object.points.length > 2),
        width: object.width,
      };
    case "shape":
      if (object.shape === "rect" || object.shape === "ellipse") {
        return { kind: "rect", rect: object.rect, rotation: 0 };
      }
      return {
        kind: "path",
        points: object.points,
        closed: object.shape === "polygon" || object.shape === "cloud",
        width: object.width,
      };
    case "annotPatch":
      // An existing annotation drawn from its appearance (existing-annots.ts).
      return object.rect ? { kind: "rect", rect: object.rect, rotation: 0 } : null;
    case "annotDelete":
    case "widgetDelete":
      return null;
  }
}

/** Axis-aligned bounds of a shape, strokes included. */
export function shapeBounds(shape: HitShape): Rect | null {
  switch (shape.kind) {
    case "rect":
      return boundsOfPoints(rotatedCorners(shape.rect, shape.rotation));
    case "rects":
      return unionRects(shape.rects);
    case "path":
      return boundsOfPoints(shape.points, shape.width / 2);
    case "strokes":
      return boundsOfPoints(shape.strokes.flat(), shape.width / 2);
    case "quads":
      return boundsOfPoints(shape.quads.flat());
  }
}

export function objectBounds(object: EditObject): Rect | null {
  const shape = objectShape(object);
  return shape ? shapeBounds(shape) : null;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy));
}

function distanceToPolyline(p: Point, points: readonly Point[], closed: boolean): number {
  if (points.length === 1) return Math.hypot(p.x - points[0].x, p.y - points[0].y);
  let best = Number.POSITIVE_INFINITY;
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const d = distanceToSegment(p, points[i], points[(i + 1) % points.length]);
    if (d < best) best = d;
  }
  return best;
}

/** Even-odd point in polygon. */
function insidePolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function insideRect(p: Point, r: Rect, pad: number): boolean {
  return p.x >= r.x0 - pad && p.x <= r.x1 + pad && p.y >= r.y0 - pad && p.y <= r.y1 + pad;
}

/** Whether `p` hits the shape, allowing `tol` U-space units of slack around it. */
export function hitShape(shape: HitShape, p: Point, tol: number): boolean {
  switch (shape.kind) {
    case "rect": {
      // Turn the point into the box's own frame instead of turning the box.
      const local = rotatePoint(p, rectCenter(shape.rect), -shape.rotation);
      return insideRect(local, shape.rect, tol);
    }
    case "rects":
      return shape.rects.some((r) => insideRect(p, r, tol));
    case "path":
      if (shape.closed && shape.points.length > 2 && insidePolygon(p, shape.points)) return true;
      return distanceToPolyline(p, shape.points, shape.closed) <= tol + shape.width / 2;
    case "strokes":
      return shape.strokes.some(
        (stroke) => distanceToPolyline(p, stroke, false) <= tol + shape.width / 2,
      );
    case "quads":
      return shape.quads.some((q) => {
        const outline = quadOutline(q);
        return insidePolygon(p, outline) || distanceToPolyline(p, outline, true) <= tol;
      });
  }
}

export function hitObject(object: EditObject, p: Point, tol: number): boolean {
  const shape = objectShape(object);
  return shape !== null && hitShape(shape, p, tol);
}

/** The topmost object under `p`: later entries draw over earlier ones. */
export function topmostHit(
  objects: readonly EditObject[],
  p: Point,
  tol: number,
  accept: (object: EditObject) => boolean = () => true,
): EditObject | null {
  for (let i = objects.length - 1; i >= 0; i--) {
    const object = objects[i];
    if (accept(object) && hitObject(object, p, tol)) return object;
  }
  return null;
}

export type MarqueeMode = "intersect" | "contain";

/**
 * Objects a marquee picks, in z-order. "intersect" takes anything whose bounds
 * the marquee touches; "contain" only what lies wholly inside it.
 */
export function marqueeSelect(
  objects: readonly EditObject[],
  marquee: Rect,
  mode: MarqueeMode = "intersect",
  accept: (object: EditObject) => boolean = () => true,
): EditObject[] {
  return objects.filter((object) => {
    if (!accept(object)) return false;
    const b = objectBounds(object);
    if (!b) return false;
    if (mode === "contain") {
      return b.x0 >= marquee.x0 && b.y0 >= marquee.y0 && b.x1 <= marquee.x1 && b.y1 <= marquee.y1;
    }
    return b.x0 <= marquee.x1 && marquee.x0 <= b.x1 && b.y0 <= marquee.y1 && marquee.y0 <= b.y1;
  });
}
