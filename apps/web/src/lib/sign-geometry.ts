export interface RectPx {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface NormRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Convert a pixel rect (top-left origin) to page fractions (0..1). */
export function toNormalizedRect(rect: RectPx, renderW: number, renderH: number): NormRect {
  return {
    x: rect.x / renderW,
    y: rect.y / renderH,
    w: rect.w / renderW,
    h: rect.h / renderH,
  };
}

export interface PointPx {
  x: number;
  y: number;
}

/** The fields Konva's click/tap handlers borrow from a DOM mouse or touch event. */
export interface PointerEventLike {
  clientX?: number;
  clientY?: number;
  changedTouches?: ArrayLike<{ clientX: number; clientY: number }> | null;
  touches?: ArrayLike<{ clientX: number; clientY: number }> | null;
}

/**
 * Client coordinates of a Konva click/tap gesture. A touch ends as a TouchEvent,
 * whose position lives on `changedTouches` (the finger that lifted), and a mouse
 * as a MouseEvent with `clientX`/`clientY`. Returns null when neither is there.
 */
export function eventClientPoint(evt: PointerEventLike): PointPx | null {
  const touch = evt.changedTouches?.[0] ?? evt.touches?.[0];
  if (touch) return { x: touch.clientX, y: touch.clientY };
  if (typeof evt.clientX === "number" && typeof evt.clientY === "number") {
    return { x: evt.clientX, y: evt.clientY };
  }
  return null;
}

/**
 * Whether a pointer that went down at `start` and ended at `end` was a tap
 * rather than a pan. Konva fires `tap`/`click` on touchend even after the page
 * scrolled under the finger, because it only tracks its own drags (#2250), so
 * the caller has to measure the movement itself. A missing start point keeps
 * the old behaviour: treat the gesture as a tap.
 */
export function isTapGesture(start: PointPx | null, end: PointPx | null, slopPx: number): boolean {
  if (!start || !end) return true;
  return Math.hypot(end.x - start.x, end.y - start.y) <= slopPx;
}

/** Axis-aligned bounding box of a w×h rect rotated by `deg` degrees. */
export function rotatedBoundingBox(w: number, h: number, deg: number): { w: number; h: number } {
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  return { w: w * c + h * s, h: w * s + h * c };
}
