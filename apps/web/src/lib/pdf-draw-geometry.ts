import type { NormRect } from "@/lib/sign-geometry";

/** Smallest box a drag may leave behind, as a page fraction. */
export const MIN_BOX = 0.01;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The rect spanned by a drag from `start` to `end` (page fractions, any direction), kept on the page. */
export function rectFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
): NormRect {
  const x0 = clamp(Math.min(start.x, end.x), 0, 1);
  const y0 = clamp(Math.min(start.y, end.y), 0, 1);
  const x1 = clamp(Math.max(start.x, end.x), 0, 1);
  const y1 = clamp(Math.max(start.y, end.y), 0, 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** `rect` moved by (dx, dy), pinned inside the page. */
export function moveRect(rect: NormRect, dx: number, dy: number): NormRect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, 1 - rect.w),
    y: clamp(rect.y + dy, 0, 1 - rect.h),
  };
}

/** `rect` with its bottom-right corner moved by (dx, dy), kept on the page and at least MIN_BOX. */
export function resizeRect(rect: NormRect, dx: number, dy: number): NormRect {
  return {
    ...rect,
    w: clamp(rect.w + dx, MIN_BOX, 1 - rect.x),
    h: clamp(rect.h + dy, MIN_BOX, 1 - rect.y),
  };
}

/** A pointer position as page fractions of the element it is measured against. */
export function pointToFraction(
  clientX: number,
  clientY: number,
  bounds: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  if (bounds.width <= 0 || bounds.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp((clientX - bounds.left) / bounds.width, 0, 1),
    y: clamp((clientY - bounds.top) / bounds.height, 0, 1),
  };
}
