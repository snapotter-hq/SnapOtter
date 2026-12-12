import { formatTargetKb, ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import type { CompressOptions, Sharp, SharpFormat } from "../types.js";
import { hasFloatPipelineStage } from "./convert.js";

const FORMAT_MAP: Record<string, SharpFormat> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
  avif: "avif",
  heif: "avif",
  tiff: "tiff",
  gif: "gif",
  jxl: "jxl",
};

function formatOpts(format: SharpFormat, quality: number): Record<string, unknown> {
  const opts: Record<string, unknown> = { quality };
  if (format === "avif") opts.effort = 4;
  if (format === "gif") opts.reuse = false;
  if (format === "tiff") opts.compression = "lzw";
  return opts;
}

/**
 * GIF target-size presets, richest first. Sharp's GIF encoder ignores
 * `quality`, so the target search uses the settings that change a GIF's size:
 * palette depth, dither, and the inter-frame/palette error tolerances. Each
 * step asks the encoder for less detail than the one before, which is what
 * makes the binary search below valid. `reuse` stays false so every pass builds
 * a fresh palette instead of inheriting a stale one (#2387, #1380).
 */
const GIF_TARGET_PRESETS: ReadonlyArray<Record<string, unknown>> = [
  { quality: 100, reuse: false },
  { quality: 100, reuse: false, colours: 128 },
  { quality: 100, reuse: false, colours: 64 },
  { quality: 100, reuse: false, colours: 32 },
  { quality: 100, reuse: false, colours: 16, interFrameMaxError: 16 },
  { quality: 100, reuse: false, colours: 8, interFrameMaxError: 24, interPaletteMaxError: 32 },
  {
    quality: 100,
    reuse: false,
    colours: 4,
    dither: 0.5,
    interFrameMaxError: 32,
    interPaletteMaxError: 64,
  },
  {
    quality: 100,
    reuse: false,
    colours: 2,
    dither: 0,
    interFrameMaxError: 32,
    interPaletteMaxError: 128,
  },
];

export interface CompressResult {
  image: Sharp;
  /** Encoded bytes from the target-size search, set when `targetSizeBytes` is used. */
  buffer?: Buffer;
  /** Set only when a target size forced the image below its original dimensions. */
  resizedTo?: { width: number; height: number };
}

export async function compress(image: Sharp, options: CompressOptions): Promise<Sharp> {
  return (await compressDetailed(image, options)).image;
}

export async function compressDetailed(
  image: Sharp,
  options: CompressOptions,
): Promise<CompressResult> {
  const { quality, targetSizeBytes, format, animated = false, allowResize = true } = options;

  const explicitFormat = FORMAT_MAP[format ?? ""];
  if (format !== undefined && explicitFormat === undefined) {
    throw new ToolInputError(`Unsupported compression format: ${format}`, {
      code: "INVALID_SETTINGS",
    });
  }

  if (quality !== undefined) {
    if (!Number.isFinite(quality) || !Number.isInteger(quality)) {
      throw new ToolInputError("Quality must be an integer between 1 and 100", {
        code: "INVALID_SETTINGS",
      });
    }
    if (quality < 1 || quality > 100) {
      throw new ToolInputError("Quality must be between 1 and 100", { code: "INVALID_SETTINGS" });
    }
  }

  if (targetSizeBytes !== undefined) {
    if (!Number.isSafeInteger(targetSizeBytes)) {
      throw new ToolInputError("Target size must be a positive integer", {
        code: "INVALID_SETTINGS",
      });
    }
    if (targetSizeBytes <= 0) {
      throw new ToolInputError("Target size must be greater than 0", { code: "INVALID_SETTINGS" });
    }
  }

  const metadata = await image.metadata();
  const formatOut = (image as unknown as { options?: { formatOut?: string } }).options?.formatOut;
  const detectedFormat = FORMAT_MAP[formatOut ?? ""] ?? FORMAT_MAP[metadata.format ?? ""] ?? "png";
  const outputFormat = explicitFormat ?? detectedFormat;

  if (targetSizeBytes !== undefined) {
    const needsLosslessIntermediate =
      (formatOut !== undefined && formatOut !== "input") ||
      detectedFormat === "gif" ||
      detectedFormat === "tiff" ||
      (outputFormat === "tiff" && hasFloatPipelineStage(image));
    const inputBuffer = await (outputFormat === "gif"
      ? image.gif({ reuse: false })
      : outputFormat === "tiff" && !hasFloatPipelineStage(image)
        ? image.tiff({ compression: "lzw" })
        : needsLosslessIntermediate
          ? animated
            ? image.webp({ lossless: true })
            : image.png({ palette: false })
          : image
    ).toBuffer();
    return compressToTargetSize(inputBuffer, outputFormat, targetSizeBytes, animated, allowResize);
  }

  const pipeline =
    outputFormat === "tiff" && hasFloatPipelineStage(image)
      ? sharp(await image.png().toBuffer()).keepMetadata()
      : image;

  const q = quality ?? 80;
  return { image: pipeline.toFormat(outputFormat, formatOpts(outputFormat, q)) };
}

interface CompressionCandidate {
  quality: number;
  buffer: Buffer;
  /** The exact encoder options that produced `buffer`, reused for the lazy pipeline. */
  encodeOptions: Record<string, unknown>;
}

/** Re-open the source, keeping frames when the caller is compressing an animation. */
function openSource(inputBuffer: Buffer, animated: boolean): Sharp {
  return animated ? sharp(inputBuffer, { animated: true }) : sharp(inputBuffer);
}

function encodeCandidate(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  format: SharpFormat,
  animated: boolean,
  encodeOptions: Record<string, unknown>,
): Promise<Buffer> {
  let pipeline = openSource(inputBuffer, animated);
  if (resize) pipeline = pipeline.resize(resize.width, resize.height);
  return pipeline.toFormat(format, encodeOptions).toBuffer();
}

/**
 * Search GIF's real size levers. The richest preset runs first because the
 * common case is a file that already fits; if it doesn't, the most aggressive
 * preset is a cheap reachability check. Once that fits, a binary search over
 * the ladder finds the richest palette that still meets the target (#1380).
 *
 * `richestAlreadyFailed` skips the first probe on downscale passes, where the
 * richest preset already lost at a larger size. A smaller frame cannot make it
 * produce more bytes, so only the aggressive probe is needed to know whether
 * this pass is reachable, and it keeps the unreachable path at 1 encode per
 * size step.
 */
async function findBestGifCandidate(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  targetBytes: number,
  animated: boolean,
  richestAlreadyFailed: boolean,
): Promise<CompressionCandidate | null> {
  const worstIndex = GIF_TARGET_PRESETS.length - 1;
  const encodePreset = async (index: number): Promise<CompressionCandidate> => {
    const encodeOptions = GIF_TARGET_PRESETS[index];
    return {
      quality: 100,
      buffer: await encodeCandidate(inputBuffer, resize, "gif", animated, encodeOptions),
      encodeOptions,
    };
  };

  if (!richestAlreadyFailed) {
    const richest = await encodePreset(0);
    if (richest.buffer.length <= targetBytes) return richest;
  }

  const smallest = await encodePreset(worstIndex);
  if (smallest.buffer.length > targetBytes) return null;

  let low = 0;
  let high = worstIndex - 1;
  let best = smallest;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = await encodePreset(mid);
    if (candidate.buffer.length <= targetBytes) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * Binary-search WebP quality on a single frame. Searching the full animation at
 * every step re-encodes every frame up to seven times per size step (#1380).
 */
async function findWebpFrameQuality(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  frameTargetBytes: number,
): Promise<number | null> {
  let low = 1;
  let high = 100;
  let best: number | null = null;
  const tolerance = 0.01;

  while (low <= high) {
    const mid = Math.min(100, Math.max(1, Math.round((low + high) / 2)));
    let pipeline = sharp(inputBuffer, { pages: 1 });
    if (resize) pipeline = pipeline.resize(resize.width, resize.height);
    const resultBuffer = await pipeline.toFormat("webp", formatOpts("webp", mid)).toBuffer();
    const resultSize = resultBuffer.length;

    if (resultSize <= frameTargetBytes) {
      best = mid;
      if ((frameTargetBytes - resultSize) / frameTargetBytes <= tolerance) break;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

/**
 * Animated WebP: pick a quality on one frame, apply it to the whole animation,
 * and verify. A frame's share doesn't map cleanly onto a whole-file target, so
 * an overshoot is corrected by scaling quality with the measured ratio. The
 * loop is bounded; if it can't land under the target the caller falls through
 * to downscaling, so this never returns an oversized buffer (#1380).
 */
async function findBestAnimatedWebpCandidate(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  targetBytes: number,
): Promise<CompressionCandidate | null> {
  const metadata = await sharp(inputBuffer, { animated: true }).metadata();
  const pages = Math.max(1, metadata.pages ?? 1);
  const frameTargetBytes = Math.max(1, Math.floor(targetBytes / pages));
  let quality = (await findWebpFrameQuality(inputBuffer, resize, frameTargetBytes)) ?? 1;

  for (let attempt = 0; attempt < 4; attempt++) {
    const encodeOptions = formatOpts("webp", quality);
    const buffer = await encodeCandidate(inputBuffer, resize, "webp", true, encodeOptions);
    if (buffer.length <= targetBytes) return { quality, buffer, encodeOptions };
    if (quality <= 1) return null;

    const ratio = targetBytes / buffer.length;
    const next = Math.max(1, Math.min(quality - 1, Math.round(quality * ratio)));
    if (next >= quality) break;
    quality = next;
  }

  return null;
}

async function findBestQuality(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  format: SharpFormat,
  targetBytes: number,
  animated: boolean,
  gifRichestAlreadyFailed = false,
): Promise<CompressionCandidate | null> {
  if (format === "gif") {
    return findBestGifCandidate(
      inputBuffer,
      resize,
      targetBytes,
      animated,
      gifRichestAlreadyFailed,
    );
  }
  if (format === "webp" && animated) {
    return findBestAnimatedWebpCandidate(inputBuffer, resize, targetBytes);
  }

  // Sharp's LZW TIFF encoder has no quality setting either, so searching it
  // would encode the same bytes seven times (#2607).
  if (format === "tiff") {
    const encodeOptions = formatOpts("tiff", 100);
    const buffer = await encodeCandidate(inputBuffer, resize, format, animated, encodeOptions);
    return buffer.length <= targetBytes ? { quality: 100, buffer, encodeOptions } : null;
  }

  let low = 1;
  let high = 100;
  let best: CompressionCandidate | null = null;
  const tolerance = 0.01;

  while (low <= high) {
    const mid = Math.min(100, Math.max(1, Math.round((low + high) / 2)));
    const encodeOptions = formatOpts(format, mid);
    const resultBuffer = await encodeCandidate(
      inputBuffer,
      resize,
      format,
      animated,
      encodeOptions,
    );
    const resultSize = resultBuffer.length;

    if (resultSize <= targetBytes) {
      best = { quality: mid, buffer: resultBuffer, encodeOptions };
      if ((targetBytes - resultSize) / targetBytes <= tolerance) break;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

async function compressToTargetSize(
  inputBuffer: Buffer,
  format: SharpFormat,
  targetBytes: number,
  animated: boolean,
  allowResize: boolean,
): Promise<CompressResult> {
  const fullSizeCandidate = await findBestQuality(inputBuffer, null, format, targetBytes, animated);
  if (fullSizeCandidate !== null) {
    return {
      image: openSource(inputBuffer, animated).toFormat(format, fullSizeCandidate.encodeOptions),
      buffer: fullSizeCandidate.buffer,
    };
  }
  if (!allowResize) {
    throw new ToolInputError(
      `Couldn't get this image under ${formatTargetKb(targetBytes)} at its full size.`,
      { code: "TARGET_SIZE_UNREACHABLE" },
    );
  }

  const metadata = await sharp(inputBuffer).metadata();
  const originalWidth = metadata.width ?? 0;
  // A plain handle reports the per-frame height, which is what resize wants:
  // Sharp sizes animated output per page, not by the height of the strip.
  const originalHeight = metadata.height ?? 0;

  if (originalWidth === 0 || originalHeight === 0) {
    throw new ToolInputError("Cannot determine image dimensions for target-size compression", {
      code: "IMAGE_UNDECODABLE",
    });
  }

  const scaleFactor = 0.75;
  const maxScalePasses = 8;
  // The full-size search already proved the richest GIF preset loses. Keep
  // that knowledge so each downscale pass checks only the aggressive floor.
  const gifRichestAlreadyFailed = format === "gif";

  for (let pass = 1; pass <= maxScalePasses; pass++) {
    const factor = scaleFactor ** pass;
    const newWidth = Math.round(originalWidth * factor);
    const newHeight = Math.round(originalHeight * factor);
    if (newWidth < 10 || newHeight < 10) break;

    const dims = { width: newWidth, height: newHeight };
    const candidate = await findBestQuality(
      inputBuffer,
      dims,
      format,
      targetBytes,
      animated,
      gifRichestAlreadyFailed,
    );
    if (candidate !== null) {
      return {
        image: openSource(inputBuffer, animated)
          .resize(newWidth, newHeight)
          .toFormat(format, candidate.encodeOptions),
        buffer: candidate.buffer,
        resizedTo: dims,
      };
    }
  }

  throw new ToolInputError(
    `Couldn't get this image under ${formatTargetKb(targetBytes)}, even after scaling it down. Try a larger target, or crop the image first.`,
    { code: "TARGET_SIZE_UNREACHABLE" },
  );
}
