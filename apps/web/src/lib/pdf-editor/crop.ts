import {
  type EditObject,
  type PageRef,
  type Point,
  type Rect,
  rectsIntersect,
} from "@snapotter/shared";
import { objectBounds } from "./hit-test";

/*
 * Crop math for the PDF editor, all pure.
 *
 * A page's `cropBox` lives in U-space: PDF points, y down, the page at
 * rotation 0, origin at the top-left of the source page's own crop box (the
 * server converts and clamps it to the MediaBox). The full page is
 * [0, 0, width, height] in that frame.
 *
 * Crops applied to several pages are stored as margins relative to each page's
 * own box, never as absolute rectangles: pages of different sizes would
 * otherwise get a crop that misses or swallows them. Margins are measured the
 * way the page is displayed (top is the top of the screen, whatever /Rotate
 * and the view rotation are) and converted per target page.
 */

/** The smallest crop edge, in points. */
export const MIN_CROP_PT = 18;

export interface PageDims {
  width: number;
  height: number;
}

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type Rotation = 0 | 90 | 180 | 270;
export type CropHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export type CropUnit = "pt" | "mm" | "in";
export type CropScope = "page" | "all" | "range";

const round2 = (v: number) => Math.round(v * 100) / 100;

export function fullRect(size: PageDims): Rect {
  return { x0: 0, y0: 0, x1: size.width, y1: size.height };
}

/** The part of the page a crop box shows: the box inside the page, or the whole page. */
export function visibleRect(cropBox: Rect | null, size: PageDims): Rect {
  const full = fullRect(size);
  if (!cropBox) return full;
  const r = {
    x0: Math.max(full.x0, cropBox.x0),
    y0: Math.max(full.y0, cropBox.y0),
    x1: Math.min(full.x1, cropBox.x1),
    y1: Math.min(full.y1, cropBox.y1),
  };
  return r.x1 - r.x0 < 1 || r.y1 - r.y0 < 1 ? full : r;
}

export function isFullRect(rect: Rect, size: PageDims): boolean {
  return (
    rect.x0 <= 0.01 &&
    rect.y0 <= 0.01 &&
    rect.x1 >= size.width - 0.01 &&
    rect.y1 >= size.height - 0.01
  );
}

/** Margins in U-space: the distance from each page edge to the crop. */
export function marginsOf(crop: Rect, size: PageDims): Margins {
  return {
    top: crop.y0,
    right: size.width - crop.x1,
    bottom: size.height - crop.y1,
    left: crop.x0,
  };
}

function shrinkAxis(a: number, b: number, total: number, min: number): [number, number] {
  const lo = Math.max(0, a);
  const hi = Math.max(0, b);
  const room = total - min;
  if (room <= 0) return [0, 0];
  if (lo + hi <= room) return [lo, hi];
  const k = room / (lo + hi);
  return [lo * k, hi * k];
}

/**
 * The crop left after trimming `margins` off a page. Margins that would leave
 * less than `min` points on an axis are scaled down together, so a crop taken
 * from a big page still fits a small one.
 */
export function cropFromMargins(margins: Margins, size: PageDims, min = MIN_CROP_PT): Rect {
  const [left, right] = shrinkAxis(margins.left, margins.right, size.width, min);
  const [top, bottom] = shrinkAxis(margins.top, margins.bottom, size.height, min);
  return {
    x0: round2(left),
    y0: round2(top),
    x1: round2(size.width - right),
    y1: round2(size.height - bottom),
  };
}

/** Margins as displayed (top of the screen first) to U-space margins for a page shown at `rotation`. */
export function marginsDisplayToU(m: Margins, rotation: Rotation): Margins {
  switch (rotation) {
    case 90:
      return { left: m.top, top: m.right, right: m.bottom, bottom: m.left };
    case 180:
      return { left: m.right, top: m.bottom, right: m.left, bottom: m.top };
    case 270:
      return { left: m.bottom, top: m.left, right: m.top, bottom: m.right };
    default:
      return m;
  }
}

export function marginsUToDisplay(m: Margins, rotation: Rotation): Margins {
  switch (rotation) {
    case 90:
      return { top: m.left, right: m.top, bottom: m.right, left: m.bottom };
    case 180:
      return { top: m.bottom, right: m.left, bottom: m.top, left: m.right };
    case 270:
      return { bottom: m.left, left: m.top, top: m.right, right: m.bottom };
    default:
      return m;
  }
}

export interface CropTargetPage {
  id: string;
  size: PageDims;
  /** Displayed rotation: the page's /Rotate plus the view rotation. */
  rotation: Rotation;
}

/**
 * New crop boxes for the target pages from one reference crop. The reference
 * page gets the crop itself; every other page gets the same displayed margins
 * applied to its own size. A result that shows the whole page is null (no crop).
 */
export function cropsForTargets(
  reference: { page: CropTargetPage; crop: Rect },
  targets: readonly CropTargetPage[],
): Map<string, Rect | null> {
  const { page: refPage, crop } = reference;
  const normalized = cropFromMargins(marginsOf(crop, refPage.size), refPage.size);
  const shown = marginsUToDisplay(marginsOf(normalized, refPage.size), refPage.rotation);
  const out = new Map<string, Rect | null>();
  for (const target of targets) {
    const rect =
      target.id === refPage.id
        ? normalized
        : cropFromMargins(marginsDisplayToU(shown, target.rotation), target.size);
    out.set(target.id, isFullRect(rect, target.size) ? null : rect);
  }
  return out;
}

/** Zero-based page indices from "1-3, 5"; null when the text is empty or any part is invalid. */
export function parsePageRange(text: string, pageCount: number): number[] | null {
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const picked = new Set<number>();
  for (const part of parts) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!match) return null;
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || to < from || to > pageCount) return null;
    for (let n = from; n <= to; n++) picked.add(n - 1);
  }
  return [...picked].sort((a, b) => a - b);
}

/** Page ids a crop or reset applies to; null when a range is invalid. */
export function scopeTargetIds(
  scope: CropScope,
  pages: readonly { id: string }[],
  currentId: string,
  rangeText: string,
): string[] | null {
  if (scope === "page") return [currentId];
  if (scope === "all") return pages.map((page) => page.id);
  const indices = parsePageRange(rangeText, pages.length);
  return indices ? indices.map((i) => pages[i].id) : null;
}

/** A U-space rect in the frame of the page displayed at `rotation` (clockwise), from its top-left. */
export function rectToDisplayFrame(rect: Rect, size: PageDims, rotation: Rotation): Rect {
  switch (rotation) {
    case 90:
      return { x0: size.height - rect.y1, y0: rect.x0, x1: size.height - rect.y0, y1: rect.x1 };
    case 180:
      return {
        x0: size.width - rect.x1,
        y0: size.height - rect.y1,
        x1: size.width - rect.x0,
        y1: size.height - rect.y0,
      };
    case 270:
      return { x0: rect.y0, y0: size.width - rect.x1, x1: rect.y1, y1: size.width - rect.x0 };
    default:
      return rect;
  }
}

const UNIT_PT: Record<CropUnit, number> = { pt: 1, mm: 72 / 25.4, in: 72 };

export function ptToUnit(pt: number, unit: CropUnit): number {
  return round2(pt / UNIT_PT[unit]);
}

export function unitToPt(value: number, unit: CropUnit): number {
  return value * UNIT_PT[unit];
}

interface BoundsLike {
  get(source: string): { pages: ReadonlyArray<{ view: readonly number[] }> } | undefined;
}

/** False while a source page's size is still the 612 x 792 stand-in (its document has not loaded). */
export function hasKnownPageSize(ref: PageRef, documents: BoundsLike): boolean {
  if (ref.kind !== "source") return true;
  return documents.get(ref.source)?.pages[ref.index]?.view !== undefined;
}

/**
 * Objects that sit wholly outside the visible crop: still in the document and
 * saved, but not shown.
 */
export function countObjectsOutside(objects: readonly EditObject[], visible: Rect): number {
  let count = 0;
  for (const object of objects) {
    const bounds = objectBounds(object);
    if (bounds && !rectsIntersect(bounds, visible)) count++;
  }
  return count;
}

/** Whether a U-space box touches the visible crop. */
export function touchesCrop(box: Rect, cropBox: Rect | null, size: PageDims): boolean {
  return !cropBox || rectsIntersect(box, visibleRect(cropBox, size));
}

/** Where the displayed crop's top-left sits in the whole page as displayed, in points. */
export function displayOrigin(
  visible: Rect | null,
  size: PageDims,
  rotation: Rotation,
): { x: number; y: number } {
  if (!visible) return { x: 0, y: 0 };
  const frame = rectToDisplayFrame(visible, size, rotation);
  return { x: frame.x0, y: frame.y0 };
}

/** A page's unrotated size in points, as the editor displays it. */
export function unrotatedPageSize(ref: PageRef, documents: BoundsLike): PageDims {
  if (ref.kind !== "source") return { width: ref.width, height: ref.height };
  const view = documents.get(ref.source)?.pages[ref.index]?.view;
  if (!view) return { width: 612, height: 792 };
  return { width: view[2] - view[0], height: view[3] - view[1] };
}

// Pointer geometry. These work in the displayed page frame (CSS pixels from
// the page's top-left), where a handle's compass name matches the screen.

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** A rectangle dragged out from `a` to `b`, kept inside `bounds`. */
export function dragRect(a: Point, b: Point, bounds: Rect, keepAspect?: number): Rect {
  const ax = clamp(a.x, bounds.x0, bounds.x1);
  const ay = clamp(a.y, bounds.y0, bounds.y1);
  let w = Math.abs(clamp(b.x, bounds.x0, bounds.x1) - ax);
  let h = Math.abs(clamp(b.y, bounds.y0, bounds.y1) - ay);
  const dirX = b.x >= a.x ? 1 : -1;
  const dirY = b.y >= a.y ? 1 : -1;
  if (keepAspect) {
    const maxW = dirX > 0 ? bounds.x1 - ax : ax - bounds.x0;
    const maxH = dirY > 0 ? bounds.y1 - ay : ay - bounds.y0;
    w = Math.min(Math.max(w, h * keepAspect), maxW, maxH * keepAspect);
    h = w / keepAspect;
  }
  const x1 = ax + dirX * w;
  const y1 = ay + dirY * h;
  return {
    x0: Math.min(ax, x1),
    y0: Math.min(ay, y1),
    x1: Math.max(ax, x1),
    y1: Math.max(ay, y1),
  };
}

/** `rect` moved by (dx, dy), stopping at `bounds`. */
export function moveRect(rect: Rect, dx: number, dy: number, bounds: Rect): Rect {
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  const x0 = clamp(rect.x0 + dx, bounds.x0, bounds.x1 - w);
  const y0 = clamp(rect.y0 + dy, bounds.y0, bounds.y1 - h);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/**
 * `start` with one handle dragged to pointer `p`, kept inside `bounds` and at
 * least `min` wide and tall. With `keepAspect`, the other dimension follows:
 * a corner grows from the opposite corner, an edge from the middle of the
 * rectangle.
 */
export function resizeRect(
  start: Rect,
  handle: CropHandle,
  p: Point,
  bounds: Rect,
  min: number,
  keepAspect = false,
): Rect {
  const movesW = handle.includes("w");
  const movesE = handle.includes("e");
  const movesN = handle.includes("n");
  const movesS = handle.includes("s");
  const w0 = start.x1 - start.x0;
  const h0 = start.y1 - start.y0;

  if (!keepAspect) {
    return {
      x0: movesW ? clamp(p.x, bounds.x0, start.x1 - min) : start.x0,
      x1: movesE ? clamp(p.x, start.x0 + min, bounds.x1) : start.x1,
      y0: movesN ? clamp(p.y, bounds.y0, start.y1 - min) : start.y0,
      y1: movesS ? clamp(p.y, start.y0 + min, bounds.y1) : start.y1,
    };
  }

  const ratio = w0 / h0;
  const floorW = Math.max(min, min * ratio);
  if (handle.length === 2) {
    const ax = movesE ? start.x0 : start.x1;
    const ay = movesS ? start.y0 : start.y1;
    const maxW = movesE ? bounds.x1 - ax : ax - bounds.x0;
    const maxH = movesS ? bounds.y1 - ay : ay - bounds.y0;
    const ceilW = Math.min(maxW, maxH * ratio);
    const wanted = Math.max(Math.abs(p.x - ax), Math.abs(p.y - ay) * ratio);
    const w = clamp(wanted, Math.min(floorW, ceilW), ceilW);
    const h = w / ratio;
    return {
      x0: movesE ? ax : ax - w,
      x1: movesE ? ax + w : ax,
      y0: movesS ? ay : ay - h,
      y1: movesS ? ay + h : ay,
    };
  }

  const cx = (start.x0 + start.x1) / 2;
  const cy = (start.y0 + start.y1) / 2;
  if (movesE || movesW) {
    const edge = movesE ? start.x0 : start.x1;
    const room = Math.min(cy - bounds.y0, bounds.y1 - cy) * 2 * ratio;
    const ceilW = Math.min(movesE ? bounds.x1 - edge : edge - bounds.x0, room);
    const w = clamp(Math.abs(p.x - edge), Math.min(floorW, ceilW), ceilW);
    const h = w / ratio;
    return {
      x0: movesE ? edge : edge - w,
      x1: movesE ? edge + w : edge,
      y0: cy - h / 2,
      y1: cy + h / 2,
    };
  }
  const edge = movesS ? start.y0 : start.y1;
  const room = Math.min(cx - bounds.x0, bounds.x1 - cx) * 2;
  const ceilH = Math.min(movesS ? bounds.y1 - edge : edge - bounds.y0, room / ratio);
  const floorH = floorW / ratio;
  const h = clamp(Math.abs(p.y - edge), Math.min(floorH, ceilH), ceilH);
  const w = h * ratio;
  return {
    x0: cx - w / 2,
    x1: cx + w / 2,
    y0: movesS ? edge : edge - h,
    y1: movesS ? edge + h : edge,
  };
}
