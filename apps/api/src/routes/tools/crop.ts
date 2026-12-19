import { crop } from "@snapotter/image-engine";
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
  left: z.number().min(0),
  top: z.number().min(0),
  width: z.number().positive(),
  height: z.number().positive(),
  unit: z.enum(["px", "percent"]).optional(),
});

export function registerCrop(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "crop",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image crop failed",
      (s) => s?.unit ?? "px",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        const frames = await readAnimationFor(inputBuffer, outputFormat.format);
        // Sharp cannot stack APNG frames, so those crop one frame at a time and
        // go back out through the APNG writer (#1181).
        if (needsPerFrame(frames)) {
          const perFrame = await runPerFrame(inputBuffer, outputFormat, async (frame) => {
            const result = await crop(sharp(frame), settings);
            return result.toFormat("png").toBuffer();
          });
          if (!perFrame) throw new Error("APNG frames must crop one at a time");
          return { buffer: perFrame, filename, contentType: outputFormat.contentType };
        }
        const image = openAnimated(inputBuffer, frames);
        const result = await crop(image, settings);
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
