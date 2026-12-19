import type { TextBox } from "@snapotter/ai";
import sharp from "sharp";

/** Most regions one request may name. Presets for a fixed watermark need a handful. */
export const MAX_WATERMARK_REGIONS = 8;

/** A rectangle as fractions (0-1) of the image, so one preset fits any source size. */
export interface NormalizedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function regionToPixels(region: NormalizedRegion, width: number, height: number): PixelRect {
  const left = Math.min(width - 1, Math.max(0, Math.round(region.x * width)));
  const top = Math.min(height - 1, Math.max(0, Math.round(region.y * height)));
  const right = Math.min(width, Math.max(left + 1, Math.round((region.x + region.width) * width)));
  const bottom = Math.min(
    height,
    Math.max(top + 1, Math.round((region.y + region.height) * height)),
  );
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * The highest OCR confidence a box may be required to meet. Tesseract rarely
 * scores a word 100, so sensitivity 0 must not ask for it: clean, ordinary text
 * reads about 80 to 95, and this keeps the lowest setting finding that.
 */
export const MAX_MIN_CONFIDENCE = 70;

/** Share of a box's area a region must cover for the box to count as inside it. */
export const MIN_REGION_OVERLAP = 0.5;

function overlapFraction(box: TextBox, rect: PixelRect): number {
  const w = Math.min(box.left + box.width, rect.left + rect.width) - Math.max(box.left, rect.left);
  const h = Math.min(box.top + box.height, rect.top + rect.height) - Math.max(box.top, rect.top);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (box.width * box.height);
}

/**
 * Detected text worth erasing. Sensitivity 0-100 sets the lowest OCR confidence
 * kept: 100 keeps everything, 0 keeps text scoring at least MAX_MIN_CONFIDENCE.
 * With regions, a box counts when at least half its area lies inside one, so a
 * watermark straddling a region's edge is still found and detection stays where
 * the caller said the watermark is.
 */
export function selectTextBoxes(
  boxes: readonly TextBox[],
  regions: readonly NormalizedRegion[],
  width: number,
  height: number,
  sensitivity: number,
): TextBox[] {
  const minConfidence = Math.min(MAX_MIN_CONFIDENCE, 100 - sensitivity);
  const rects = regions.map((region) => regionToPixels(region, width, height));
  return boxes.filter((box) => {
    if (box.confidence < minConfidence) return false;
    if (rects.length === 0) return true;
    return rects.some((r) => overlapFraction(box, r) >= MIN_REGION_OVERLAP);
  });
}

/** Grow a rect by a percent of its height on every side, clamped to the image. */
export function growRect(
  rect: PixelRect,
  percentOfHeight: number,
  width: number,
  height: number,
): PixelRect {
  const pad = Math.round((rect.height * percentOfHeight) / 100);
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(width, rect.left + rect.width + pad);
  const bottom = Math.min(height, rect.top + rect.height + pad);
  return { left, top, width: right - left, height: bottom - top };
}

/** White-on-black PNG the inpaint sidecar reads: white pixels are erased. */
export async function buildMaskPng(
  width: number,
  height: number,
  rects: readonly PixelRect[],
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height);
  for (const rect of rects) {
    for (let y = rect.top; y < rect.top + rect.height; y++) {
      raw.fill(255, y * width + rect.left, y * width + rect.left + rect.width);
    }
  }
  return sharp(raw, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
}
