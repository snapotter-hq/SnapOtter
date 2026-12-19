import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  detectTextBoxes,
  fastLanguageUnsupportedReason,
  getOcrRuntimeCapability,
  inpaint,
} from "@snapotter/ai";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { assertSingleFrameFor } from "../../lib/animated-image.js";
import { autoOrient } from "../../lib/auto-orient.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { ocrRuntimeUnavailable } from "../../lib/ocr-capability.js";
import { outputFormatFor } from "../../lib/output-format.js";
import {
  buildMaskPng,
  growRect,
  MAX_WATERMARK_REGIONS,
  type PixelRect,
  regionToPixels,
  selectTextBoxes,
} from "../../lib/watermark-mask.js";
import { createToolRoute } from "../tool-factory.js";

const DEFAULT_QUALITY = 95;
const NO_TEXT_FOUND_WARNING = "No text was found to erase, so the image is unchanged.";
const IMAGE_TOO_LARGE_MESSAGE = "This image is too large to erase text from";
// Input containers whose encoder the tool offers, so an unchanged image can go back as it came.
const KEEPABLE_FORMATS = new Set(["jpeg", "png", "webp", "avif"]);
// A region's fractions can round up past the edge by float error, nothing more.
const EDGE_TOLERANCE = 1e-6;

const regionSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().gt(0).max(1),
    height: z.number().gt(0).max(1),
  })
  .refine((r) => r.x + r.width <= 1 + EDGE_TOLERANCE && r.y + r.height <= 1 + EDGE_TOLERANCE, {
    message: "A region must stay inside the image",
  });

const settingsSchema = z.object({
  // Fractions of the image, so a preset for one supplier fits every photo size.
  regions: z.array(regionSchema).max(MAX_WATERMARK_REGIONS).default([]),
  // Off: erase the regions as drawn (fixed watermark positions). On: find text
  // with OCR and erase only that, inside the regions when any are given.
  detect: z.boolean().default(false),
  // 0-100. Higher also erases text the detector is less sure about.
  sensitivity: z.number().int().min(0).max(100).default(50),
  // Percent of each text box's height added on every side before erasing.
  padding: z.number().int().min(0).max(100).default(20),
  detector: z.enum(["fast", "balanced", "best"]).default("fast"),
  language: z.enum(["auto", "en", "de", "fr", "es", "zh", "ja", "ko", "ar"]).default("en"),
  outputFormat: z.enum(["png", "jpeg", "webp", "avif"]).default("png"),
  quality: z.number().int().min(1).max(100).optional(),
});

type Settings = z.output<typeof settingsSchema>;

async function encode(
  image: Buffer,
  settings: Settings,
): Promise<{ buffer: Buffer; extension: string; contentType: string }> {
  const format = outputFormatFor(settings.outputFormat, settings.quality ?? DEFAULT_QUALITY);
  let encoder = sharp(image);
  if (format.format === "jpeg") encoder = encoder.flatten({ background: "#ffffff" });
  const buffer = await encoder.toFormat(format.format, format.encoderOptions).toBuffer();
  return { buffer, extension: format.extension, contentType: format.contentType };
}

/**
 * What can be refused from the settings alone. Runs before enqueue on the
 * route and again in the process function, which batch and pipeline runs reach
 * without the route.
 */
function assertRequestable(settings: Settings): void {
  if (settings.regions.length === 0 && !settings.detect) {
    throw new ToolInputError("Give at least one region to erase, or turn on text detection.", {
      code: "INVALID_SETTINGS",
    });
  }
  if (settings.detect && settings.detector === "fast") {
    const unsupported = fastLanguageUnsupportedReason(settings.language);
    if (unsupported) throw new ToolInputError(unsupported, { code: "FEATURE_INCOMPATIBLE" });
  }
  if (settings.detect && settings.detector !== "fast") {
    // Fast reads boxes with the bundled Tesseract; the other tiers need the OCR pack.
    const capability = getOcrRuntimeCapability();
    if (!capability.available || !capability.qualities.includes(settings.detector)) {
      throw ocrRuntimeUnavailable(settings.detector, capability);
    }
  }
}

async function restoreAlpha(erased: Buffer, source: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(source)
    .ensureAlpha()
    .extractChannel(3)
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Sharp applies removeAlpha after joinChannel in one pipeline, so strip first.
  const rgb = await sharp(erased).removeAlpha().png().toBuffer();
  return sharp(rgb)
    .joinChannel(data, { raw: { width: info.width, height: info.height, channels: 1 } })
    .png()
    .toBuffer();
}

export async function removeTextWatermark(
  inputBuffer: Buffer,
  settings: Settings,
  filename: string,
  ctx?: { scratchDir?: string; signal?: AbortSignal; report?: (p: number, s?: string) => void },
) {
  assertRequestable(settings);
  // One mask covers the whole file, so a GIF, animated WebP, APNG or multi-page
  // TIFF would be erased on its first frame and the rest dropped.
  for (const container of ["webp", "png", "tiff"]) {
    await assertSingleFrameFor(inputBuffer, container);
  }
  const oriented = await autoOrient(inputBuffer);
  const meta = await sharp(oriented).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;

  const scratchDir = ctx?.scratchDir ?? join(tmpdir(), "snapotter-scratch", randomUUID());
  const needsCleanup = !ctx?.scratchDir;
  if (needsCleanup) await mkdir(scratchDir, { recursive: true });

  const stem = filename.replace(/\.[^.]+$/, "");
  try {
    let rects: PixelRect[];
    if (settings.detect) {
      ctx?.report?.(10, "Finding text");
      let detected: Awaited<ReturnType<typeof detectTextBoxes>>;
      try {
        detected = await detectTextBoxes(oriented, scratchDir, {
          quality: settings.detector,
          language: settings.language,
          maxPixels: env.MAX_OCR_INPUT_PIXELS,
          signal: ctx?.signal,
        });
      } catch (err) {
        throw await asInputErrorIfUndecodable(oriented, err);
      }
      rects = selectTextBoxes(
        detected.boxes,
        settings.regions,
        width,
        height,
        settings.sensitivity,
      ).map((box) => growRect(box, settings.padding, width, height));
    } else {
      // Detection is capped by detectTextBoxes; without it nothing else bounds
      // the width * height mask buildMaskPng allocates, so use the same limit.
      const maxPixels = env.MAX_OCR_INPUT_PIXELS;
      if (maxPixels > 0 && width * height > maxPixels) {
        throw new ToolInputError(IMAGE_TOO_LARGE_MESSAGE, { code: "IMAGE_TOO_LARGE" });
      }
      rects = settings.regions.map((region) => regionToPixels(region, width, height));
    }

    if (rects.length === 0) {
      // Nothing was erased, so hand the image back in the format it came in
      // rather than inflating a JPEG into a PNG.
      const keep = KEEPABLE_FORMATS.has(meta.format ?? "") ? (meta.format as string) : null;
      const unchanged = await encode(
        oriented,
        keep ? { ...settings, outputFormat: keep as Settings["outputFormat"] } : settings,
      );
      return {
        buffer: unchanged.buffer,
        filename: `${stem}_erased.${unchanged.extension}`,
        contentType: unchanged.contentType,
        // `warnings` is what batch notes and pipeline steps read from a stored
        // result; `warning` is what a single run's result payload carries.
        resultPayload: { warning: NO_TEXT_FOUND_WARNING, warnings: [NO_TEXT_FOUND_WARNING] },
      };
    }

    ctx?.report?.(40, "Erasing");
    const mask = await buildMaskPng(width, height, rects);
    let erased: Buffer;
    try {
      erased = await inpaint(
        oriented,
        mask,
        scratchDir,
        (percent, stage) => ctx?.report?.(40 + Math.max(0, Math.min(100, percent)) * 0.5, stage),
        "fast",
        { signal: ctx?.signal },
      );
    } catch (err) {
      throw await asInputErrorIfUndecodable(oriented, err);
    }

    // LaMa reads and writes RGB, so put the source's transparency back.
    if (meta.hasAlpha) erased = await restoreAlpha(erased, oriented);
    const result = await encode(erased, settings);
    return {
      buffer: result.buffer,
      filename: `${stem}_erased.${result.extension}`,
      contentType: result.contentType,
    };
  } finally {
    if (needsCleanup) await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function registerRemoveTextWatermark(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "remove-text-watermark",
    settingsSchema,
    preValidate: ({ settings }) => assertRequestable(settings),
    process: withImageEncodeContext<Settings>(
      "Text watermark removal failed",
      (s) => s?.outputFormat ?? "png",
      removeTextWatermark,
    ),
  });
}
