import { extname } from "node:path";
import {
  CAMERA_RAW_INPUTS,
  hasServerErrorStatus,
  isSafeMessageError,
  isToolInputError,
  toolInputErrorCode,
} from "@snapotter/shared";
import type { FastifyBaseLogger } from "fastify";
import sharp from "sharp";
import { autoOrient } from "../lib/auto-orient.js";
import { stripInternalPaths } from "../lib/errors.js";
import { validateImageBuffer } from "../lib/file-validation.js";
import {
  asDecoderOutOfMemory,
  cliDecodeFailureDetails,
  DecoderOutOfMemoryError,
  decodeAnyFormat,
  decodeToSharpCompat,
  isDecoderUnavailable,
  needsCliDecode,
  noteDecoderFallback,
} from "../lib/format-decoders.js";
import { decodeHeic } from "../lib/heic-converter.js";
import { logger } from "../lib/logger.js";
import { normalizeOperationalWriteError } from "../lib/object-storage.js";
import { type RenderSvgOptions, renderSvgToPng } from "../lib/svg-render.js";
import {
  decompressSvgz,
  isSvgClientError,
  sanitizeSvg,
  svgClientErrorFields,
} from "../lib/svg-sanitize.js";
import { type InputHandler, InputValidationError, type PreparedInput } from "./contract.js";

/**
 * The source extensions the validator's decoded format could arrive under.
 * Sharp folds extension families into one name: jpeg covers .jpg and .jpeg,
 * heif covers .heic, .heif and .hif, and every camera RAW is "raw".
 */
const IMAGE_FORMAT_EXTENSIONS: Record<string, readonly string[]> = {
  avif: [".avif"],
  bmp: [".bmp"],
  cur: [".cur"],
  dds: [".dds"],
  dpx: [".dpx"],
  eps: [".eps"],
  exr: [".exr"],
  fits: [".fits"],
  gif: [".gif"],
  hdr: [".hdr"],
  heif: [".heic", ".heif", ".hif"],
  ico: [".ico"],
  jp2: [".jp2"],
  jpeg: [".jpg", ".jpeg"],
  jxl: [".jxl"],
  pbm: [".pbm"],
  pfm: [".pfm"],
  pgm: [".pgm"],
  png: [".png"],
  ppm: [".ppm"],
  psd: [".psd"],
  qoi: [".qoi"],
  raw: CAMERA_RAW_INPUTS,
  svg: [".svg", ".svgz"],
  tga: [".tga"],
  tiff: [".tiff", ".tif"],
  webp: [".webp"],
};

function detectedImageExtensions(format: string, filename: string): readonly string[] {
  // An unmapped format falls back to the declared extension, matching the
  // media handler: the validator already accepted the bytes as an image.
  return IMAGE_FORMAT_EXTENSIONS[format] ?? [extname(filename).toLowerCase()];
}

/**
 * True when the decoded image is one of the source formats the tool accepts.
 * A conversion preset promises one source format, so jpg-to-png refuses a PNG
 * instead of quietly re-encoding it (#5622).
 */
export function acceptsImageSourceFormat(
  format: string,
  accepted: readonly string[],
  filename: string,
): boolean {
  const detected = detectedImageExtensions(format, filename);
  return accepted.some((ext) => detected.includes(ext.toLowerCase()));
}

function describeDetectedFormat(format: string, filename: string): string {
  const detected = [...new Set(detectedImageExtensions(format, filename))].filter(Boolean);
  if (detected.length === 0) return "an unsupported format";
  // Camera RAW alone has 23 extensions; naming the family's first one keeps
  // the message readable while still saying what arrived.
  return detected.length <= 2
    ? detected.sort().join(" or ")
    : (detected[0] ?? "an unsupported format");
}

/**
 * Image input handler: validateImageBuffer, HEIC decode, CLI decode,
 * SVG sanitize, AVIF probe fallback, autoOrient. Extracted verbatim
 * from the tool-factory validation/decode chain.
 */
export class ImageInputHandler implements InputHandler {
  async prepare(
    raw: Buffer,
    originalFilename: string,
    opts: {
      scratchDir: string;
      maxDimension?: number;
      maxPixels?: number;
      svgDensity?: number;
      keepSvgVector?: boolean;
      signal?: AbortSignal;
      log?: FastifyBaseLogger;
      outputFormat?: (input: Buffer) => Promise<string | undefined>;
      acceptedSourceInputs?: readonly string[];
    },
  ): Promise<PreparedInput> {
    let fileBuffer = raw;
    let name = originalFilename;
    opts.signal?.throwIfAborted();

    // Validate the uploaded image
    let validation: Awaited<ReturnType<typeof validateImageBuffer>>;
    try {
      validation = await validateImageBuffer(fileBuffer, name);
      opts.signal?.throwIfAborted();
    } catch (rawErr) {
      opts.signal?.throwIfAborted();
      const err = asDecoderOutOfMemory(rawErr);
      if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw engineUnavailable(err);
      throw rawErr;
    }
    if (!validation.valid) {
      if (validation.cause) {
        (opts.log || logger).info(
          { err: validation.cause, filename: originalFilename },
          "Image validation failed",
        );
      }
      throw new InputValidationError(`Invalid image: ${validation.reason}`);
    }
    assertImageWithinLimits(validation.width, validation.height, opts.maxPixels, opts.maxDimension);

    // A conversion preset promises one source format. The validator has
    // already proved what the bytes are, so compare before any decoding or
    // orientation; generic tools leave acceptedSourceInputs unset (#5622).
    const acceptedSourceInputs = opts.acceptedSourceInputs;
    if (
      acceptedSourceInputs?.length &&
      !acceptsImageSourceFormat(validation.format, acceptedSourceInputs, name)
    ) {
      throw new InputValidationError(
        `This preset accepts ${acceptedSourceInputs.join(", ")} inputs; this file is detected as ${describeDetectedFormat(validation.format, name)}.`,
        415,
        undefined,
        "UNSUPPORTED_SOURCE_FORMAT",
      );
    }

    // Decode HEIC/HEIF input via system heif-dec (Sharp's bundled libheif
    // lacks the HEVC decoder needed for iPhone photos).
    // The decoded buffer is PNG, so update the filename extension to match.
    const isHeif = validation.format === "heif";
    if (isHeif) {
      try {
        fileBuffer = await decodeHeic(fileBuffer, {
          maxDimension: opts.maxDimension,
          maxPixels: opts.maxPixels,
          signal: opts.signal,
        });
        opts.signal?.throwIfAborted();
        const ext = name.match(/\.[^.]+$/)?.[0];
        if (ext) name = `${name.slice(0, -ext.length)}.png`;
      } catch (rawErr) {
        opts.signal?.throwIfAborted();
        const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
        if (isPixelSafetyError(err)) {
          throw new InputValidationError(err instanceof Error ? err.message : String(err));
        }
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw engineUnavailable(err);
        throw new InputValidationError(
          "Failed to decode HEIC file. Ensure libheif-examples is installed.",
          422,
          stripInternalPaths(err instanceof Error ? err.message : String(err)),
        );
      }
    }

    // Decode CLI-decoded formats (RAW, PSD, TGA, EXR, HDR) via external tools.
    // The decoded buffer is PNG, so update the filename extension to match.
    // Pass the original file extension so RAW decoder can use the correct
    // temp file suffix (e.g. .cr3, .nef) for format identification.
    let fallbackFormat: string | undefined;
    if (needsCliDecode(validation.format)) {
      try {
        opts.signal?.throwIfAborted();
        const fileExt = extname(name).toLowerCase().replace(/^\./, "") || undefined;
        fileBuffer = await decodeToSharpCompat(fileBuffer, validation.format, fileExt, {
          maxDimension: opts.maxDimension,
          maxPixels: opts.maxPixels,
          signal: opts.signal,
        });
        opts.signal?.throwIfAborted();
      } catch (rawDecodeErr) {
        opts.signal?.throwIfAborted();
        const decodeErr = normalizeOperationalWriteError(asDecoderOutOfMemory(rawDecodeErr));
        if (isPixelSafetyError(decodeErr)) {
          throw new InputValidationError(
            decodeErr instanceof Error ? decodeErr.message : String(decodeErr),
          );
        }
        // Out of memory or a storage write fault says nothing about whether
        // Sharp can read the format (DNG's TIFF header, say): surface it
        // instead of falling back (#1453, #2800).
        if (
          decodeErr instanceof DecoderOutOfMemoryError ||
          (hasServerErrorStatus(decodeErr) && !isDecoderUnavailable(decodeErr))
        ) {
          throw engineUnavailable(decodeErr);
        }
        try {
          const meta = await boundedSharp(fileBuffer, opts.maxPixels).metadata();
          fallbackFormat = meta.format;
          if (fallbackFormat !== "svg") {
            await boundedSharp(fileBuffer, opts.maxPixels).resize(1).raw().toBuffer();
          }
          noteDecoderFallback(decodeErr, validation.format, opts.log || logger);
        } catch (err) {
          opts.signal?.throwIfAborted();
          const probeErr = asDecoderOutOfMemory(err);
          if (probeErr instanceof DecoderOutOfMemoryError) {
            throw engineUnavailable(probeErr);
          }
          if (isPixelSafetyError(err)) {
            throw new InputValidationError(errorMessage(err));
          }
          // Sharp reads some of these formats itself (DNG is a TIFF), so a
          // missing CLI decoder only matters once that fallback fails too.
          if (isDecoderUnavailable(decodeErr) || hasServerErrorStatus(decodeErr)) {
            throw engineUnavailable(decodeErr);
          }
          (opts.log ?? logger).warn({ err: decodeErr, format: validation.format }, "Decode failed");
          throw new InputValidationError(
            `Failed to decode ${validation.format.toUpperCase()} file`,
            422,
            cliDecodeFailureDetails(decodeErr, err),
          );
        }
      }
      if (fallbackFormat !== "svg") {
        const ext = name.match(/\.[^.]+$/)?.[0];
        if (ext) name = `${name.slice(0, -ext.length)}.png`;
      }
    }

    // Sanitize SVG input to prevent XXE, SSRF, and script injection
    const isSvg = validation.format === "svg" || fallbackFormat === "svg";
    if (isSvg) {
      try {
        opts.signal?.throwIfAborted();
        fileBuffer = decompressSvgz(fileBuffer);
        fileBuffer = sanitizeSvg(fileBuffer);
        opts.signal?.throwIfAborted();
      } catch (err) {
        opts.signal?.throwIfAborted();
        if (isSvgClientError(err)) {
          throw new InputValidationError(
            err instanceof Error ? err.message : "Invalid SVG",
            400,
            undefined,
            svgClientErrorFields(err).code,
          );
        }
        const oom = asDecoderOutOfMemory(err);
        if (oom instanceof DecoderOutOfMemoryError) throw engineUnavailable(oom);
        throw err;
      }
      // Tools only ever see the PNG: rendering the SVG anywhere in-process
      // can't be stopped once it starts (#5153). Tools that edit the vector
      // source and never render it opt out.
      if (!opts.keepSvgVector) {
        fileBuffer = await rasterizeSvgInput(fileBuffer, {
          density: opts.svgDensity,
          maxPixels: opts.maxPixels,
          signal: opts.signal,
        });
        name = replaceExtWithPng(name);
      }
    }

    // AVIF can pass metadata validation but fail pixel decode when
    // Sharp's bundled libheif lacks support for the bitstream version.
    // A 1x1 resize forces a minimal pixel decode to catch this early.
    if (validation.format === "avif") {
      try {
        opts.signal?.throwIfAborted();
        await boundedSharp(fileBuffer, opts.maxPixels).resize(1).raw().toBuffer();
      } catch (probeErr) {
        opts.signal?.throwIfAborted();
        const probeOom = asDecoderOutOfMemory(probeErr);
        if (probeOom instanceof DecoderOutOfMemoryError) throw engineUnavailable(probeOom);
        // The safety cap tripping is not a decoder gap: answer 400 like the
        // HEIC and CLI branches do, and don't hand the file to ImageMagick.
        if (isPixelSafetyError(probeErr)) throw new InputValidationError(errorMessage(probeErr));
        // Say why the native decode was refused before trying the CLI decoder:
        // a successful fallback is otherwise a silent re-encode, and a double
        // failure would lose Sharp's reason (#1548).
        (opts.log ?? logger).info(
          { err: probeErr, format: "avif" },
          "image-input: native AVIF decode failed, trying the CLI decoder",
        );
        try {
          opts.signal?.throwIfAborted();
          fileBuffer = await decodeAnyFormat(fileBuffer, "avif", {
            maxDimension: opts.maxDimension,
            maxPixels: opts.maxPixels,
            signal: opts.signal,
          });
          opts.signal?.throwIfAborted();
          const ext = name.match(/\.[^.]+$/)?.[0];
          if (ext) name = `${name.slice(0, -ext.length)}.png`;
        } catch (rawFallbackErr) {
          opts.signal?.throwIfAborted();
          const fallbackErr = normalizeOperationalWriteError(asDecoderOutOfMemory(rawFallbackErr));
          if (isPixelSafetyError(fallbackErr)) {
            throw new InputValidationError(errorMessage(fallbackErr));
          }
          if (isDecoderUnavailable(fallbackErr) || hasServerErrorStatus(fallbackErr)) {
            throw engineUnavailable(fallbackErr);
          }
          // execFile's message ends with the tool's stderr, newline included,
          // so trim before joining or the second reason starts its own line.
          throw new InputValidationError(
            "Failed to decode AVIF file",
            422,
            stripInternalPaths(
              `${errorMessage(fallbackErr).trim()}; native decode: ${errorMessage(probeErr)}`,
            ),
          );
        }
      }
    }

    // Some external formats do not expose trustworthy dimensions until they
    // have been normalized. Re-check the actual decoder output before any
    // orientation or OCR preprocessing can allocate its full pixel surface.
    if (opts.maxPixels !== undefined || opts.maxDimension !== undefined) {
      try {
        const metadata = await boundedSharp(fileBuffer, opts.maxPixels).metadata();
        assertImageWithinLimits(metadata.width, metadata.height, opts.maxPixels, opts.maxDimension);
      } catch (err) {
        opts.signal?.throwIfAborted();
        if (err instanceof InputValidationError) throw err;
        const oom = asDecoderOutOfMemory(err);
        if (oom instanceof DecoderOutOfMemoryError) throw engineUnavailable(oom);
        throw new InputValidationError(
          "Image exceeds the decoded image safety limits",
          400,
          stripInternalPaths(err instanceof Error ? err.message : String(err)),
        );
      }
    }

    // Auto-orient non-SVG images: physically rotate pixels to match
    // the EXIF orientation tag so the worker sees upright pixels.
    if (!isSvg) {
      opts.signal?.throwIfAborted();
      try {
        fileBuffer = await autoOrient(fileBuffer, opts.log, { outputFormat: opts.outputFormat });
      } catch (rawErr) {
        opts.signal?.throwIfAborted();
        if (isToolInputError(rawErr)) {
          throw new InputValidationError(
            rawErr.message,
            400,
            undefined,
            toolInputErrorCode(rawErr),
          );
        }
        const err = asDecoderOutOfMemory(rawErr);
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw engineUnavailable(err);
        throw rawErr;
      }
      opts.signal?.throwIfAborted();
    }

    return {
      buffer: fileBuffer,
      filename: name,
    };
  }
}

/**
 * A missing decoder binary is the operator's container, not the caller's
 * file. As a 503 ENGINE_UNAVAILABLE the factory logs and reports it, the same
 * contract the media and document handlers use, instead of a 422 that blames
 * the upload (#1428). The decoder's spawn error rides along as `cause`: its
 * path and errno are the only record of which binary failed and why.
 */
export function engineUnavailable(err: unknown): InputValidationError {
  const code =
    isSafeMessageError(err) && typeof err.code === "string" && err.code.length > 0
      ? err.code
      : "ENGINE_UNAVAILABLE";
  const statusCode = hasServerErrorStatus(err) ? err.statusCode : 503;
  const converted = new InputValidationError(
    err instanceof Error ? err.message : String(err),
    statusCode,
    undefined,
    code,
  );
  converted.cause = err;
  return converted;
}

export function replaceExtWithPng(filename: string): string {
  const ext = filename.match(/\.[^.]+$/)?.[0];
  return ext ? `${filename.slice(0, -ext.length)}.png` : filename;
}

/**
 * Rasterize a sanitized SVG to PNG through the deadline-bound child render,
 * answering the way the rest of intake does: 400 for an SVG too costly to
 * render or over the pixel cap, 503 when the render process itself can't run,
 * and 422 for an SVG librsvg can't draw.
 */
export async function rasterizeSvgInput(svg: Buffer, opts: RenderSvgOptions): Promise<Buffer> {
  try {
    return await renderSvgToPng(svg, opts);
  } catch (err) {
    opts.signal?.throwIfAborted();
    const code = toolInputErrorCode(err);
    if (code) throw new InputValidationError(errorMessage(err), 400, undefined, code);
    const fault = asDecoderOutOfMemory(err);
    if (isDecoderUnavailable(fault)) throw engineUnavailable(fault);
    if (isPixelSafetyError(err)) throw new InputValidationError(errorMessage(err));
    throw new InputValidationError(
      "Failed to render SVG file",
      422,
      stripInternalPaths(errorMessage(err)),
    );
  }
}

function boundedSharp(buffer: Buffer, maxPixels?: number) {
  return maxPixels === undefined ? sharp(buffer) : sharp(buffer, { limitInputPixels: maxPixels });
}

function formatPixelLimit(maxPixels: number): string {
  return maxPixels.toLocaleString("en-US");
}

/** Reject decoded dimensions over the caller's pixel or per-side ceiling. */
export function assertImageWithinLimits(
  width: number | undefined,
  height: number | undefined,
  maxPixels: number | undefined,
  maxDimension: number | undefined,
): void {
  if (width === undefined || height === undefined || width <= 0 || height <= 0) {
    return;
  }
  if (maxDimension !== undefined && (width > maxDimension || height > maxDimension)) {
    throw new InputValidationError(
      `Image exceeds the ${maxDimension.toLocaleString("en-US")} pixel dimension safety limit (${width.toLocaleString("en-US")}x${height.toLocaleString("en-US")})`,
    );
  }
  if (maxPixels !== undefined && width * height > maxPixels) {
    throw new InputValidationError(
      `Image exceeds the ${formatPixelLimit(maxPixels)} pixel safety limit (${width}x${height})`,
    );
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isPixelSafetyError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /(?:pixel (?:dimension )?safety limit|input image exceeds pixel limit)/i.test(error.message)
  );
}
