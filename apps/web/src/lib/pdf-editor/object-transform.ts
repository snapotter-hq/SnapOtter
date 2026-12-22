import type { EditObject, Point, Rect } from "@snapotter/shared";
import { rectCenter, rotatePoint } from "./hit-test";

/*
 * Pure geometry edits on objects in U-space: move, resize, rotate, and the
 * mapping between displayed directions and U-space for rotated pages.
 */

export type RotateMode = "none" | "free" | "quarter";

export interface ObjectCaps {
  selectable: boolean;
  movable: boolean;
  /** Resize handles; rect objects resize their box, the rest scale their points. */
  resizable: boolean;
  rotate: RotateMode;
}

/** Smallest box side a resize leaves, in points. */
export const MIN_OBJECT_SIZE = 4;

const FIXED: ObjectCaps = { selectable: true, movable: false, resizable: false, rotate: "none" };
const MOVE_ONLY: ObjectCaps = { selectable: true, movable: true, resizable: false, rotate: "none" };
const BOX: ObjectCaps = { selectable: true, movable: true, resizable: true, rotate: "none" };
const HIDDEN: ObjectCaps = { selectable: false, movable: false, resizable: false, rotate: "none" };

export function objectCaps(object: EditObject): ObjectCaps {
  switch (object.type) {
    case "textBox":
    case "image":
      return { ...BOX, rotate: "free" };
    case "stamp":
      return { ...BOX, rotate: "quarter" };
    // A span edit is anchored to the original glyphs; the edit-text tool owns it.
    case "textEdit":
      return FIXED;
    case "note":
    case "markup":
      return MOVE_ONLY;
    // An existing annotation shown from its appearance moves and resizes by its rect.
    case "annotPatch":
      return object.rect ? BOX : HIDDEN;
    case "annotDelete":
    case "widgetDelete":
      return HIDDEN;
    // Fields are picked and moved by the form-fields tool, not the select tool,
    // which leaves pointer input on a field to the field (form-layer.tsx).
    case "formField":
      return HIDDEN;
    default:
      return BOX;
  }
}

type RectObject = Extract<EditObject, { rect: Rect }>;

/** Objects whose geometry is one box (some also turn about its centre). */
export function isRectObject(object: EditObject): object is RectObject {
  return "rect" in object && object.type !== "annotPatch";
}

export function objectRotation(object: EditObject): number {
  return "rotation" in object ? object.rotation : 0;
}

function movePoint(p: Point, dx: number, dy: number): Point {
  return { x: p.x + dx, y: p.y + dy };
}

function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy };
}

/** Map every point of an object's geometry; boxes map their corners and are re-normalised. */
function mapGeometry(object: EditObject, f: (p: Point) => Point): EditObject {
  const mapRect = (r: Rect): Rect => {
    const a = f({ x: r.x0, y: r.y0 });
    const b = f({ x: r.x1, y: r.y1 });
    return {
      x0: Math.min(a.x, b.x),
      y0: Math.min(a.y, b.y),
      x1: Math.max(a.x, b.x),
      y1: Math.max(a.y, b.y),
    };
  };
  switch (object.type) {
    case "textEdit":
      return { ...object, bbox: mapRect(object.bbox), origin: f(object.origin) };
    case "note":
      return { ...object, point: f(object.point) };
    case "ink":
      return { ...object, strokes: object.strokes.map((s) => s.map(f)) };
    case "measure":
      return { ...object, points: object.points.map(f) };
    case "markup":
      return {
        ...object,
        quads: object.quads.map((q) => [f(q[0]), f(q[1]), f(q[2]), f(q[3])]),
      };
    case "redaction":
      return { ...object, rects: object.rects.map(mapRect) };
    case "shape":
      if (object.shape === "rect" || object.shape === "ellipse") {
        return { ...object, rect: mapRect(object.rect) };
      }
      return { ...object, points: object.points.map(f) };
    case "annotPatch":
      return object.rect ? { ...object, rect: mapRect(object.rect) } : object;
    case "annotDelete":
    case "widgetDelete":
      return object;
    default:
      return { ...object, rect: mapRect(object.rect) };
  }
}

export function translateObject(object: EditObject, dx: number, dy: number): EditObject {
  if (dx === 0 && dy === 0) return object;
  if (isRectObject(object)) return { ...object, rect: moveRect(object.rect, dx, dy) } as EditObject;
  return mapGeometry(object, (p) => movePoint(p, dx, dy));
}

/**
 * Scale an object about `anchor`. A turned box keeps its angle: its centre
 * moves with the scale and its sides take the factors of the axes they lie
 * along (swapped for a quarter turn). Stroke widths stay as they are.
 */
export function scaleObject(object: EditObject, anchor: Point, sx: number, sy: number): EditObject {
  const f = (p: Point): Point => ({
    x: anchor.x + (p.x - anchor.x) * sx,
    y: anchor.y + (p.y - anchor.y) * sy,
  });
  const rotation = objectRotation(object);
  if (isRectObject(object) && rotation % 180 !== 0) {
    const c = f(rectCenter(object.rect));
    const turn = normalizeDegrees(rotation);
    const quarter = turn === 90 || turn === 270;
    const w = (object.rect.x1 - object.rect.x0) * (quarter ? sy : sx);
    const h = (object.rect.y1 - object.rect.y0) * (quarter ? sx : sy);
    return {
      ...object,
      rect: { x0: c.x - w / 2, y0: c.y - h / 2, x1: c.x + w / 2, y1: c.y + h / 2 },
    } as EditObject;
  }
  return mapGeometry(object, f);
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Which side each handle drags: -1 the low edge, 1 the high edge, 0 neither. */
export const HANDLE_DIRECTION: Record<Handle, { hx: -1 | 0 | 1; hy: -1 | 0 | 1 }> = {
  nw: { hx: -1, hy: -1 },
  n: { hx: 0, hy: -1 },
  ne: { hx: 1, hy: -1 },
  e: { hx: 1, hy: 0 },
  se: { hx: 1, hy: 1 },
  s: { hx: 0, hy: 1 },
  sw: { hx: -1, hy: 1 },
  w: { hx: -1, hy: 0 },
};

/** A handle's position on a box in the box's own frame (before rotation). */
export function handlePoint(r: Rect, handle: Handle): Point {
  const { hx, hy } = HANDLE_DIRECTION[handle];
  const c = rectCenter(r);
  return {
    x: c.x + (hx * (r.x1 - r.x0)) / 2,
    y: c.y + (hy * (r.y1 - r.y0)) / 2,
  };
}

export interface ResizeOptions {
  keepAspect?: boolean;
  minSize?: number;
}

/**
 * Drag one handle of a box turned `rotation` degrees about its centre to the
 * U-space point `p`; the opposite side or corner stays put. Returns the new
 * unturned box (the rotation is unchanged). The box never flips: a side
 * dragged past its opposite stops at the minimum size.
 */
export function resizeRect(
  r: Rect,
  rotation: number,
  handle: Handle,
  p: Point,
  options: ResizeOptions = {},
): Rect {
  const min = options.minSize ?? MIN_OBJECT_SIZE;
  const { hx, hy } = HANDLE_DIRECTION[handle];
  const c = rectCenter(r);
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  // The pointer in the box's frame, relative to its centre.
  const local = rotatePoint(p, c, -rotation);
  const qx = local.x - c.x;
  const qy = local.y - c.y;
  // Fixed side or corner, relative to the centre.
  const ax = (-hx * w) / 2;
  const ay = (-hy * h) / 2;
  let nw = hx === 0 ? w : Math.max(min, hx * (qx - ax));
  let nh = hy === 0 ? h : Math.max(min, hy * (qy - ay));
  if (options.keepAspect && w > 0 && h > 0) {
    const s =
      hx === 0 ? nh / h : hy === 0 ? nw / w : Math.max(nw / w, nh / h, min / Math.min(w, h));
    nw = Math.max(min, w * s);
    nh = Math.max(min, h * s);
  }
  // New centre in the box's frame: the fixed side plus half the new size.
  const cx = hx === 0 ? 0 : ax + (hx * nw) / 2;
  const cy = hy === 0 ? 0 : ay + (hy * nh) / 2;
  const centre = rotatePoint({ x: c.x + cx, y: c.y + cy }, c, rotation);
  return {
    x0: centre.x - nw / 2,
    y0: centre.y - nh / 2,
    x1: centre.x + nw / 2,
    y1: centre.y + nh / 2,
  };
}

/** Normalise degrees into [0, 360). */
export function normalizeDegrees(degrees: number): number {
  const d = degrees % 360;
  const n = d < 0 ? d + 360 : d;
  return Math.abs(n - 360) < 1e-9 ? 0 : n;
}

/** Angle of `p` about `c` in degrees, clockwise from +x (y down). */
export function angleAbout(c: Point, p: Point): number {
  return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
}

/**
 * The rotation after dragging the rotate handle from `start` to `p` around
 * `c`. `step` rounds to multiples (15 with Shift, 90 for quarter-turn types);
 * free rotation still clicks onto a quarter turn within 3 degrees.
 */
export function rotationFromDrag(
  c: Point,
  start: Point,
  p: Point,
  startRotation: number,
  step: number | null,
): number {
  const raw = startRotation + angleAbout(c, p) - angleAbout(c, start);
  if (step) return normalizeDegrees(Math.round(raw / step) * step);
  const quarter = Math.round(raw / 90) * 90;
  return normalizeDegrees(Math.abs(raw - quarter) <= 3 ? quarter : Math.round(raw * 10) / 10);
}

/**
 * Linear map from U-space to the page as displayed at `rotation` (scale 1):
 * the page turns clockwise, so +x in U points down at 90 degrees.
 */
export function displayLinear(rotation: 0 | 90 | 180 | 270): [number, number, number, number] {
  switch (rotation) {
    case 90:
      return [0, 1, -1, 0];
    case 180:
      return [-1, 0, 0, -1];
    case 270:
      return [0, -1, 1, 0];
    default:
      return [1, 0, 0, 1];
  }
}

/** [a, b, c, d] applied as x' = a x + c y, y' = b x + d y (the Matrix convention). */
function applyLinear(m: [number, number, number, number], p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y };
}

export function uToDisplay(p: Point, rotation: 0 | 90 | 180 | 270): Point {
  return applyLinear(displayLinear(rotation), p);
}

/** A displayed offset (points, right and down as the user sees them) in U-space. */
export function displayDeltaToU(dx: number, dy: number, rotation: 0 | 90 | 180 | 270): Point {
  // The maps are rotations, so the inverse is the transpose.
  const [a, b, c, d] = displayLinear(rotation);
  return { x: a * dx + b * dy, y: c * dx + d * dy };
}

/** A U-space box as it sits on the displayed page (an axis-aligned box again). */
export function rectToDisplay(r: Rect, rotation: 0 | 90 | 180 | 270): Rect {
  const a = uToDisplay({ x: r.x0, y: r.y0 }, rotation);
  const b = uToDisplay({ x: r.x1, y: r.y1 }, rotation);
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}

/**
 * Shrink `r` uniformly about `anchor` (the side or corner a resize keeps
 * fixed) until it fits `page`, so an aspect-locked resize stops at the page
 * edge with its proportions intact.
 */
export function clampScaledRect(r: Rect, anchor: Point, page: Rect): Rect {
  let k = 1;
  const limit = (edge: number, a: number, bound: number, outward: boolean) => {
    const beyond = outward ? edge > bound : edge < bound;
    if (beyond && edge !== a) k = Math.min(k, (bound - a) / (edge - a));
  };
  limit(r.x1, anchor.x, page.x1, true);
  limit(r.x0, anchor.x, page.x0, false);
  limit(r.y1, anchor.y, page.y1, true);
  limit(r.y0, anchor.y, page.y0, false);
  if (k >= 1) return r;
  k = Math.max(0, k);
  return {
    x0: anchor.x + (r.x0 - anchor.x) * k,
    y0: anchor.y + (r.y0 - anchor.y) * k,
    x1: anchor.x + (r.x1 - anchor.x) * k,
    y1: anchor.y + (r.y1 - anchor.y) * k,
  };
}

/** The point a resize from `handle` keeps fixed on the unturned box `r`. */
export function resizeAnchor(r: Rect, handle: Handle): Point {
  const { hx, hy } = HANDLE_DIRECTION[handle];
  const c = rectCenter(r);
  return {
    x: hx > 0 ? r.x0 : hx < 0 ? r.x1 : c.x,
    y: hy > 0 ? r.y0 : hy < 0 ? r.y1 : c.y,
  };
}
