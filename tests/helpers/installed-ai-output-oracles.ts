import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeMedia } from "@snapotter/media-engine";
import AdmZip from "adm-zip";
import sharp from "sharp";
import { mp3SampleRate } from "../../apps/api/src/lib/stem-output.js";

const KNOWN_TRANSCRIPT_TERMS = [
  "quick",
  "brown",
  "fox",
  "lazy",
  "dog",
  "converts",
  "transcribes",
  "audio",
  "files",
  "quickly",
  "reliably",
];

function normalizedWords(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
}

function assertOracle(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Installed AI output oracle failed: ${message}`);
}

/** Require recognizable content from the committed CC0 speech fixture. */
export function expectKnownTranscript(text: string): void {
  assertOracle(text.trim().length > 20, "transcript is too short");
  const words = normalizedWords(text);
  const recognized = KNOWN_TRANSCRIPT_TERMS.filter((term) => words.has(term));
  assertOracle(
    recognized.length >= 3,
    `recognized only ${recognized.length} fixture terms: ${recognized.join(", ")}`,
  );
}

export function expectSrtArtifact(text: string): void {
  assertOracle(
    /(?:^|\r?\n)1\r?\n\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}\r?\n\S/u.test(text),
    "artifact does not contain a valid first SRT cue",
  );
}

export function expectVttArtifact(text: string): void {
  assertOracle(/^WEBVTT\r?\n/u.test(text), "artifact is missing its WEBVTT header");
  assertOracle(
    /\d{2}:\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}:\d{2}\.\d{3}/u.test(text),
    "artifact does not contain a valid VTT cue",
  );
}

interface RawRgbImage {
  data: Buffer;
  height: number;
  width: number;
}

interface RawRgbaImage {
  data: Buffer;
  hasAlpha: boolean;
  height: number;
  width: number;
}

async function rawRgba(buffer: Buffer): Promise<RawRgbaImage> {
  const image = sharp(buffer);
  const meta = await image.metadata();
  const { data, info } = await image
    .ensureAlpha()
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  assertOracle(info.channels === 4, `decoded image has ${info.channels} channels instead of RGBA`);
  return {
    data,
    hasAlpha: meta.hasAlpha === true,
    height: info.height,
    width: info.width,
  };
}

async function rawRgb(buffer: Buffer): Promise<RawRgbImage> {
  const { data, info } = await sharp(buffer)
    .removeAlpha()
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  assertOracle(info.channels === 3, `decoded image has ${info.channels} channels instead of RGB`);
  assertOracle(info.width > 0, "decoded image has no width");
  assertOracle(info.height > 0, "decoded image has no height");
  return { data, height: info.height, width: info.width };
}

function pixelDifference(before: RawRgbImage, after: RawRgbImage, pixel: number): number {
  const offset = pixel * 3;
  return Math.max(
    Math.abs(before.data[offset] - after.data[offset]),
    Math.abs(before.data[offset + 1] - after.data[offset + 1]),
    Math.abs(before.data[offset + 2] - after.data[offset + 2]),
  );
}

function expectSameDimensions(before: RawRgbImage, after: RawRgbImage): void {
  assertOracle(
    after.width === before.width && after.height === before.height,
    `output dimensions ${after.width}x${after.height} differ from input ${before.width}x${before.height}`,
  );
}

function luminance(image: RawRgbImage, x: number, y: number): number {
  const offset = (y * image.width + x) * 3;
  return (
    image.data[offset] * 0.2126 + image.data[offset + 1] * 0.7152 + image.data[offset + 2] * 0.0722
  );
}

function backgroundGradientEnergy(image: RawRgbImage): number {
  // The committed portrait fixture has only wall/window/plant background in
  // this upper-left ROI. Keeping this oracle fixture-specific prevents the
  // subject edge from masquerading as unblurred background detail.
  const right = Math.max(3, Math.floor(image.width * 0.35));
  const bottom = Math.max(3, Math.floor(image.height * 0.5));
  let energy = 0;
  let comparisons = 0;
  for (let y = 0; y < bottom - 1; y += 1) {
    for (let x = 0; x < right - 1; x += 1) {
      const current = luminance(image, x, y);
      energy += Math.abs(current - luminance(image, x + 1, y));
      energy += Math.abs(current - luminance(image, x, y + 1));
      comparisons += 2;
    }
  }
  return energy / comparisons;
}

/** Prove the decoded background region changed, rather than only the subject. */
export async function expectObservablePixelChange(input: Buffer, output: Buffer): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);

  let changedPixels = 0;
  let absoluteDifference = 0;
  let inspectedPixels = 0;
  const borderX = Math.max(1, Math.floor(before.width * 0.12));
  const borderY = Math.max(1, Math.floor(before.height * 0.12));
  for (let pixel = 0; pixel < before.width * before.height; pixel += 1) {
    const x = pixel % before.width;
    const y = Math.floor(pixel / before.width);
    const onBorder =
      x < borderX || x >= before.width - borderX || y < borderY || y >= before.height - borderY;
    if (!onBorder) continue;

    inspectedPixels += 1;
    const difference = pixelDifference(before, after, pixel);
    absoluteDifference += difference;
    if (difference >= 12) changedPixels += 1;
  }

  assertOracle(changedPixels / inspectedPixels > 0.08, "too few background pixels changed");
  assertOracle(
    absoluteDifference / inspectedPixels > 2,
    "background mean pixel difference is too small",
  );
}

/** Prove background detail was materially blurred, not just recolored. */
export async function expectBackgroundBlurEnergyReduced(
  input: Buffer,
  output: Buffer,
): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);
  const beforeEnergy = backgroundGradientEnergy(before);
  const afterEnergy = backgroundGradientEnergy(after);

  // The committed portrait's deliberately subject-free ROI measures about 1.65
  // with this decoder and formula. Keep the floor below that evidence while
  // still rejecting flat or nearly-flat fixtures that cannot prove a blur.
  assertOracle(beforeEnergy > 0.75, "portrait background does not contain measurable detail");
  assertOracle(
    afterEnergy / beforeEnergy < 0.7,
    `background high-frequency energy ratio ${afterEnergy / beforeEnergy} is not below 0.7`,
  );
}

/**
 * Prove the central subject in the committed portrait fixture survived the
 * operation. The region is deliberately inside the face, shirt, and tie so
 * expected mask-edge feathering cannot create false failures.
 */
export async function expectForegroundPreserved(input: Buffer, output: Buffer): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);

  const left = Math.floor(before.width * 0.4);
  const right = Math.ceil(before.width * 0.6);
  const top = Math.floor(before.height * 0.33);
  const bottom = Math.ceil(before.height * 0.73);
  let inspectedPixels = 0;
  let preservedPixels = 0;
  let absoluteDifference = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const difference = pixelDifference(before, after, y * before.width + x);
      inspectedPixels += 1;
      absoluteDifference += difference;
      if (difference <= 30) preservedPixels += 1;
    }
  }

  assertOracle(inspectedPixels > 0, "foreground region contains no pixels");
  assertOracle(preservedPixels / inspectedPixels > 0.8, "too few foreground pixels survived");
  assertOracle(
    absoluteDifference / inspectedPixels < 18,
    "foreground mean pixel difference is too large",
  );
}

/** Prove the requested red or red-to-blue replacement is visible in the output. */
export async function expectConfiguredBackground(
  output: Buffer,
  kind: "solid-red" | "red-blue-gradient",
): Promise<void> {
  const image = await rawRgb(output);
  const borderX = Math.max(1, Math.floor(image.width * 0.1));
  const borderY = Math.max(1, Math.floor(image.height * 0.1));
  let inspectedPixels = 0;
  let redPixels = 0;
  let bluePixels = 0;
  for (let pixel = 0; pixel < image.width * image.height; pixel += 1) {
    const x = pixel % image.width;
    const y = Math.floor(pixel / image.width);
    const onBorder =
      x < borderX || x >= image.width - borderX || y < borderY || y >= image.height - borderY;
    if (!onBorder) continue;

    inspectedPixels += 1;
    const offset = pixel * 3;
    const red = image.data[offset];
    const green = image.data[offset + 1];
    const blue = image.data[offset + 2];
    if (red >= 180 && red >= green * 2 && red >= blue * 2) redPixels += 1;
    if (blue >= 180 && blue >= red * 2 && blue >= green * 2) bluePixels += 1;
  }

  assertOracle(
    redPixels / inspectedPixels > (kind === "solid-red" ? 0.2 : 0.02),
    "requested red background is not visible at the image border",
  );
  if (kind === "red-blue-gradient") {
    assertOracle(
      bluePixels / inspectedPixels > 0.02,
      "requested blue gradient endpoint is not visible at the image border",
    );
  }
}

// ---------------------------------------------------------------------------
// Campaign master-20260724, AI lane. Oracles for the remaining bundle-gated
// tools. Every one of these has to be able to FAIL on a degenerate artifact,
// so each asserts something specific to the operation rather than "bytes came
// back". `expectNonDegenerateImage` is the shared floor: it rejects the four
// classic silent-success shapes (empty, undecodable, single-colour, fully
// transparent) and is applied before any tool-specific assertion.
// ---------------------------------------------------------------------------

export interface ImageStats {
  distinctColors: number;
  height: number;
  meanAlpha: number;
  meanLuma: number;
  opaqueFraction: number;
  stdLuma: number;
  transparentFraction: number;
  width: number;
}

/** Decode once and report the numbers every degeneracy check needs. */
export async function imageStats(buffer: Buffer): Promise<ImageStats> {
  const image = await rawRgba(buffer);
  const pixels = image.width * image.height;
  const colors = new Set<number>();
  let sumLuma = 0;
  let sumLumaSq = 0;
  let sumAlpha = 0;
  let transparent = 0;
  let opaque = 0;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const offset = pixel * 4;
    const r = image.data[offset];
    const g = image.data[offset + 1];
    const b = image.data[offset + 2];
    const a = image.data[offset + 3];
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    sumLuma += luma;
    sumLumaSq += luma * luma;
    sumAlpha += a;
    if (a <= 8) transparent += 1;
    if (a >= 247) opaque += 1;
    if (colors.size < 4096) colors.add((r << 16) | (g << 8) | b);
  }
  const meanLuma = sumLuma / pixels;
  return {
    distinctColors: colors.size,
    height: image.height,
    meanAlpha: sumAlpha / pixels,
    meanLuma,
    opaqueFraction: opaque / pixels,
    stdLuma: Math.sqrt(Math.max(0, sumLumaSq / pixels - meanLuma * meanLuma)),
    transparentFraction: transparent / pixels,
    width: image.width,
  };
}

/**
 * Reject the four silent-success shapes an AI tool can return when its model
 * did not actually run: nothing, garbage, a flat fill, or a fully erased frame.
 */
export async function expectNonDegenerateImage(output: Buffer): Promise<ImageStats> {
  assertOracle(output.length > 0, "artifact is empty");
  let stats: ImageStats;
  try {
    stats = await imageStats(output);
  } catch (error) {
    throw new Error(
      `Installed AI output oracle failed: artifact is not decodable (${String(error)})`,
    );
  }
  assertOracle(stats.width > 0 && stats.height > 0, "artifact has no pixels");
  assertOracle(stats.transparentFraction < 0.995, "artifact is fully transparent");
  assertOracle(
    stats.distinctColors > 3,
    `artifact has only ${stats.distinctColors} distinct colours`,
  );
  assertOracle(stats.stdLuma > 1.5, `artifact luminance is flat (std ${stats.stdLuma.toFixed(2)})`);
  assertOracle(
    !(stats.meanLuma < 3 && stats.stdLuma < 6),
    `artifact is effectively all black (mean ${stats.meanLuma.toFixed(2)})`,
  );
  return stats;
}

/**
 * Background removal: the border must become mostly transparent while the
 * central subject stays opaque. A model that no-ops leaves the border opaque;
 * one that fails open erases everything.
 */
export async function expectBackgroundCutOut(output: Buffer): Promise<void> {
  const image = await rawRgba(output);
  assertOracle(image.hasAlpha, "cut-out artifact has no alpha channel");
  const borderX = Math.max(1, Math.floor(image.width * 0.06));
  const borderY = Math.max(1, Math.floor(image.height * 0.06));
  let borderPixels = 0;
  let borderTransparent = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const onBorder =
        x < borderX || x >= image.width - borderX || y < borderY || y >= image.height - borderY;
      if (!onBorder) continue;
      borderPixels += 1;
      if (image.data[(y * image.width + x) * 4 + 3] <= 16) borderTransparent += 1;
    }
  }
  const left = Math.floor(image.width * 0.42);
  const right = Math.ceil(image.width * 0.58);
  const top = Math.floor(image.height * 0.35);
  const bottom = Math.ceil(image.height * 0.7);
  let centerPixels = 0;
  let centerOpaque = 0;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      centerPixels += 1;
      if (image.data[(y * image.width + x) * 4 + 3] >= 200) centerOpaque += 1;
    }
  }
  assertOracle(
    borderTransparent / borderPixels > 0.5,
    `only ${((borderTransparent / borderPixels) * 100).toFixed(1)}% of the border became transparent`,
  );
  assertOracle(
    centerOpaque / centerPixels > 0.8,
    `subject was erased too: only ${((centerOpaque / centerPixels) * 100).toFixed(1)}% of the centre stayed opaque`,
  );
}

/** Upscaling must actually enlarge the raster by roughly the requested factor. */
export async function expectUpscaled(
  input: Buffer,
  output: Buffer,
  minFactor: number,
): Promise<void> {
  const [before, after] = await Promise.all([imageStats(input), imageStats(output)]);
  const factor = after.width / before.width;
  assertOracle(
    factor >= minFactor - 0.05,
    `output is ${after.width}x${after.height}, only ${factor.toFixed(2)}x the ${before.width}x${before.height} input`,
  );
  assertOracle(
    Math.abs(after.height / before.height - factor) < 0.1,
    "aspect ratio was not preserved by the upscale",
  );
}

/** Colorization must introduce chroma into a near-grayscale input. */
export async function expectColorAdded(input: Buffer, output: Buffer): Promise<void> {
  const chroma = async (buffer: Buffer): Promise<number> => {
    const image = await rawRgb(buffer);
    let total = 0;
    const pixels = image.width * image.height;
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      const offset = pixel * 3;
      const r = image.data[offset];
      const g = image.data[offset + 1];
      const b = image.data[offset + 2];
      total += Math.max(r, g, b) - Math.min(r, g, b);
    }
    return total / pixels;
  };
  const [before, after] = await Promise.all([chroma(input), chroma(output)]);
  assertOracle(
    before < 12,
    `input is not grayscale enough to prove colorization (chroma ${before.toFixed(2)})`,
  );
  assertOracle(
    after > before + 6,
    `output chroma ${after.toFixed(2)} is not meaningfully above the input's ${before.toFixed(2)}`,
  );
}

/** Any operation that must visibly rewrite pixels without resizing the raster. */
export async function expectSameSizeButChanged(
  input: Buffer,
  output: Buffer,
  minChangedFraction = 0.01,
): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);
  let changed = 0;
  const pixels = before.width * before.height;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    if (pixelDifference(before, after, pixel) >= 8) changed += 1;
  }
  assertOracle(
    changed / pixels >= minChangedFraction,
    `only ${((changed / pixels) * 100).toFixed(3)}% of pixels changed, below the ${(minChangedFraction * 100).toFixed(2)}% floor`,
  );
}

/** Prove a specific rectangle was rewritten, e.g. an eraser mask region. */
export async function expectRegionRewritten(
  input: Buffer,
  output: Buffer,
  region: { height: number; left: number; top: number; width: number },
): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);
  let inside = 0;
  let insideChanged = 0;
  for (let y = region.top; y < region.top + region.height; y += 1) {
    for (let x = region.left; x < region.left + region.width; x += 1) {
      if (x < 0 || y < 0 || x >= before.width || y >= before.height) continue;
      inside += 1;
      if (pixelDifference(before, after, y * before.width + x) >= 10) insideChanged += 1;
    }
  }
  assertOracle(inside > 0, "requested region lies outside the image");
  assertOracle(
    insideChanged / inside > 0.35,
    `only ${((insideChanged / inside) * 100).toFixed(1)}% of the masked region changed`,
  );
}

/**
 * Text watermark removal: the configured band must lose the high-frequency
 * edges of the printed text, while the rest of the photo stays intact. A no-op
 * leaves the band's edge energy unchanged; replacing the whole image fails the
 * preservation check below the band; blurring the band fails the blur check.
 */
export async function expectTextWatermarkRemoved(
  input: Buffer,
  output: Buffer,
  region: Readonly<{ height: number; width: number; x: number; y: number }>,
): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  expectSameDimensions(before, after);

  const left = Math.min(before.width - 1, Math.max(0, Math.round(region.x * before.width)));
  const top = Math.min(before.height - 1, Math.max(0, Math.round(region.y * before.height)));
  const right = Math.min(
    before.width,
    Math.max(left + 1, Math.round((region.x + region.width) * before.width)),
  );
  const bottom = Math.min(
    before.height,
    Math.max(top + 1, Math.round((region.y + region.height) * before.height)),
  );
  const edgeEnergy = (image: RawRgbImage): { comparisons: number; energy: number } => {
    let energy = 0;
    let comparisons = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const current = luminance(image, x, y);
        if (x + 1 < right) {
          energy += Math.abs(current - luminance(image, x + 1, y));
          comparisons += 1;
        }
        if (y + 1 < bottom) {
          energy += Math.abs(current - luminance(image, x, y + 1));
          comparisons += 1;
        }
      }
    }
    return { comparisons, energy };
  };

  const beforeEdges = edgeEnergy(before);
  const afterEdges = edgeEnergy(after);
  assertOracle(beforeEdges.comparisons > 0, "watermark band lies outside the image");
  assertOracle(
    beforeEdges.energy / beforeEdges.comparisons > 1.5,
    "input watermark band has no measurable text edges to remove",
  );
  const ratio =
    afterEdges.energy / afterEdges.comparisons / (beforeEdges.energy / beforeEdges.comparisons);
  assertOracle(
    ratio < 0.55,
    `watermark band high-frequency energy ratio ${ratio.toFixed(3)} is not below 0.55`,
  );

  // The fixed-region mask stops at the band, so every row below it must stay
  // materially unchanged.
  const preservedTop = bottom;
  let changed = 0;
  let inspected = 0;
  let totalDifference = 0;
  for (let y = preservedTop; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const difference = pixelDifference(before, after, y * before.width + x);
      inspected += 1;
      totalDifference += difference;
      if (difference >= 10) changed += 1;
    }
  }
  assertOracle(inspected > 0, "no pixels remain below the watermark band");
  assertOracle(
    changed / inspected < 0.01,
    `${((changed / inspected) * 100).toFixed(2)}% of pixels below the watermark band changed`,
  );
  assertOracle(
    totalDifference / inspected < 2,
    `mean pixel difference below the watermark band is ${(totalDifference / inspected).toFixed(2)}`,
  );

  // Reject a blurred copy of the band masquerading as erasure.
  const bandWidth = right - left;
  const bandHeight = bottom - top;
  let closestBlur = Number.POSITIVE_INFINITY;
  for (const sigma of [2, 4, 8, 12, 16, 20, 24, 32, 48, 64]) {
    const { data: blurred, info } = await sharp(input)
      .extract({ left, top, width: bandWidth, height: bandHeight })
      .blur(sigma)
      .removeAlpha()
      .toColorspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    assertOracle(
      info.channels === 3 && info.width === bandWidth && info.height === bandHeight,
      "failed to build the watermark blur reference",
    );
    let difference = 0;
    let compared = 0;
    for (let y = 0; y < bandHeight; y += 1) {
      for (let x = 0; x < bandWidth; x += 1) {
        const afterOffset = ((top + y) * after.width + (left + x)) * 3;
        const blurOffset = (y * bandWidth + x) * 3;
        for (let channel = 0; channel < 3; channel += 1) {
          difference += Math.abs(after.data[afterOffset + channel] - blurred[blurOffset + channel]);
          compared += 1;
        }
      }
    }
    closestBlur = Math.min(closestBlur, difference / compared);
  }
  assertOracle(
    closestBlur > 1.5,
    `watermark band looks like a blurred copy of the input (mean difference ${closestBlur.toFixed(2)})`,
  );
}

/** Noise removal / restoration: high-frequency energy must fall. */
export async function expectHighFrequencyEnergyReduced(
  input: Buffer,
  output: Buffer,
  maxRatio = 0.95,
): Promise<void> {
  const energy = async (buffer: Buffer): Promise<number> => {
    const image = await rawRgb(buffer);
    let total = 0;
    let comparisons = 0;
    for (let y = 0; y < image.height - 1; y += 1) {
      for (let x = 0; x < image.width - 1; x += 1) {
        const current = luminance(image, x, y);
        total += Math.abs(current - luminance(image, x + 1, y));
        total += Math.abs(current - luminance(image, x, y + 1));
        comparisons += 2;
      }
    }
    return total / comparisons;
  };
  const [before, after] = await Promise.all([energy(input), energy(output)]);
  assertOracle(before > 0.5, "input has no measurable high-frequency detail");
  assertOracle(
    after / before < maxRatio,
    `high-frequency energy ratio ${(after / before).toFixed(3)} is not below ${maxRatio}`,
  );
}

/** Smart crop must return a strictly smaller raster than it was given. */
export async function expectCropped(input: Buffer, output: Buffer): Promise<void> {
  const [before, after] = await Promise.all([imageStats(input), imageStats(output)]);
  assertOracle(
    after.width < before.width || after.height < before.height,
    `output ${after.width}x${after.height} is not smaller than the ${before.width}x${before.height} input`,
  );
  assertOracle(after.width >= 16 && after.height >= 16, "crop collapsed to a degenerate size");
}

/** Canvas expansion must grow the raster on the requested sides. */
export async function expectCanvasExpanded(
  input: Buffer,
  output: Buffer,
  extend: { bottom: number; left: number; right: number; top: number },
): Promise<void> {
  const [before, after] = await Promise.all([imageStats(input), imageStats(output)]);
  assertOracle(
    after.width === before.width + extend.left + extend.right,
    `output width ${after.width} does not equal ${before.width} + ${extend.left} + ${extend.right}`,
  );
  assertOracle(
    after.height === before.height + extend.top + extend.bottom,
    `output height ${after.height} does not equal ${before.height} + ${extend.top} + ${extend.bottom}`,
  );
}

/** Red-eye removal must cut the count of saturated-red pixels. */
export async function expectRedPixelsReduced(input: Buffer, output: Buffer): Promise<void> {
  const redCount = async (buffer: Buffer): Promise<number> => {
    const image = await rawRgb(buffer);
    let count = 0;
    const pixels = image.width * image.height;
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      const offset = pixel * 3;
      const r = image.data[offset];
      const g = image.data[offset + 1];
      const b = image.data[offset + 2];
      if (r >= 120 && r >= g * 2 && r >= b * 2) count += 1;
    }
    return count;
  };
  const [before, after] = await Promise.all([redCount(input), redCount(output)]);
  assertOracle(before > 0, "input contains no saturated-red pixels to remove");
  assertOracle(
    after < before,
    `saturated-red pixel count did not fall (${before} before, ${after} after)`,
  );
}

/** OCR: require the specific known words from the committed fixture. */
export function expectRecognizedTerms(
  text: string,
  terms: readonly string[],
  minimum: number,
): void {
  const words = normalizedWords(text);
  const recognized = terms.filter((term) => words.has(term.toLowerCase()));
  assertOracle(
    recognized.length >= minimum,
    `recognized ${recognized.length}/${terms.length} expected terms (need ${minimum}): ${recognized.join(", ")}`,
  );
}

/** OCR Japanese: require real CJK/kana codepoints, not latin transliteration. */
export function expectJapaneseScript(text: string, minimumChars = 4): void {
  const matches = text.match(/[぀-ゟ゠-ヿ一-鿿ｦ-ﾝ]/gu) ?? [];
  assertOracle(
    matches.length >= minimumChars,
    `found only ${matches.length} Japanese codepoints in the transcript`,
  );
}

/** Animated cut-outs must stay animated: a single-frame result is a regression. */
export async function expectAnimatedFrames(output: Buffer, minimumFrames = 2): Promise<void> {
  const meta = await sharp(output, { pages: -1 }).metadata();
  const pages = meta.pages ?? 1;
  assertOracle(
    pages >= minimumFrames,
    `artifact has ${pages} frame(s), expected at least ${minimumFrames}`,
  );
}

function parseHexRgb(value: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(value);
  assertOracle(match !== null, `invalid backdrop colour ${value}`);
  return [
    Number.parseInt(match[1], 16),
    Number.parseInt(match[2], 16),
    Number.parseInt(match[3], 16),
  ];
}

function evenlySpaced<T>(values: readonly T[], limit: number): T[] {
  if (values.length <= limit) return [...values];
  const result: T[] = [];
  for (let index = 0; index < limit; index += 1) {
    result.push(values[Math.floor((index * (values.length - 1)) / (limit - 1))]);
  }
  return result;
}

/**
 * Verify a sampled output region matches a crop of the input under a monotone
 * per-pixel channel transform (the finish lift). The same transform applies to
 * every channel, so equal input levels must produce equal output levels and
 * input order must not invert by more than the compression slack.
 */
function outputMatchesInputCrop(
  before: RawRgbImage,
  after: RawRgbImage,
  crop: { dx: number; dy: number },
  pixels: readonly number[],
): boolean {
  const pairs: Array<[number, number]> = [];
  let absoluteDifference = 0;
  let inputSum = 0;
  let inputSumSq = 0;
  let outputSum = 0;
  let outputSumSq = 0;
  let crossSum = 0;
  for (const pixel of pixels) {
    const x = pixel % after.width;
    const y = Math.floor(pixel / after.width);
    const inputOffset = ((crop.dy + y) * before.width + (crop.dx + x)) * 3;
    const outputOffset = pixel * 3;
    for (let channel = 0; channel < 3; channel += 1) {
      const inputValue = before.data[inputOffset + channel];
      const outputValue = after.data[outputOffset + channel];
      pairs.push([inputValue, outputValue]);
      absoluteDifference += Math.abs(inputValue - outputValue);
      inputSum += inputValue;
      inputSumSq += inputValue * inputValue;
      outputSum += outputValue;
      outputSumSq += outputValue * outputValue;
      crossSum += inputValue * outputValue;
    }
  }
  if (pairs.length === 0) return false;
  const count = pairs.length;
  const inputDenominator = count * inputSumSq - inputSum * inputSum;
  const outputDenominator = count * outputSumSq - outputSum * outputSum;
  const correlation =
    inputDenominator > 1e-6 && outputDenominator > 1e-6
      ? (count * crossSum - inputSum * outputSum) / Math.sqrt(inputDenominator * outputDenominator)
      : 0;
  const direct = absoluteDifference / count;
  if (direct > 16 && correlation < 0.85) return false;

  pairs.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let violations = 0;
  let index = 0;
  while (index < pairs.length) {
    let end = index + 1;
    while (end < pairs.length && pairs[end][0] === pairs[index][0]) end += 1;
    if (pairs[end - 1][1] - pairs[index][1] > 40) violations += end - index;
    index = end;
  }
  for (let i = 1; i < pairs.length; i += 1) {
    if (pairs[i][1] < pairs[i - 1][1] - 32) violations += 1;
  }
  return violations / pairs.length <= 0.15;
}

/**
 * Product photo finish: the subject must be cropped below the source raster,
 * subject pixels must come from a matching crop of the input, and a colour
 * backdrop must appear behind a still-visible subject. With `backdrop: keep`
 * the whole cropped raster must come from the input.
 */
export async function expectProductPhotoFinished(
  input: Buffer,
  output: Buffer,
  options: Readonly<{ backdrop: "color" | "keep"; backgroundColor?: string }> = {
    backdrop: "color",
    backgroundColor: "#ff0000",
  },
): Promise<void> {
  const [before, after] = await Promise.all([rawRgb(input), rawRgb(output)]);
  assertOracle(
    after.width <= before.width && after.height <= before.height,
    `product photo output ${after.width}x${after.height} is larger than input ${before.width}x${before.height}`,
  );
  assertOracle(
    after.width < before.width || after.height < before.height,
    "product photo output was not cropped around the subject",
  );

  const pixels = after.width * after.height;
  const backdropColor =
    options.backdrop === "color" ? parseHexRgb(options.backgroundColor ?? "#ff0000") : null;
  const isBackdrop = (pixel: number): boolean => {
    if (backdropColor === null) return false;
    const offset = pixel * 3;
    return (
      Math.abs(after.data[offset] - backdropColor[0]) <= 48 &&
      Math.abs(after.data[offset + 1] - backdropColor[1]) <= 48 &&
      Math.abs(after.data[offset + 2] - backdropColor[2]) <= 48
    );
  };
  if (backdropColor !== null) {
    let backdrop = 0;
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      if (isBackdrop(pixel)) backdrop += 1;
    }
    const backdropFraction = backdrop / pixels;
    assertOracle(
      backdropFraction > 0.1,
      `${options.backgroundColor ?? "#ff0000"} backdrop covers only ${(backdropFraction * 100).toFixed(1)}% of the product photo`,
    );
    assertOracle(
      backdropFraction < 0.85,
      `${options.backgroundColor ?? "#ff0000"} backdrop covers ${(backdropFraction * 100).toFixed(1)}% of the product photo, leaving too little subject`,
    );
  }

  const stride = Math.max(1, Math.floor(pixels / 4096));
  const subjectPixels: number[] = [];
  for (let pixel = 0; pixel < pixels; pixel += stride) {
    if (!isBackdrop(pixel)) subjectPixels.push(pixel);
  }
  assertOracle(
    subjectPixels.length > 0,
    "product photo has no subject pixels outside the backdrop",
  );

  const samples = evenlySpaced(subjectPixels, 64).map((pixel) => ({
    x: pixel % after.width,
    y: Math.floor(pixel / after.width),
    r: after.data[pixel * 3],
    g: after.data[pixel * 3 + 1],
    b: after.data[pixel * 3 + 2],
  }));
  const valueCount = samples.length * 3;
  let outputSum = 0;
  let outputSumSq = 0;
  for (const sample of samples) {
    outputSum += sample.r + sample.g + sample.b;
    outputSumSq += sample.r * sample.r + sample.g * sample.g + sample.b * sample.b;
  }
  const outputDenominator = valueCount * outputSumSq - outputSum * outputSum;

  let bestDirect = { dx: 0, dy: 0, score: Number.POSITIVE_INFINITY };
  let bestCorrelation = { dx: 0, dy: 0, score: Number.NEGATIVE_INFINITY };
  const maxDx = before.width - after.width;
  const maxDy = before.height - after.height;
  for (let dy = 0; dy <= maxDy; dy += 1) {
    for (let dx = 0; dx <= maxDx; dx += 1) {
      let absoluteDifference = 0;
      let inputSum = 0;
      let inputSumSq = 0;
      let crossSum = 0;
      for (const sample of samples) {
        const offset = ((dy + sample.y) * before.width + (dx + sample.x)) * 3;
        const x0 = before.data[offset];
        const x1 = before.data[offset + 1];
        const x2 = before.data[offset + 2];
        absoluteDifference +=
          Math.abs(x0 - sample.r) + Math.abs(x1 - sample.g) + Math.abs(x2 - sample.b);
        inputSum += x0 + x1 + x2;
        inputSumSq += x0 * x0 + x1 * x1 + x2 * x2;
        crossSum += x0 * sample.r + x1 * sample.g + x2 * sample.b;
      }
      const direct = absoluteDifference / valueCount;
      if (direct < bestDirect.score) bestDirect = { dx, dy, score: direct };
      const inputDenominator = valueCount * inputSumSq - inputSum * inputSum;
      if (outputDenominator > 1e-6 && inputDenominator > 1e-6) {
        const correlation =
          (valueCount * crossSum - inputSum * outputSum) /
          Math.sqrt(inputDenominator * outputDenominator);
        if (correlation > bestCorrelation.score) bestCorrelation = { dx, dy, score: correlation };
      }
    }
  }

  const verificationPixels = evenlySpaced(subjectPixels, 256);
  const candidates = [
    { dx: bestDirect.dx, dy: bestDirect.dy },
    { dx: bestCorrelation.dx, dy: bestCorrelation.dy },
  ];
  const matched = candidates.some((candidate) =>
    outputMatchesInputCrop(before, after, candidate, verificationPixels),
  );
  assertOracle(matched, "product photo subject pixels do not match any crop of the input");
}

/** Upscale Video: dimensions scale exactly, and timing plus audio survive. */
export async function expectVideoUpscaled(
  input: Buffer,
  output: Buffer,
  scale: number,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "ai-video-oracle-"));
  try {
    const inputPath = join(dir, "input.video");
    const outputPath = join(dir, "output.video");
    await Promise.all([writeFile(inputPath, input), writeFile(outputPath, output)]);
    const [before, after] = await Promise.all([probeMedia(inputPath), probeMedia(outputPath)]);
    const beforeVideo = before.streams.find((s) => s.type === "video" && !s.attachedPic);
    const afterVideo = after.streams.find((s) => s.type === "video" && !s.attachedPic);
    assertOracle(beforeVideo !== undefined, "input clip has no readable video stream");
    assertOracle(
      beforeVideo.width !== undefined && beforeVideo.height !== undefined,
      "input clip has no readable video dimensions",
    );
    assertOracle(afterVideo !== undefined, "output clip has no readable video stream");
    assertOracle(
      afterVideo.width !== undefined && afterVideo.height !== undefined,
      "output clip has no readable video dimensions",
    );
    assertOracle(
      afterVideo.width === beforeVideo.width * scale &&
        afterVideo.height === beforeVideo.height * scale,
      `output video is ${afterVideo.width}x${afterVideo.height}, expected ${beforeVideo.width * scale}x${beforeVideo.height * scale}`,
    );
    assertOracle(beforeVideo.fps !== undefined, "input clip has no readable frame rate");
    assertOracle(afterVideo.fps !== undefined, "output clip has no readable frame rate");
    assertOracle(
      Math.abs(afterVideo.fps - beforeVideo.fps) <= 0.1,
      `output frame rate ${afterVideo.fps} fps differs from input ${beforeVideo.fps} fps`,
    );
    assertOracle(before.durationS !== null, "input clip has no readable duration");
    assertOracle(after.durationS !== null, "output clip has no readable duration");
    const tolerance = Math.max(0.25, before.durationS * 0.1);
    assertOracle(
      Math.abs(after.durationS - before.durationS) <= tolerance,
      `output duration ${after.durationS}s differs from input ${before.durationS}s`,
    );
    const beforeAudio = before.streams.filter((s) => s.type === "audio");
    const afterAudio = after.streams.filter((s) => s.type === "audio");
    assertOracle(
      afterAudio.length === beforeAudio.length,
      `output has ${afterAudio.length} audio stream(s), input had ${beforeAudio.length}`,
    );
    for (let index = 0; index < beforeAudio.length; index += 1) {
      const source = beforeAudio[index];
      const target = afterAudio[index];
      if (source.durationS !== undefined && target.durationS !== undefined) {
        const audioTolerance = Math.max(0.25, source.durationS * 0.1);
        assertOracle(
          Math.abs(target.durationS - source.durationS) <= audioTolerance,
          `output audio stream ${index + 1} duration ${target.durationS}s differs from input ${source.durationS}s`,
        );
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Alt text: one short sentence that names fixture-specific content. */
export function expectAltTextCaption(text: string, terms: readonly string[], minimum = 1): void {
  const caption = text.trim();
  assertOracle(caption.length >= 12, "caption is too short");
  assertOracle(
    caption.length <= 80,
    `caption is ${caption.length} chars, over the 80-char short limit`,
  );
  assertOracle(!/[\r\n]/u.test(caption), "caption is not a single line");
  assertOracle(/[.!?]$/u.test(caption), "caption does not end with sentence punctuation");
  const sentenceEnds = caption.match(/[.!?]+["'”’)\]]*(?=\s|$)/gu) ?? [];
  assertOracle(sentenceEnds.length === 1, "caption is not a single sentence");
  expectRecognizedTerms(caption, terms, minimum);
}

/**
 * Stem separation: the archive carries every named stem for the requested
 * mode, each a decodable audio file matching the input's duration and rate.
 */
export async function expectStemSeparationArchive(
  input: Buffer,
  output: Buffer,
  options: Readonly<{
    base: string;
    inputFormat: "flac" | "mp3" | "wav";
    format: "flac" | "mp3" | "wav";
    mode: "four-stem" | "two-stem";
  }>,
): Promise<void> {
  const stems =
    options.mode === "four-stem"
      ? ["drums", "bass", "other", "vocals"]
      : ["vocals", "accompaniment"];
  const expected = stems.map((stem) => `${options.base}_${stem}.${options.format}`).sort();
  const dir = await mkdtemp(join(tmpdir(), "ai-stem-oracle-"));
  try {
    const inputPath = join(dir, `input.${options.inputFormat}`);
    await writeFile(inputPath, input);
    const inputInfo = await probeMedia(inputPath);
    const inputAudio = inputInfo.streams.find((s) => s.type === "audio");
    assertOracle(inputAudio !== undefined, "input fixture has no readable audio stream");
    assertOracle(inputAudio.sampleRate !== undefined, "input fixture has no readable sample rate");

    const zip = new AdmZip(output);
    const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
    const names = entries.map((entry) => entry.entryName).sort();
    assertOracle(
      JSON.stringify(names) === JSON.stringify(expected),
      `archive entries ${names.join(", ")} do not match expected ${expected.join(", ")}`,
    );

    for (const entry of entries) {
      const data = entry.getData();
      assertOracle(data.length > 1_000, `${entry.entryName} is only ${data.length} bytes`);
      const safeName = entry.entryName.replace(/[^A-Za-z0-9._-]/gu, "_");
      const memberPath = join(dir, safeName);
      await writeFile(memberPath, data);
      const info = await probeMedia(memberPath);
      const audio = info.streams.find((s) => s.type === "audio");
      assertOracle(audio !== undefined, `${entry.entryName} has no audio stream`);
      assertOracle(
        audio.sampleRate !== undefined,
        `${entry.entryName} has no readable sample rate`,
      );
      const expectedRate =
        options.format === "mp3" ? mp3SampleRate(inputAudio.sampleRate) : inputAudio.sampleRate;
      assertOracle(
        audio.sampleRate === expectedRate,
        `${entry.entryName} is ${audio.sampleRate} Hz, expected ${expectedRate} Hz (input was ${inputAudio.sampleRate} Hz)`,
      );
      if (inputInfo.durationS !== null && inputInfo.durationS > 0) {
        const duration = audio.durationS ?? info.durationS;
        const tolerance = Math.max(0.25, inputInfo.durationS * 0.05);
        assertOracle(
          duration !== null &&
            duration !== undefined &&
            Math.abs(duration - inputInfo.durationS) <= tolerance,
          `${entry.entryName} duration ${duration ?? "unknown"}s differs from input ${inputInfo.durationS}s`,
        );
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
