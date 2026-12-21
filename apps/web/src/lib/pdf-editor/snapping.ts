import type { Rect } from "@snapotter/shared";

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

/** The offset that keeps `box` moved by (dx, dy) inside `page`, as far as it fits. */
export function clampDelta(
  box: Rect,
  dx: number,
  dy: number,
  page: Rect,
): { dx: number; dy: number } {
  const clampAxis = (lo: number, hi: number, d: number, min: number, max: number) => {
    if (hi - lo > max - min) return min - lo;
    return Math.min(Math.max(d, min - lo), max - hi);
  };
  return {
    dx: clampAxis(box.x0, box.x1, dx, page.x0, page.x1),
    dy: clampAxis(box.y0, box.y1, dy, page.y0, page.y1),
  };
}
