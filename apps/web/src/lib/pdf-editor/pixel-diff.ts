/*
 * Pixel comparison of two same-sized RGBA rasters. Runs in a Web Worker
 * (pixel-diff.worker.ts); kept pure so it is also tested in node.
 */

import { CSS_UNITS } from "./viewport-math";

/** Page pairs are rasterised at 96 dpi regardless of the view zoom... */
export const DIFF_SCALE = CSS_UNITS;

/**
 * ...unless the shared raster would pass this many pixels: a large-format
 * sheet at 96 dpi needs several rasters of tens of MB at once.
 */
export const MAX_DIFF_PIXELS = 4_000_000;

/** Raster scale for a page pair (sizes in points), shared so the rasters line up. */
export function diffScale(
  sizes: ReadonlyArray<{ width: number; height: number }>,
  maxPixels: number = MAX_DIFF_PIXELS,
): number {
  let width = 0;
  let height = 0;
  for (const size of sizes) {
    width = Math.max(width, size.width);
    height = Math.max(height, size.height);
  }
  const area = width * height * DIFF_SCALE * DIFF_SCALE;
  return area <= maxPixels ? DIFF_SCALE : DIFF_SCALE * Math.sqrt(maxPixels / area);
}

/** A pixel counts as changed when any colour channel moves by more than this (of 255). */
export const DIFF_THRESHOLD = 40;

const OVERLAY_RGBA = [220, 38, 38, 190] as const;

export interface PixelDiff {
  /** RGBA, transparent where the pages agree and red where they differ. */
  overlay: Uint8ClampedArray;
  changed: number;
}

export function diffPixels(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  threshold: number = DIFF_THRESHOLD,
): PixelDiff {
  if (a.length !== b.length) throw new RangeError("Rasters differ in size");
  const overlay = new Uint8ClampedArray(a.length);
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.abs(a[i] - b[i]) > threshold ||
      Math.abs(a[i + 1] - b[i + 1]) > threshold ||
      Math.abs(a[i + 2] - b[i + 2]) > threshold
    ) {
      overlay[i] = OVERLAY_RGBA[0];
      overlay[i + 1] = OVERLAY_RGBA[1];
      overlay[i + 2] = OVERLAY_RGBA[2];
      overlay[i + 3] = OVERLAY_RGBA[3];
      changed++;
    }
  }
  return { overlay, changed };
}
