import { flip, rotate, type SharpFormat } from "@snapotter/image-engine";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  angle: z.number().finite().default(0),
  horizontal: z.boolean().default(false),
  vertical: z.boolean().default(false),
  transparent: z.boolean().default(false),
});

/**
 * Encoders that keep a full alpha channel. JPEG has none, and GIF only binary
 * transparency, which would leave the antialiased corners jagged, so both
 * formats stay on the opaque black default even when transparency is asked for.
 */
const ALPHA_OUTPUT_FORMATS = new Set<SharpFormat>(["png", "webp", "avif", "tiff", "jxl"]);

export function registerRotate(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "rotate",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image rotation failed",
      (s) => `${s?.angle ?? 0}_${s?.horizontal ? "h" : ""}${s?.vertical ? "v" : ""}`,
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);

        /**
         * Sharp refuses to rotate multi-page input ("Rotate is not supported for
         * multi-page images"), and a vertical flip mirrors the whole strip, which
         * reverses the frame order on top of flipping each frame. Both are avoided
         * by running one frame at a time (#1083).
         */
        const core = async (buffer: Buffer, format = outputFormat): Promise<Buffer> => {
          let image = sharp(buffer);

          // Apply rotation first
          if (settings.angle !== 0) {
            const angle = ((settings.angle % 360) + 360) % 360;
            image = await rotate(image, {
              angle,
              transparent: settings.transparent && ALPHA_OUTPUT_FORMATS.has(format.format),
            });
          }

          // Then apply flip/flop
          if (settings.horizontal || settings.vertical) {
            image = await flip(image, {
              horizontal: settings.horizontal,
              vertical: settings.vertical,
            });
          }

          return await image.toFormat(format.format, format.encoderOptions).toBuffer();
        };

        // Nothing to turn means nothing to decompose. Re-encoding the animation
        // in one pass keeps every frame, rather than splitting and rebuilding it
        // for a transform that was never asked for.
        //
        // It does still pay one palette pass: GIF output asks for a fresh palette
        // so that the turning cases can express the colours they introduce
        // (#1190), and this path cannot opt out of that without deciding per
        // setting which cases are pure. On a photographic animation that costs up
        // to 36 on a channel.
        let buffer: Buffer;
        try {
          const animation = await readAnimationFor(inputBuffer, outputFormat.format);
          if (
            settings.angle === 0 &&
            !settings.horizontal &&
            !settings.vertical &&
            !needsPerFrame(animation)
          ) {
            buffer = await openAnimated(inputBuffer, animation)
              .toFormat(outputFormat.format, outputFormat.encoderOptions)
              .toBuffer();
          } else {
            buffer =
              (await runPerFrame(inputBuffer, outputFormat, core)) ?? (await core(inputBuffer));
          }
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        return { buffer, filename, contentType: outputFormat.contentType };
      },
    ),
  });
}
