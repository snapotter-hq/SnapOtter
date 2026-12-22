import {
  clampRectToPage,
  normalizeRect,
  type Point,
  type Rect,
  uprightRotation,
} from "@snapotter/shared";
import { rectCenter, rotatedCorners, rotatePoint, unionRects } from "./hit-test";
import { displayDeltaToU } from "./object-transform";

/*
 * Where new objects land: boxes made upright for the page's /Rotate (so text
 * and images read the right way up in the saved file), sized to fit, and kept
 * on the page. All coordinates are U-space.
 */

type Quarter = 0 | 90 | 180 | 270;

export interface PlacedBox {
  rect: Rect;
  rotation: number;
}

export const DEFAULT_TEXT_BOX_SIZE = { width: 200, height: 40 } as const;
/** A new image or signature fits inside this share of the page's width and height. */
export const PLACE_FIT_FRACTION = 0.5;
/** A drag shorter than this many points places a default-size box instead. */
export const MIN_DRAG_PT = 4;

function quarter(rotation: number): Quarter {
  return ((((Math.round(rotation / 90) * 90) % 360) + 360) % 360) as Quarter;
}

/** The axis-aligned U-space box a turned box covers. */
export function turnedBounds(rect: Rect, rotation: number): Rect {
  if (rotation % 360 === 0) return rect;
  return unionRects(
    rotatedCorners(rect, rotation).map((p) => ({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })),
  ) as Rect;
}

/** Shift a (possibly turned) box so all of it sits on the page. */
export function keepOnPage(box: PlacedBox, page: Rect): PlacedBox {
  const bounds = turnedBounds(box.rect, box.rotation);
  const clamped = clampRectToPage(bounds, page);
  const dx = clamped.x0 - bounds.x0;
  const dy = clamped.y0 - bounds.y0;
  if (dx === 0 && dy === 0) return box;
  const r = box.rect;
  return { ...box, rect: { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy } };
}

function boxAround(center: Point, width: number, height: number): Rect {
  return {
    x0: center.x - width / 2,
    y0: center.y - height / 2,
    x1: center.x + width / 2,
    y1: center.y + height / 2,
  };
}

/**
 * A `width` x `height` box (as the reader of the saved page sees it), turned
 * upright for `pageRotate`. `anchor` is its upright top-left corner, or its
 * centre with `at: "center"`.
 */
export function uprightBoxAt(
  anchor: Point,
  size: { width: number; height: number },
  pageRotate: number,
  page: Rect,
  at: "topLeft" | "center" = "topLeft",
): PlacedBox {
  const rotation = uprightRotation(pageRotate);
  const offset =
    at === "center"
      ? { x: 0, y: 0 }
      : displayDeltaToU(size.width / 2, size.height / 2, quarter(pageRotate));
  const center = { x: anchor.x + offset.x, y: anchor.y + offset.y };
  return keepOnPage({ rect: boxAround(center, size.width, size.height), rotation }, page);
}

/** The upright box a drag from `a` to `b` outlines. */
export function uprightBoxFromDrag(a: Point, b: Point, pageRotate: number): PlacedBox {
  const drawn = normalizeRect(a, b);
  const rotation = uprightRotation(pageRotate);
  const w = drawn.x1 - drawn.x0;
  const h = drawn.y1 - drawn.y0;
  // A quarter-turned box covers its own height across, so its sides swap.
  const turned = quarter(rotation) % 180 !== 0;
  return {
    rect: boxAround(rectCenter(drawn), turned ? h : w, turned ? w : h),
    rotation,
  };
}

/** Whether a drag covered enough ground to size a box. */
export function isSizingDrag(a: Point, b: Point): boolean {
  return Math.abs(b.x - a.x) >= MIN_DRAG_PT && Math.abs(b.y - a.y) >= MIN_DRAG_PT;
}

/** Scale `size` down (never up) so it fits inside `max`, keeping its proportions. */
export function fitWithin(
  size: { width: number; height: number },
  max: { width: number; height: number },
): { width: number; height: number } {
  const scale = Math.min(1, max.width / size.width, max.height / size.height);
  return { width: size.width * scale, height: size.height * scale };
}

/** Upright page size as the reader sees it. */
export function uprightPageSize(page: Rect, pageRotate: number): { width: number; height: number } {
  const w = page.x1 - page.x0;
  const h = page.y1 - page.y0;
  return quarter(pageRotate) % 180 === 0 ? { width: w, height: h } : { width: h, height: w };
}

/**
 * The box a picture of `natural` size (pixels, read as points) takes when
 * dropped at `center`: fit within `fraction` of the page (and within `max`
 * points when given), or inside `target` (a signature field or a dragged box)
 * when given, upright and on the page.
 */
export function placePicture(
  natural: { width: number; height: number },
  center: Point,
  page: Rect,
  pageRotate: number,
  options: { target?: Rect; fraction?: number; max?: { width: number; height: number } } = {},
): PlacedBox {
  if (options.target) {
    const target = options.target;
    const turned = quarter(pageRotate) % 180 !== 0;
    const tw = target.x1 - target.x0;
    const th = target.y1 - target.y0;
    const max = turned ? { width: th, height: tw } : { width: tw, height: th };
    const scale = Math.min(max.width / natural.width, max.height / natural.height);
    const size = { width: natural.width * scale, height: natural.height * scale };
    return uprightBoxAt(rectCenter(target), size, pageRotate, page, "center");
  }
  const fraction = options.fraction ?? PLACE_FIT_FRACTION;
  const upright = uprightPageSize(page, pageRotate);
  const size = fitWithin(natural, {
    width: Math.min(upright.width * fraction, options.max?.width ?? Number.POSITIVE_INFINITY),
    height: Math.min(upright.height * fraction, options.max?.height ?? Number.POSITIVE_INFINITY),
  });
  return uprightBoxAt(center, size, pageRotate, page, "center");
}

export type CropFractions = { x0: number; y0: number; x1: number; y1: number };
export type CropEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const FULL: CropFractions = { x0: 0, y0: 0, x1: 1, y1: 1 };
/** Smallest share of the source a crop keeps on each axis. */
export const MIN_CROP_FRACTION = 0.02;

/**
 * Drag a crop edge of an image by `delta` (U-space). The picture keeps its
 * scale on the page: pulling an edge in hides that part and shrinks the box,
 * pushing it out shows more, up to the source's own edge. The opposite edge
 * stays where it is on the page, also for a turned image.
 */
export function cropImageEdge(
  image: { rect: Rect; rotation: number; crop: CropFractions | null },
  edge: CropEdge,
  delta: Point,
): { rect: Rect; crop: CropFractions } {
  const crop = image.crop ?? FULL;
  const r = image.rect;
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  // Points of the page per unit of source fraction.
  const fullW = w / Math.max(crop.x1 - crop.x0, 1e-6);
  const fullH = h / Math.max(crop.y1 - crop.y0, 1e-6);
  const local = rotatePoint(delta, { x: 0, y: 0 }, -image.rotation);
  const next = { ...crop };
  // Local box edges, relative to the centre.
  let left = -w / 2;
  let right = w / 2;
  let top = -h / 2;
  let bottom = h / 2;
  if (edge.includes("w")) {
    next.x0 = Math.min(Math.max(crop.x0 + local.x / fullW, 0), crop.x1 - MIN_CROP_FRACTION);
    left += (next.x0 - crop.x0) * fullW;
  }
  if (edge.includes("e")) {
    next.x1 = Math.max(Math.min(crop.x1 + local.x / fullW, 1), crop.x0 + MIN_CROP_FRACTION);
    right += (next.x1 - crop.x1) * fullW;
  }
  if (edge.includes("n")) {
    next.y0 = Math.min(Math.max(crop.y0 + local.y / fullH, 0), crop.y1 - MIN_CROP_FRACTION);
    top += (next.y0 - crop.y0) * fullH;
  }
  if (edge.includes("s")) {
    next.y1 = Math.max(Math.min(crop.y1 + local.y / fullH, 1), crop.y0 + MIN_CROP_FRACTION);
    bottom += (next.y1 - crop.y1) * fullH;
  }
  const c = rectCenter(r);
  const shift = rotatePoint(
    { x: (left + right) / 2, y: (top + bottom) / 2 },
    { x: 0, y: 0 },
    image.rotation,
  );
  const center = { x: c.x + shift.x, y: c.y + shift.y };
  return { rect: boxAround(center, right - left, bottom - top), crop: next };
}

/** Whether a crop shows the whole source. */
export function isFullCrop(crop: CropFractions | null): boolean {
  return !crop || (crop.x0 <= 0 && crop.y0 <= 0 && crop.x1 >= 1 && crop.y1 >= 1);
}

/** Show the whole source again at the same scale, the visible part staying where it is. */
export function uncropImage(image: { rect: Rect; rotation: number; crop: CropFractions | null }): {
  rect: Rect;
  crop: null;
} {
  const crop = image.crop ?? FULL;
  const w = image.rect.x1 - image.rect.x0;
  const h = image.rect.y1 - image.rect.y0;
  const fullW = w / Math.max(crop.x1 - crop.x0, 1e-6);
  const fullH = h / Math.max(crop.y1 - crop.y0, 1e-6);
  const local = {
    x: (0.5 - (crop.x0 + crop.x1) / 2) * fullW,
    y: (0.5 - (crop.y0 + crop.y1) / 2) * fullH,
  };
  const shift = rotatePoint(local, { x: 0, y: 0 }, image.rotation);
  const c = rectCenter(image.rect);
  return { rect: boxAround({ x: c.x + shift.x, y: c.y + shift.y }, fullW, fullH), crop: null };
}
