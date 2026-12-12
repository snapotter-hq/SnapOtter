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
}

/** Re-open the source, keeping frames when the caller is compressing an animation. */
function openSource(inputBuffer: Buffer, animated: boolean): Sharp {
  return animated ? sharp(inputBuffer, { animated: true }) : sharp(inputBuffer);
}

async function findBestQuality(
  inputBuffer: Buffer,
  resize: { width: number; height: number } | null,
  format: SharpFormat,
  targetBytes: number,
  animated: boolean,
): Promise<CompressionCandidate | null> {
  // Sharp's GIF and LZW TIFF encoders have no quality setting, so every step of
  // the search below would encode the same bytes (#1183, #2607).
  if (format === "gif" || format === "tiff") {
    let pipeline = openSource(inputBuffer, animated);
    if (resize) pipeline = pipeline.resize(resize.width, resize.height);
    const buffer = await pipeline.toFormat(format, formatOpts(format, 100)).toBuffer();
    return buffer.length <= targetBytes ? { quality: 100, buffer } : null;
  }

  let low = 1;
  let high = 100;
  let best: CompressionCandidate | null = null;
  const tolerance = 0.01;

  while (low <= high) {
    const mid = Math.min(100, Math.max(1, Math.round((low + high) / 2)));
    let pipeline = openSource(inputBuffer, animated);
    if (resize) pipeline = pipeline.resize(resize.width, resize.height);
    const resultBuffer = await pipeline.toFormat(format, formatOpts(format, mid)).toBuffer();
    const resultSize = resultBuffer.length;

    if (resultSize <= targetBytes) {
      best = { quality: mid, buffer: resultBuffer };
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
      image: openSource(inputBuffer, animated).toFormat(
        format,
        formatOpts(format, fullSizeCandidate.quality),
      ),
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

  for (let pass = 1; pass <= maxScalePasses; pass++) {
    const factor = scaleFactor ** pass;
    const newWidth = Math.round(originalWidth * factor);
    const newHeight = Math.round(originalHeight * factor);
    if (newWidth < 10 || newHeight < 10) break;

    const dims = { width: newWidth, height: newHeight };
    const candidate = await findBestQuality(inputBuffer, dims, format, targetBytes, animated);
    if (candidate !== null) {
      return {
        image: openSource(inputBuffer, animated)
          .resize(newWidth, newHeight)
          .toFormat(format, formatOpts(format, candidate.quality)),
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
