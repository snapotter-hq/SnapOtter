import {
  formatTargetKb,
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_OUTPUT_PIXELS,
  ToolInputError,
} from "@snapotter/shared";
import sharp, { type Metadata } from "sharp";
import type { Sharp, SharpFormat } from "../types.js";

/**
 * Raise an image to a minimum file size (#1065).
 *
 * Some upload forms reject a file that is *too small* ("photo must be at least
 * 20 KB"). This is the inverse of target-size compression: it walks the
 * legitimate levers upward first, then, only for JPEG, tops the file up with a
 * comment segment so the result is still a normal image to every reader.
 */

/** Upscaling is bounded: past this the image stops looking like itself. */
const MAX_UPSCALE_FACTOR = 4;

/**
 * Padding is the last resort, so it is capped. A form floor is tens to a few
 * hundred KB; a megabyte of comment block means the floor is out of reach.
 */
const MAX_PADDING_BYTES = 1_048_576;

/**
 * A natural (re-encoded) result may sit a little above the floor, but a big
 * overshoot wastes quality and bytes. Past this we pad a below-floor encode
 * instead, which lands exactly on the floor.
 */
function ceilingFor(floorBytes: number): number {
  return floorBytes + Math.max(1024, Math.floor(floorBytes * 0.1));
}

export interface IncreaseSizeOptions {
  /** The minimum file size, in bytes. */
  minSizeBytes: number;
  /** The container the route would write for this input. */
  format: SharpFormat;
  /** Keep every frame when the input is an animation. */
  animated?: boolean;
}

export interface IncreaseSizeResult {
  buffer: Buffer;
  /** True when the input already met the floor and was returned untouched. */
  alreadyAbove: boolean;
  /** Set when reaching the floor required scaling the pixels up. */
  upscaledTo?: { width: number; height: number };
  /** True when a JPEG comment segment topped the file up to the floor. */
  padded: boolean;
}

interface Dimensions {
  width: number;
  height: number;
}

interface Candidate {
  buffer: Buffer;
  /** Null means the input's own dimensions were kept. */
  dimensions: Dimensions | null;
}

function openSource(buffer: Buffer, animated: boolean): Sharp {
  return animated ? sharp(buffer, { animated: true }) : sharp(buffer);
}

function qualityCapable(format: SharpFormat): boolean {
  return format === "jpeg" || format === "webp" || format === "avif" || format === "jxl";
}

function encoderFor(format: SharpFormat, quality?: number): Record<string, unknown> | undefined {
  switch (format) {
    case "gif":
      return { reuse: false };
    case "tiff":
      return { compression: "lzw" };
    case "png":
      return undefined;
    case "avif":
      return { quality, effort: 4 };
    default:
      return { quality };
  }
}

async function encode(
  inputBuffer: Buffer,
  format: SharpFormat,
  quality: number | undefined,
  dimensions: Dimensions | null,
  animated: boolean,
): Promise<Buffer> {
  let pipeline = openSource(inputBuffer, animated);
  if (dimensions) pipeline = pipeline.resize(dimensions.width, dimensions.height);
  return await pipeline.toFormat(format, encoderFor(format, quality)).toBuffer();
}

/** Scaled dimensions for a factor, or null when the factor breaks a cap. */
function scaledDimensions(metadata: Metadata, factor: number, pages: number): Dimensions | null {
  const sourceWidth = metadata.width ?? 0;
  const sourceHeight = metadata.height ?? 0;
  if (sourceWidth === 0 || sourceHeight === 0) return null;
  const width = Math.round(sourceWidth * factor);
  const height = Math.round(sourceHeight * factor);
  if (width > MAX_RESIZE_OUTPUT_DIMENSION || height > MAX_RESIZE_OUTPUT_DIMENSION) return null;
  if (width * height * pages > MAX_RESIZE_OUTPUT_PIXELS) return null;
  return { width, height };
}

interface NaturalSearch {
  /** The smallest encode that reaches the floor, when one exists. */
  atOrAbove?: Candidate;
  /** The largest encode below the floor, used when padding is needed. */
  below?: Candidate;
}

/**
 * The smallest quality that reaches the floor, or the largest encode below it.
 *
 * Quality is monotonic in size for these encoders, so a binary search finds the
 * lowest quality that still meets the floor and keeps the overshoot small.
 */
async function findNatural(
  inputBuffer: Buffer,
  format: SharpFormat,
  dimensions: Dimensions | null,
  floorBytes: number,
  animated: boolean,
): Promise<NaturalSearch> {
  if (!qualityCapable(format)) {
    const buffer = await encode(inputBuffer, format, undefined, dimensions, animated);
    return buffer.length >= floorBytes
      ? { atOrAbove: { buffer, dimensions } }
      : { below: { buffer, dimensions } };
  }

  const atFullQuality = await encode(inputBuffer, format, 100, dimensions, animated);
  if (atFullQuality.length < floorBytes) {
    return { below: { buffer: atFullQuality, dimensions } };
  }

  let low = 1;
  let high = 100;
  let best: Candidate = { buffer: atFullQuality, dimensions };
  let below: Candidate | undefined;

  while (low <= high) {
    const mid = Math.min(100, Math.max(1, Math.round((low + high) / 2)));
    const buffer = await encode(inputBuffer, format, mid, dimensions, animated);
    if (buffer.length >= floorBytes) {
      best = { buffer, dimensions };
      high = mid - 1;
    } else {
      if (!below || buffer.length > below.buffer.length) below = { buffer, dimensions };
      low = mid + 1;
    }
  }

  return { atOrAbove: best, below };
}

/**
 * Insert JPEG comment segments so the file reaches the floor without touching
 * the image data. Each segment is a standard `FF FE` marker with a length and
 * the comment payload, placed right after `SOI`; readers skip it. Returns null
 * when the input is not a JPEG or the padding would exceed the cap.
 */
function padJpeg(buffer: Buffer, deficit: number): Buffer | null {
  if (deficit <= 0) return buffer;
  if (buffer.length < 2 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  if (deficit > MAX_PADDING_BYTES) return null;

  const segments: Buffer[] = [];
  let remaining = deficit;
  while (remaining > 0) {
    // A COM segment always costs four overhead bytes; when only a couple of
    // bytes are missing, a zero-payload segment lands a few bytes above floor.
    const total = remaining >= 4 ? Math.min(remaining, 65_537) : 4;
    const payloadLength = total - 4;
    const segment = Buffer.alloc(4 + payloadLength, 0x20);
    segment[0] = 0xff;
    segment[1] = 0xfe;
    segment.writeUInt16BE(payloadLength + 2, 2);
    segments.push(segment);
    remaining -= total;
  }

  return Buffer.concat([buffer.subarray(0, 2), ...segments, buffer.subarray(2)]);
}

function unreachable(floorBytes: number, detail: string): ToolInputError {
  return new ToolInputError(
    `Couldn't raise this image to ${formatTargetKb(floorBytes)} without over-inflating it. ${detail}`,
    { code: "MIN_SIZE_UNREACHABLE" },
  );
}

/**
 * Raise a buffer to at least `minSizeBytes`, keeping its output format.
 *
 * Order of levers: keep an image that already clears the floor, then raise
 * quality (lossy formats), then upscale within the dimension caps, then (JPEG
 * only) pad with a comment segment. A floor that no lever can reach is refused
 * with `MIN_SIZE_UNREACHABLE` rather than returning a file that claims a size
 * it did not reach.
 */
export async function increaseToMinSize(
  inputBuffer: Buffer,
  options: IncreaseSizeOptions,
): Promise<IncreaseSizeResult> {
  const { minSizeBytes, format, animated = false } = options;
  if (!Number.isSafeInteger(minSizeBytes) || minSizeBytes <= 0) {
    throw new ToolInputError("Minimum size must be a positive integer", {
      code: "INVALID_SETTINGS",
    });
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(inputBuffer).metadata();
  } catch {
    throw new ToolInputError("Cannot determine image dimensions for minimum-size padding", {
      code: "IMAGE_UNDECODABLE",
    });
  }

  // Same container: leave the bytes alone, which keeps the image bit-identical.
  const sourceFormat = metadata.format;
  if (sourceFormat === format && inputBuffer.length >= minSizeBytes) {
    return { buffer: inputBuffer, alreadyAbove: true, padded: false };
  }

  const ceiling = ceilingFor(minSizeBytes);
  const pages = animated ? (metadata.pages ?? 1) : 1;

  let fallbackAbove: Candidate | undefined;
  let bestBelow: Candidate | undefined;

  // A container change (say HEIC to AVIF) cannot keep the original bytes even
  // when they clear the floor, so encode about as high as the format goes.
  if (sourceFormat !== format && inputBuffer.length >= minSizeBytes) {
    const reencoded = await encode(
      inputBuffer,
      format,
      qualityCapable(format) ? 100 : undefined,
      null,
      animated,
    );
    if (reencoded.length >= minSizeBytes) {
      return {
        buffer: reencoded,
        alreadyAbove: false,
        upscaledTo: undefined,
        padded: false,
      };
    }
    bestBelow = { buffer: reencoded, dimensions: null };
  }

  const dimensionsForFactor: Array<Dimensions | null> = [null];
  for (let factor = 2; factor <= MAX_UPSCALE_FACTOR; factor++) {
    const dimensions = scaledDimensions(metadata, factor, pages);
    if (dimensions) dimensionsForFactor.push(dimensions);
  }

  for (const dimensions of dimensionsForFactor) {
    const search = await findNatural(inputBuffer, format, dimensions, minSizeBytes, animated);
    if (search.below && (!bestBelow || search.below.buffer.length > bestBelow.buffer.length)) {
      bestBelow = search.below;
    }
    if (!search.atOrAbove) continue;
    if (search.atOrAbove.buffer.length <= ceiling) {
      return {
        buffer: search.atOrAbove.buffer,
        alreadyAbove: false,
        upscaledTo: dimensions ?? undefined,
        padded: false,
      };
    }
    // Bigger factors only overshoot further, so stop at the first that clears
    // the floor and prefer padding its below-floor neighbour.
    fallbackAbove ??= search.atOrAbove;
    break;
  }

  if (bestBelow && format === "jpeg") {
    const padded = padJpeg(bestBelow.buffer, minSizeBytes - bestBelow.buffer.length);
    if (padded) {
      return {
        buffer: padded,
        alreadyAbove: false,
        upscaledTo: bestBelow.dimensions ?? undefined,
        padded: true,
      };
    }
  }

  if (fallbackAbove) {
    return {
      buffer: fallbackAbove.buffer,
      alreadyAbove: false,
      upscaledTo: fallbackAbove.dimensions ?? undefined,
      padded: false,
    };
  }

  if (bestBelow) {
    throw unreachable(
      minSizeBytes,
      `The largest version this tool can build is ${formatTargetKb(bestBelow.buffer.length)}. Try a lower minimum, or add detail to the image first.`,
    );
  }

  throw unreachable(minSizeBytes, "Try a lower minimum and run the tool again.");
}
