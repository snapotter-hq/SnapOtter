import type { Rect } from "@snapotter/shared";
import { clampScaledRect, HANDLE_DIRECTION, type Handle, resizeAnchor } from "./object-transform";

/** Screen pixels within which a dragged edge or centre clicks onto a target. */
export const SNAP_DISTANCE_PX = 4;

export interface SnapTargets {
  /** U-space x values (vertical guide lines). */
  xs: number[];
  /** U-space y values (horizontal guide lines). */
  ys: number[];
}

export interface SnapGuides {
  x: number | null;
  y: number | null;
}

/** Page edges and centre lines, plus the edges and centres of the other objects. */
export function snapTargets(page: Rect, others: readonly Rect[]): SnapTargets {
  const xs = [page.x0, (page.x0 + page.x1) / 2, page.x1];
  const ys = [page.y0, (page.y0 + page.y1) / 2, page.y1];
  for (const r of others) {
    xs.push(r.x0, (r.x0 + r.x1) / 2, r.x1);
    ys.push(r.y0, (r.y0 + r.y1) / 2, r.y1);
  }
  return { xs, ys };
}

/** Nearest target to any of `values` within `threshold`: the shift to apply and the guide. */
function nearest(
  values: readonly number[],
  targets: readonly number[],
  threshold: number,
): { shift: number; guide: number } | null {
  let best: { shift: number; guide: number } | null = null;
  for (const v of values) {
    for (const t of targets) {
      const d = t - v;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.shift))) {
        best = { shift: d, guide: t };
      }
    }
  }
  return best;
}

/**
 * Snap a box being moved: its left, centre and right lines snap to the x
 * targets and its top, middle and bottom lines to the y targets, each axis on
 * its own. Returns the extra offset and the guide lines to draw.
 */
export function snapMove(
  box: Rect,
  targets: SnapTargets,
  threshold: number,
): { dx: number; dy: number; guides: SnapGuides } {
  const x = nearest([box.x0, (box.x0 + box.x1) / 2, box.x1], targets.xs, threshold);
  const y = nearest([box.y0, (box.y0 + box.y1) / 2, box.y1], targets.ys, threshold);
  return {
    dx: x?.shift ?? 0,
    dy: y?.shift ?? 0,
    guides: { x: x?.guide ?? null, y: y?.guide ?? null },
  };
}

/** Snap one coordinate (a dragged edge) to the nearest target. */
export function snapValue(
  value: number,
  targets: readonly number[],
  threshold: number,
): { value: number; guide: number | null } {
  const hit = nearest([value], targets, threshold);
  return hit ? { value: value + hit.shift, guide: hit.guide } : { value, guide: null };
}

/**
 * Limit a move of `box` by (dx, dy) so it does not leave `page`. Per axis: a
 * box larger than the page moves freely, and a box already partly off the
 * page may move back towards it but not further out, so nothing jumps.
 */
export function clampDelta(
  box: Rect,
  dx: number,
  dy: number,
  page: Rect,
): { dx: number; dy: number } {
  const clampAxis = (lo: number, hi: number, d: number, min: number, max: number) => {
    if (hi - lo > max - min) return d;
    return Math.min(Math.max(d, Math.min(0, min - lo)), Math.max(0, max - hi));
  };
  return {
    dx: clampAxis(box.x0, box.x1, dx, page.x0, page.x1),
    dy: clampAxis(box.y0, box.y1, dy, page.y0, page.y1),
  };
}

/**
 * The offset for a pasted or duplicated copy of `box`: `offset` where it
 * fits, the opposite way on an axis where it would leave the page, clamped
 * when neither fits.
 */
export function cascadeOffset(
  box: Rect,
  offset: { x: number; y: number },
  page: Rect,
): { x: number; y: number } {
  const axis = (lo: number, hi: number, d: number, min: number, max: number) => {
    const fits = (v: number) => lo + v >= min && hi + v <= max;
    if (fits(d)) return d;
    if (fits(-d)) return -d;
    if (hi - lo > max - min) return d;
    return Math.min(Math.max(d, min - lo), max - hi);
  };
  return {
    x: axis(box.x0, box.x1, offset.x, page.x0, page.x1),
    y: axis(box.y0, box.y1, offset.y, page.y0, page.y1),
  };
}

/**
 * Finish a resize of an unturned box: with `keepAspect` the box shrinks
 * uniformly about its fixed side until it fits the page, so the proportions
 * hold; otherwise each dragged edge snaps to the targets and stops at the
 * page edge on its own.
 */
export function settleResizedBox(
  rect: Rect,
  original: Rect,
  handle: Handle,
  options: { page: Rect; targets: SnapTargets | null; threshold: number; keepAspect: boolean },
): { rect: Rect; guides: SnapGuides } {
  const { page, targets, threshold } = options;
  if (options.keepAspect) {
    return {
      rect: clampScaledRect(rect, resizeAnchor(original, handle), page),
      guides: { x: null, y: null },
    };
  }
  const { hx, hy } = HANDLE_DIRECTION[handle];
  const next = { ...rect };
  const guides: SnapGuides = { x: null, y: null };
  if (hx !== 0) {
    const key = hx > 0 ? "x1" : "x0";
    const snapped = targets ? snapValue(next[key], targets.xs, threshold) : null;
    if (snapped?.guide != null) {
      next[key] = snapped.value;
      guides.x = snapped.guide;
    }
    next[key] = Math.min(Math.max(next[key], page.x0), page.x1);
  }
  if (hy !== 0) {
    const key = hy > 0 ? "y1" : "y0";
    const snapped = targets ? snapValue(next[key], targets.ys, threshold) : null;
    if (snapped?.guide != null) {
      next[key] = snapped.value;
      guides.y = snapped.guide;
    }
    next[key] = Math.min(Math.max(next[key], page.y0), page.y1);
  }
  return { rect: next, guides };
}
