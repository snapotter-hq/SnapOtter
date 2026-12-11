import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_PERCENTAGE,
  resize,
  type SharpFormat,
} from "@snapotter/image-engine";
import { isSocialMediaPresetId, SOCIAL_MEDIA_PRESET_BY_ID } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  readTiffPagesFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

/** Output formats whose encoders keep an alpha channel. */
const ALPHA_OUTPUT_FORMATS: ReadonlySet<SharpFormat> = new Set<SharpFormat>([
  "png",
  "webp",
  "avif",
  "gif",
  "tiff",
  "jxl",
]);

const TRANSPARENT_BACKGROUND = { r: 0, g: 0, b: 0, alpha: 0 } as const;

function parseHex(hex: string) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
    alpha: 1,
  };
}

const settingsSchema = z
  .object({
    width: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    height: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    fit: z.enum(["contain", "cover", "fill", "inside", "outside"]).optional(),
    withoutEnlargement: z.boolean().default(false),
    percentage: z.number().finite().positive().max(MAX_RESIZE_PERCENTAGE).optional(),
    // A named platform canvas. The pixel size lives in SOCIAL_MEDIA_PRESETS so
    // the API and the web picker cannot disagree (#1071).
    preset: z.string().optional(),
    // Padding colour for contain. Without it, alpha formats stay transparent and
    // JPEG keeps Sharp's opaque black.
    background: hexColor.optional(),
  })
  .superRefine((s, ctx) => {
    if (s.preset !== undefined) {
      if (!isSocialMediaPresetId(s.preset)) {
        ctx.addIssue({
          code: "custom",
          path: ["preset"],
          message: `Unknown preset "${s.preset}"`,
        });
        return;
      }
      if (s.width !== undefined || s.height !== undefined || s.percentage !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["preset"],
          message: "A preset sets the size; use width, height, or percentage without a preset",
        });
      }
      return;
    }
    if (s.width === undefined && s.height === undefined && s.percentage === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["width"],
        message: "At least one of width, height, percentage, or preset is required",
      });
    }
  })
  .transform((s) => {
    if (s.preset === undefined) return { ...s, fit: s.fit ?? ("contain" as const) };
    const preset = SOCIAL_MEDIA_PRESET_BY_ID[s.preset];
    // A platform canvas is meant to be filled, so a bare preset crops to cover;
    // an explicit fit (contain, fill, ...) still wins.
    return { ...s, width: preset.width, height: preset.height, fit: s.fit ?? ("cover" as const) };
  });

export function registerResize(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "resize",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image resize failed",
      (s) => s?.fit ?? "contain",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        // resize is page-aware, so a GIF/WebP animation and a TIFF page stack
        // both keep every frame through it.
        const frames =
          outputFormat.format === "tiff"
            ? await readTiffPagesFor(inputBuffer, outputFormat.format)
            : await readAnimationFor(inputBuffer, outputFormat.format);
        // A named preset and its fit are resolved by the schema, so build one
        // option set for both paths and drop the two string settings. Sharp pads
        // contain with opaque black. Use the requested colour when one is
        // given, else transparent padding when the output can carry alpha; JPEG
        // keeps the opaque default.
        const background =
          settings.fit === "contain"
            ? settings.background
              ? parseHex(settings.background)
              : ALPHA_OUTPUT_FORMATS.has(outputFormat.format)
                ? TRANSPARENT_BACKGROUND
                : undefined
            : undefined;
        const resizeOptions = {
          width: settings.width,
          height: settings.height,
          fit: settings.fit,
          withoutEnlargement: settings.withoutEnlargement,
          percentage: settings.percentage,
          // Operator setting: 0 lifts the pixel cap, undefined would fall back
          // to the shared default. The per-side ceiling still applies.
          maxOutputPixels: env.MAX_RESIZE_OUTPUT_PIXELS,
          ...(background ? { background } : {}),
        };
        // Sharp cannot stack APNG frames, so those resize one frame at a time
        // and go back out through the APNG writer (#1181).
        if (needsPerFrame(frames)) {
          const perFrame = await runPerFrame(inputBuffer, outputFormat, async (frame) => {
            const result = await resize(sharp(frame), resizeOptions);
            return result.toFormat("png").toBuffer();
          });
          if (!perFrame) throw new Error("APNG frames must resize one at a time");
          return { buffer: perFrame, filename, contentType: outputFormat.contentType };
        }
        const image = openAnimated(inputBuffer, frames);
        const result = await resize(image, resizeOptions);
        let buffer: Buffer;
        try {
          buffer = await result
            .toFormat(outputFormat.format, outputFormat.encoderOptions)
            .toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        return { buffer, filename, contentType: outputFormat.contentType };
      },
    ),
  });
}
