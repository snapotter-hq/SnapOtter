import sharp from "sharp";
import { brightness } from "./operations/brightness.js";
import { colorBlindness } from "./operations/color-blindness.js";
import { colorChannels } from "./operations/color-channels.js";
import { compress } from "./operations/compress.js";
import { contrast } from "./operations/contrast.js";
import { convert, hasFloatPipelineStage } from "./operations/convert.js";
import { crop } from "./operations/crop.js";
import { editMetadata } from "./operations/edit-metadata.js";
import { flip } from "./operations/flip.js";
import { grayscale } from "./operations/grayscale.js";
import { invert } from "./operations/invert.js";
import { resize } from "./operations/resize.js";
import { rotate } from "./operations/rotate.js";
import { saturation } from "./operations/saturation.js";
import { sepia } from "./operations/sepia.js";
import { sharpen, sharpenAdvanced } from "./operations/sharpen.js";
import { stripMetadata } from "./operations/strip-metadata.js";
import type {
  BrightnessOptions,
  ColorBlindnessOptions,
  ColorChannelOptions,
  CompressOptions,
  ContrastOptions,
  ConvertOptions,
  CropOptions,
  EditMetadataOptions,
  FlipOptions,
  OperationResult,
  ProcessImageFormat,
  ResizeOptions,
  RotateOptions,
  SaturationOptions,
  Sharp,
  SharpenAdvancedOptions,
  SharpenOptions,
  SharpFormat,
  StripMetadataOptions,
} from "./types.js";
import { getImageInfo } from "./utils/metadata.js";

export interface Operation {
  type: string;
  options: Record<string, unknown>;
}

export function configureSharpConcurrency(threads: number): number {
  return sharp.concurrency(threads);
}

export function configureSharpCache(
  options: boolean | { memory?: number; files?: number; items?: number },
): ReturnType<typeof sharp.cache> {
  return sharp.cache(options);
}

/**
 * Handlers for `processImage` only. This is not the production dispatch seam:
 * image tools call the operations in `./operations/` directly from their route
 * process function, which the tool registry registers. Adding a key here
 * exposes nothing to the API, pipelines, or batch runs.
 */
const OPERATION_MAP: Record<
  string,
  (image: Sharp, options: Record<string, unknown>) => Promise<Sharp>
> = {
  resize: (img, opts) => resize(img, opts as unknown as ResizeOptions),
  crop: (img, opts) => crop(img, opts as unknown as CropOptions),
  rotate: (img, opts) => rotate(img, opts as unknown as RotateOptions),
  flip: (img, opts) => flip(img, opts as unknown as FlipOptions),
  convert: (img, opts) => convert(img, opts as unknown as ConvertOptions),
  compress: (img, opts) => compress(img, opts as unknown as CompressOptions),
  "strip-metadata": (img, opts) => stripMetadata(img, opts as unknown as StripMetadataOptions),
  brightness: (img, opts) => brightness(img, opts as unknown as BrightnessOptions),
  contrast: (img, opts) => contrast(img, opts as unknown as ContrastOptions),
  saturation: (img, opts) => saturation(img, opts as unknown as SaturationOptions),
  "color-blindness": (img, opts) => colorBlindness(img, opts as unknown as ColorBlindnessOptions),
  "color-channels": (img, opts) => colorChannels(img, opts as unknown as ColorChannelOptions),
  grayscale: (img) => grayscale(img),
  sepia: (img) => sepia(img),
  sharpen: (img, opts) => sharpen(img, opts as unknown as SharpenOptions),
  "sharpen-advanced": (img, opts) =>
    sharpenAdvanced(img, opts as unknown as SharpenAdvancedOptions),
  invert: (img) => invert(img),
  "edit-metadata": (img, opts) => editMetadata(img, opts as unknown as EditMetadataOptions),
};

const FORMAT_MAP: Record<string, string> = {
  jpg: "jpeg",
  png: "png",
  webp: "webp",
  avif: "avif",
  heif: "avif",
  tiff: "tiff",
  gif: "gif",
  jxl: "jxl",
};

const RECOMB_OPS = new Set(["color-blindness", "color-channels", "sepia"]);

const TRANSFORM_OPS = new Set([
  "resize",
  "crop",
  "rotate",
  "flip",
  "grayscale",
  "color-blindness",
  "color-channels",
  "sepia",
  "brightness",
  "saturation",
  "sharpen",
  "sharpen-advanced",
  "contrast",
  "invert",
]);

type PipelineOptions = {
  topOffsetPre?: number;
  topOffsetPost?: number;
  width?: number;
  height?: number;
  angle?: number;
  rotationAngle?: number;
  flip?: boolean;
  flop?: boolean;
  greyscale?: boolean;
  recombMatrix?: unknown;
  convKernel?: unknown;
  negate?: boolean;
  linearA?: number[];
  brightness?: number;
  saturation?: number;
  sharpenSigma?: number;
  keepMetadata?: number;
  lastStripKeepMetadata?: number;
  formatOut?: string;
  jpegQuality?: number;
  pngPalette?: boolean;
  pngQuality?: number;
  webpQuality?: number;
  heifQuality?: number;
  heifEffort?: number;
  tiffQuality?: number;
  tiffCompression?: string;
  gifReuse?: boolean;
  jxlDistance?: number;
};

const ENCODER_OPTION_KEYS = [
  "formatOut",
  "jpegQuality",
  "pngPalette",
  "pngQuality",
  "webpQuality",
  "heifQuality",
  "heifEffort",
  "tiffQuality",
  "tiffCompression",
  "gifReuse",
  "jxlDistance",
] as const;

function hasNonRecombTransformStage(image: Sharp): boolean {
  const opts = (image as unknown as { options?: PipelineOptions }).options;
  if (!opts) return false;
  return (
    Boolean(opts.negate) ||
    (opts.linearA?.length ?? 0) > 0 ||
    (opts.sharpenSigma ?? 0) !== 0 ||
    (opts.brightness ?? 1) !== 1 ||
    (opts.saturation ?? 1) !== 1 ||
    opts.convKernel !== undefined ||
    Boolean(opts.greyscale) ||
    (opts.topOffsetPre ?? -1) !== -1 ||
    (opts.topOffsetPost ?? -1) !== -1 ||
    (opts.width ?? -1) !== -1 ||
    (opts.height ?? -1) !== -1 ||
    (opts.angle ?? 0) !== 0 ||
    (opts.rotationAngle ?? 0) !== 0 ||
    Boolean(opts.flip) ||
    Boolean(opts.flop)
  );
}

function shouldMaterializeBefore(
  image: Sharp,
  op: Operation,
  metadataStrippedAll: boolean,
): boolean {
  const opts = (image as unknown as { options?: PipelineOptions }).options;
  if (op.type === "edit-metadata") {
    return metadataStrippedAll || (opts?.keepMetadata ?? 0) !== 0;
  }
  if (!TRANSFORM_OPS.has(op.type)) return false;
  if (RECOMB_OPS.has(op.type)) {
    return hasNonRecombTransformStage(image);
  }
  return hasFloatPipelineStage(image) || hasNonRecombTransformStage(image);
}

function isStripAllOptions(options: Record<string, unknown>): boolean {
  return (
    options.stripAll === true ||
    ((options.stripExif === true || options.stripGps === true) &&
      options.stripIcc === true &&
      options.stripXmp === true) ||
    (options.stripExif === undefined &&
      options.stripGps === undefined &&
      options.stripIcc === undefined &&
      options.stripXmp === undefined &&
      options.stripAll === undefined)
  );
}

async function materializeStage(
  image: Sharp,
  metadataStrippedAll: boolean,
  metadataRestrictedByStrip: boolean,
): Promise<Sharp> {
  const opts = (image as unknown as { options?: PipelineOptions }).options;
  const prevKeepMetadata = opts?.keepMetadata ?? 0;
  const prevLastStripKeepMetadata = opts?.lastStripKeepMetadata;
  const prevFormatOut = opts?.formatOut;
  const savedEncoderOpts: Partial<Record<(typeof ENCODER_OPTION_KEYS)[number], unknown>> = {};
  if (opts && prevFormatOut && prevFormatOut !== "input") {
    for (const key of ENCODER_OPTION_KEYS) {
      savedEncoderOpts[key] = opts[key];
    }
  }
  const shouldKeepAllForLaterOps = !metadataRestrictedByStrip && !metadataStrippedAll;
  const buf = await (shouldKeepAllForLaterOps ? image.keepMetadata() : image)
    .png({ palette: false })
    .toBuffer();
  const next = sharp(buf);
  const nextOpts = (next as unknown as { options?: PipelineOptions }).options;
  if (nextOpts) {
    if (prevKeepMetadata !== 0) {
      nextOpts.keepMetadata = prevKeepMetadata;
    }
    if (prevLastStripKeepMetadata !== undefined) {
      nextOpts.lastStripKeepMetadata = prevLastStripKeepMetadata;
    }
    if (prevFormatOut && prevFormatOut !== "input") {
      Object.assign(nextOpts, savedEncoderOpts);
    }
  }
  return next;
}

/**
 * Process an image through a pipeline of operations.
 *
 * Library and test only: no API route, pipeline, or batch run calls this.
 * Production image tools import the individual operations in `./operations/`
 * and call them from their route process function, which the tool registry
 * registers. Adding an `OPERATION_MAP` entry on its own reaches no tool.
 *
 * @param input - The raw image buffer
 * @param operations - Array of operations to apply in sequence
 * @param outputFormat - Optional output format (defaults to input format)
 * @returns The processed image buffer and metadata
 */
export async function processImage(
  input: Buffer,
  operations: Operation[],
  outputFormat?: ProcessImageFormat,
): Promise<OperationResult> {
  let image: Sharp = sharp(input);
  let materialized = false;
  let metadataStrippedAll = false;
  let metadataRestrictedByStrip = false;

  // Apply each operation in sequence
  for (const op of operations) {
    const handler = OPERATION_MAP[op.type];
    if (!handler) {
      throw new Error(`Unknown operation: ${op.type}`);
    }
    if (shouldMaterializeBefore(image, op, metadataStrippedAll)) {
      image = await materializeStage(image, metadataStrippedAll, metadataRestrictedByStrip);
      materialized = true;
    }
    const opOptions =
      materialized &&
      op.type === "compress" &&
      op.options.format === undefined &&
      (image as unknown as { options?: PipelineOptions }).options?.formatOut === "input"
        ? { ...op.options, format: (await sharp(input).metadata()).format }
        : op.options;
    image = await handler(image, opOptions);
    if (op.type === "strip-metadata") {
      const opts = (image as unknown as { options?: PipelineOptions }).options;
      if (isStripAllOptions(op.options) || (opts?.keepMetadata ?? 0) === 0) {
        metadataStrippedAll = true;
        metadataRestrictedByStrip = true;
        if (opts) opts.keepMetadata = 0;
      } else {
        metadataStrippedAll = false;
        const strippingNothing =
          !op.options.stripExif &&
          !op.options.stripGps &&
          !op.options.stripIcc &&
          !op.options.stripXmp;
        metadataRestrictedByStrip = !strippingNothing;
      }
    } else if (op.type === "edit-metadata") {
      metadataStrippedAll = false;
    }
  }

  // Resolve effective target format from outputFormat, the last convert/compress
  // operation in operations[], or the input metadata when neither is present (#3114).
  let sharpFormat: string | undefined;
  if (outputFormat) {
    sharpFormat = FORMAT_MAP[outputFormat];
    if (!sharpFormat) {
      throw new Error(`Unsupported output format: ${outputFormat}`);
    }
  } else {
    for (let i = operations.length - 1; i >= 0; i--) {
      const op = operations[i];
      if (
        (op.type === "convert" || op.type === "compress") &&
        typeof op.options.format === "string"
      ) {
        sharpFormat = op.options.format === "jpeg" ? "jpeg" : FORMAT_MAP[op.options.format];
        break;
      }
    }
    if (!sharpFormat) {
      const inputMeta = await sharp(input).metadata();
      sharpFormat = inputMeta.format;
    }
  }

  const formatResetByMaterialize =
    materialized &&
    (image as unknown as { options?: PipelineOptions }).options?.formatOut === "input";

  if (outputFormat || formatResetByMaterialize || sharpFormat === "gif" || sharpFormat === "tiff") {
    const formatOptions: Record<string, unknown> = {};
    if (sharpFormat === "gif") {
      formatOptions.reuse = false;
    } else if (sharpFormat === "tiff") {
      formatOptions.compression = "lzw";
      // vips_recomb and 3-channel vips_convolve leave the pipeline in 32-bit
      // float (0..255), which LZW tiffsave writes as a float scRGB TIFF unless
      // cast back to 8-bit uchar first (#2607, #3114). keepMetadata() forwards
      // any ICC/XMP metadata that the first hop intentionally kept.
      image = sharp(await image.png().toBuffer()).keepMetadata();
    }
    image = image.toFormat(sharpFormat as SharpFormat, formatOptions);
  }

  const buffer = await image.toBuffer();
  const info = await getImageInfo(buffer);

  return { buffer, info };
}
