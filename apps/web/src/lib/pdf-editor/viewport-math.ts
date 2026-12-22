// Pure layout and zoom math for the PDF editor viewport. No DOM: the viewport
// component measures, these functions decide.

import type { Rect } from "@snapotter/shared";

/** CSS pixels per PDF point at 100%: a Letter page shows 8.5 inches wide, as in pdf.js. */
export const CSS_UNITS = 96 / 72;

export const MIN_VIEW_ZOOM = 0.1;
export const MAX_VIEW_ZOOM = 8;

/** The zoom ladder the buttons and +/- keys walk. */
export const ZOOM_PRESETS = [
  0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8,
] as const;

export interface PageSize {
  /** Displayed width in PDF points (rotation applied). */
  width: number;
  height: number;
}

export interface PageBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface ViewportLayout {
  pages: PageBox[];
  /** Content size in CSS pixels. */
  width: number;
  height: number;
  /** CSS pixels per PDF point. */
  scale: number;
}

export interface LayoutOptions {
  gap: number;
  padding: number;
}

export function normalizeRotation(rotation: number): 0 | 90 | 180 | 270 {
  return ((((Math.round(rotation / 90) * 90) % 360) + 360) % 360) as 0 | 90 | 180 | 270;
}

/**
 * The U-space y at `offset` CSS px below the displayed top edge of a page
 * whose visible box (its crop, or the whole page) is `box`. Only upright and
 * upside-down pages scroll along U-space y; a quarter turn scrolls along x,
 * which a bookmark cannot hold, so it keeps the page top.
 */
export function viewOffsetToUY(offset: number, scale: number, rotation: number, box: Rect): number {
  const down = Math.min(Math.max(0, offset / scale), box.y1 - box.y0);
  const r = normalizeRotation(rotation);
  if (r === 0) return box.y0 + down;
  if (r === 180) return box.y1 - down;
  return box.y0;
}

/** The inverse of viewOffsetToUY: CSS px below the displayed top edge for a U-space y. */
export function uYToViewOffset(y: number, scale: number, rotation: number, box: Rect): number {
  const r = normalizeRotation(rotation);
  const down = r === 0 ? y - box.y0 : r === 180 ? box.y1 - y : 0;
  return Math.min(Math.max(0, down), box.y1 - box.y0) * scale;
}

export function rotatedSize(width: number, height: number, rotation: number): PageSize {
  const r = normalizeRotation(rotation);
  return r === 90 || r === 270 ? { width: height, height: width } : { width, height };
}

/**
 * Continuous vertical layout: pages stacked with a gap and centred. A page
 * wider than the container widens the content instead, so its left edge stays
 * reachable by scrolling (flex centring would push it off to the left).
 */
export function computeLayout(
  sizes: readonly PageSize[],
  zoom: number,
  containerWidth: number,
  { gap, padding }: LayoutOptions,
): ViewportLayout {
  const scale = zoom * CSS_UNITS;
  let widest = 0;
  for (const size of sizes) widest = Math.max(widest, size.width * scale);
  const width = Math.max(containerWidth, widest + 2 * padding);
  const pages: PageBox[] = [];
  let y = padding;
  for (const size of sizes) {
    const w = size.width * scale;
    const h = size.height * scale;
    pages.push({ top: y, left: (width - w) / 2, width: w, height: h });
    y += h + gap;
  }
  const height = pages.length > 0 ? y - gap + padding : 2 * padding;
  return { pages, width, height, scale };
}

export function clampViewZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_VIEW_ZOOM, Math.max(MIN_VIEW_ZOOM, zoom));
}

export type FitMode = "width" | "page";

/** Zoom that fits `size` into the container, leaving `padding` on each side. */
export function fitZoom(
  mode: FitMode,
  size: PageSize,
  container: { width: number; height: number },
  padding: number,
): number {
  const byWidth = Math.max(1, container.width - 2 * padding) / (size.width * CSS_UNITS);
  if (mode === "width") return clampViewZoom(byWidth);
  const byHeight = Math.max(1, container.height - 2 * padding) / (size.height * CSS_UNITS);
  return clampViewZoom(Math.min(byWidth, byHeight));
}

/** A document point, kept page-relative so centring and gaps do not drift it across a zoom. */
export interface ZoomAnchor {
  pageIndex: number;
  /** PDF points from the page box's top-left corner (may fall outside the page). */
  x: number;
  y: number;
}

/** Index of the page box nearest to content y (binary search on sorted tops). */
function pageNearest(layout: ViewportLayout, y: number): number {
  const { pages } = layout;
  let lo = 0;
  let hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pages[mid].top <= y) lo = mid;
    else hi = mid - 1;
  }
  // In the gap below page lo, the next page may be closer.
  const box = pages[lo];
  const next = pages[lo + 1];
  if (next && y > box.top + box.height && next.top - y < y - (box.top + box.height)) return lo + 1;
  return lo;
}

/** The document point under viewport point (px, py) at the given scroll. */
export function anchorAt(
  layout: ViewportLayout,
  scrollLeft: number,
  scrollTop: number,
  px: number,
  py: number,
): ZoomAnchor {
  if (layout.pages.length === 0) return { pageIndex: 0, x: 0, y: 0 };
  const cx = scrollLeft + px;
  const cy = scrollTop + py;
  const pageIndex = pageNearest(layout, cy);
  const box = layout.pages[pageIndex];
  return {
    pageIndex,
    x: (cx - box.left) / layout.scale,
    y: (cy - box.top) / layout.scale,
  };
}

/** The scroll offsets that put `anchor` under viewport point (px, py). Not clamped. */
export function scrollForAnchor(
  layout: ViewportLayout,
  anchor: ZoomAnchor,
  px: number,
  py: number,
): { left: number; top: number } {
  const box = layout.pages[anchor.pageIndex];
  if (!box) return { left: 0, top: 0 };
  return {
    left: box.left + anchor.x * layout.scale - px,
    top: box.top + anchor.y * layout.scale - py,
  };
}

/** Next preset above (direction 1) or below (-1) the current zoom. */
export function zoomStep(current: number, direction: 1 | -1): number {
  const eps = 1e-3;
  if (direction > 0) {
    return ZOOM_PRESETS.find((z) => z > current + eps) ?? ZOOM_PRESETS[ZOOM_PRESETS.length - 1];
  }
  for (let i = ZOOM_PRESETS.length - 1; i >= 0; i--) {
    if (ZOOM_PRESETS[i] < current - eps) return ZOOM_PRESETS[i];
  }
  return ZOOM_PRESETS[0];
}

/**
 * Zoom multiplier for one ctrl/cmd+wheel event. Trackpad pinches arrive as
 * many small pixel deltas, mouse wheels as lines; one event never more than
 * doubles or halves the zoom.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.min(2, Math.max(0.5, Math.exp(-pixels * 0.002)));
}

/** The page covering most of the viewport band [scrollTop, scrollTop + height]. */
export function currentPageIndex(
  layout: ViewportLayout,
  scrollTop: number,
  viewportHeight: number,
): number {
  const { pages } = layout;
  if (pages.length === 0) return 0;
  const bottom = scrollTop + viewportHeight;
  let best = pageNearest(layout, scrollTop);
  let bestArea = -1;
  for (let i = Math.max(0, best - 1); i < pages.length; i++) {
    const box = pages[i];
    if (box.top > bottom) break;
    const visible = Math.min(bottom, box.top + box.height) - Math.max(scrollTop, box.top);
    if (visible > bestArea + 0.5) {
      bestArea = visible;
      best = i;
    }
  }
  return best;
}

/** Index range to render: the visible pages widened by `overscan` on each side. */
export function renderWindow(
  visible: Iterable<number>,
  pageCount: number,
  overscan: number,
): { from: number; to: number } | null {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const index of visible) {
    if (index < 0 || index >= pageCount) continue;
    min = Math.min(min, index);
    max = Math.max(max, index);
  }
  if (!Number.isFinite(min)) return null;
  return { from: Math.max(0, min - overscan), to: Math.min(pageCount - 1, max + overscan) };
}
