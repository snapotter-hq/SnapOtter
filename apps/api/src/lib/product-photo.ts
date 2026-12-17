import sharp from "sharp";
import type { CropBox } from "./crop-box.js";

/**
 * Calibrated against a 23-image studio set with hand-made reference crops and
 * edits (#1195). Alpha at or above this counts as subject; softer pixels are
 * shadow and haze the retoucher left out of the box.
 */
export const SUBJECT_ALPHA_THRESHOLD = 40;

/** A backdrop with border median luminance below this is treated as black. */
export const DARK_BACKDROP_LUMA = 60;

/** The prototype pulled the black point to 20; the rule below never goes past it. */
const MAX_BLACK_POINT = 20;

const GAMMA_MIN = 0.66;
const GAMMA_MAX = 0.88;
// The lift strength slider scales how far gamma moves from 1, so the clamp
// above only bounds strength 1. This keeps a strength of 2 from crushing a
// dark subject to white.
const EFFECTIVE_GAMMA_FLOOR = 0.3;

const ANALYSIS_LONG_SIDE = 256;

export interface Luminance {
  /** Median luminance of the outer ring of the crop, 0 to 255. */
  border: number;
  /** Mean luminance of the middle half of the crop, 0 to 255. */
  centre: number;
}

export type Finish = { kind: "lift"; gamma: number } | { kind: "black-point"; blackPoint: number };

/**
 * Tightest box around every pixel at or above `threshold`, or null when there is
 * none. `alpha` is one byte per pixel, row-major.
 */
export function alphaBoundingBox(
  alpha: Uint8Array,
  width: number,
  height: number,
  threshold = SUBJECT_ALPHA_THRESHOLD,
): CropBox | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (alpha[row + x] < threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Rec. 601 luma of one 8-bit RGB pixel. */
function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Border median and centre mean luminance of an RGB(A) image, measured on a
 * downscale so a 40 MP original costs the same as a thumbnail. Transparent
 * pixels count as white.
 */
export async function measureLuminance(image: Buffer): Promise<Luminance> {
  const { data, info } = await sharp(image)
    .flatten({ background: "#ffffff" })
    .resize({ width: ANALYSIS_LONG_SIDE, height: ANALYSIS_LONG_SIDE, fit: "inside" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return lumaOfRaw(data, info.width, info.height, info.channels);
}

export function lumaOfRaw(
  data: Uint8Array,
  width: number,
  height: number,
  channels: number,
): Luminance {
  const at = (x: number, y: number) => {
    const i = (y * width + x) * channels;
    return channels >= 3 ? luma(data[i], data[i + 1], data[i + 2]) : data[i];
  };
  const ring = Math.max(1, Math.round(Math.min(width, height) * 0.04));
  const border: number[] = [];
  let centreSum = 0;
  let centreCount = 0;
  const cx0 = Math.floor(width / 4);
  const cx1 = Math.ceil((width * 3) / 4);
  const cy0 = Math.floor(height / 4);
  const cy1 = Math.ceil((height * 3) / 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < ring || y < ring || x >= width - ring || y >= height - ring) {
        border.push(at(x, y));
      } else if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centreSum += at(x, y);
        centreCount++;
      }
    }
  }
  border.sort((a, b) => a - b);
  const median = border.length > 0 ? border[Math.floor(border.length / 2)] : 0;
  // A crop too thin to have an interior has only its border to measure.
  const centre = centreCount > 0 ? centreSum / centreCount : median;
  return { border: median, centre };
}

/**
 * Pick the finishing move from the measured luminance.
 *
 * A normal backdrop gets a gamma lift chosen from the subject's brightness:
 * g = clamp(0.62 + 0.0011 * centre, 0.66, 0.88). Dark subjects get the most
 * lift and bright porcelain barely moves. The strength multiplier scales the
 * lift (1 - g), so 0 is a no-op and 1 is the calibrated rule.
 *
 * A black backdrop gets no lift, since brightening it turns studio black into
 * grey. The prototype pulled the black point to 20, which took the glassware
 * shot from 14/32 to 0/20 while the hand edit kept 15/34: the retoucher left a
 * little grey in the blacks. This pulls a quarter of the way to the backdrop
 * instead, capped at the prototype's 20, so the backdrop stays about three
 * quarters as bright and the subject loses only a few levels.
 */
export function chooseFinish(lum: Luminance, strength: number): Finish {
  if (lum.border < DARK_BACKDROP_LUMA) {
    return {
      kind: "black-point",
      blackPoint: Math.min(MAX_BLACK_POINT, Math.round(lum.border / 4)),
    };
  }
  const base = Math.min(GAMMA_MAX, Math.max(GAMMA_MIN, 0.62 + 0.0011 * lum.centre));
  const gamma = Math.max(EFFECTIVE_GAMMA_FLOOR, 1 - (1 - base) * strength);
  return { kind: "lift", gamma };
}

/** Lookup table for a finish: 256 entries at 8 bits, 65536 at 16. */
export function buildLut(finish: Finish, bits: 8 | 16 = 8): Uint8Array | Uint16Array {
  const max = bits === 16 ? 65535 : 255;
  const lut = bits === 16 ? new Uint16Array(max + 1) : new Uint8Array(max + 1);
  for (let v = 0; v <= max; v++) {
    if (finish.kind === "lift") {
      lut[v] = Math.round(max * (v / max) ** finish.gamma);
    } else {
      // The black point is an 8-bit level, so it scales with the depth.
      const black = (finish.blackPoint / 255) * max;
      lut[v] = Math.max(0, Math.round(((v - black) / (max - black)) * max));
    }
  }
  return lut;
}

/** Map the colour channels of raw pixel data through `lut`, leaving alpha alone. */
export function applyLut(
  data: Uint8Array | Uint16Array,
  channels: number,
  lut: Uint8Array | Uint16Array,
): void {
  const colour = channels === 2 || channels === 4 ? channels - 1 : channels;
  for (let i = 0; i < data.length; i += channels) {
    for (let c = 0; c < colour; c++) data[i + c] = lut[data[i + c]];
  }
}

/**
 * Apply the finish at full resolution. A 16-bit source is read and written at
 * 16 bits so its extra tonal range survives into a PNG; everything else is read
 * as 8-bit sRGB(A), so a CMYK source goes through the same table.
 */
export async function finishPixels(image: Buffer, finish: Finish): Promise<Buffer> {
  const sixteen = (await sharp(image).metadata()).depth === "ushort";
  if (sixteen) {
    const { data, info } = await sharp(image)
      .toColourspace("rgb16")
      .raw({ depth: "ushort" })
      .toBuffer({ resolveWithObject: true });
    // Copy into a fresh array: a Buffer's offset into the pool need not be 2-aligned.
    const pixels = new Uint16Array(data.byteLength / 2);
    Buffer.from(pixels.buffer).set(data);
    applyLut(pixels, info.channels, buildLut(finish, 16));
    // A Uint16Array is how sharp is told the raw input is 16-bit.
    return sharp(pixels, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })
      .toColourspace("rgb16")
      .png()
      .toBuffer();
  }
  const { data, info } = await sharp(image)
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  applyLut(data, info.channels, buildLut(finish));
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .png()
    .toBuffer();
}

/**
 * `image` with `alpha` as its only alpha channel. The cutout from background
 * removal carries RGB that went down to 2048 px for inference and back up, so a
 * large photo's subject comes out soft; this takes the colour from the original
 * crop and only the mask from the cutout. `alpha` is one byte per pixel at the
 * size of `image`.
 */
export async function withAlpha(image: Buffer, alpha: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4);
  for (let p = 0; p < info.width * info.height; p++) {
    rgba[p * 4] = data[p * 3];
    rgba[p * 4 + 1] = data[p * 3 + 1];
    rgba[p * 4 + 2] = data[p * 3 + 2];
    rgba[p * 4 + 3] = alpha[p];
  }
  return sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}
