import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_PERCENTAGE,
  resize,
  type SharpFormat,
} from "@snapotter/image-engine";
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

const settingsSchema = z
  .object({
    width: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    height: z.number().int().positive().max(MAX_RESIZE_OUTPUT_DIMENSION).optional(),
    fit: z.enum(["contain", "cover", "fill", "inside", "outside"]).default("contain"),
    withoutEnlargement: z.boolean().default(false),
    percentage: z.number().finite().positive().max(MAX_RESIZE_PERCENTAGE).optional(),
  })
  .refine((s) => s.width !== undefined || s.height !== undefined || s.percentage !== undefined, {
    message: "At least one of width, height, or percentage is required",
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
        // Sharp cannot stack APNG frames, so those resize one frame at a time
        // and go back out through the APNG writer (#1181).
        if (needsPerFrame(frames)) {
          const perFrame = await runPerFrame(inputBuffer, outputFormat, async (frame) => {
            const result = await resize(sharp(frame), {
              ...settings,
              maxOutputPixels: env.MAX_RESIZE_OUTPUT_PIXELS,
              ...(settings.fit === "contain" ? { background: TRANSPARENT_BACKGROUND } : {}),
            });
            return result.toFormat("png").toBuffer();
          });
          if (!perFrame) throw new Error("APNG frames must resize one at a time");
          return { buffer: perFrame, filename, contentType: outputFormat.contentType };
        }
        const image = openAnimated(inputBuffer, frames);
        // Sharp pads contain with opaque black. Use transparent padding when
        // the output format can carry alpha; JPEG keeps the opaque default.
        const result = await resize(image, {
          ...settings,
          // Operator setting: 0 lifts the pixel cap, undefined would fall back
          // to the shared default. The per-side ceiling still applies.
          maxOutputPixels: env.MAX_RESIZE_OUTPUT_PIXELS,
          ...(settings.fit === "contain" && ALPHA_OUTPUT_FORMATS.has(outputFormat.format)
            ? { background: TRANSPARENT_BACKGROUND }
            : {}),
        });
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
