import { sharpenAdvanced } from "@snapotter/image-engine";
import { TOOL_SETTING_LIMITS } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { runPerFrame } from "../../lib/animated-image.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  method: z.enum(["adaptive", "unsharp-mask", "high-pass"]).default("adaptive"),
  // Adaptive
  sigma: z.number().min(0.5).max(10).default(1.0),
  m1: z.number().min(0).max(10).default(1.0),
  m2: z.number().min(0).max(20).default(3.0),
  x1: z.number().min(0).max(10).default(2.0),
  y2: z.number().min(0).max(50).default(12),
  y3: z.number().min(0).max(50).default(20),
  // Unsharp Mask. amount / 100 is Sharp's m1/m2, documented up to 1,000,000.
  amount: z.number().min(0).max(TOOL_SETTING_LIMITS.sharpening.amount).default(100),
  radius: z.number().min(0.1).max(5).default(1.0),
  threshold: z.number().min(0).max(255).default(0),
  // High-Pass
  strength: z.number().min(0).max(100).default(50),
  kernelSize: z.union([z.literal(3), z.literal(5)]).default(3),
  // Noise reduction
  denoise: z.enum(["off", "light", "medium", "strong"]).default("off"),
});

export function registerSharpening(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "sharpening",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image sharpening failed",
      (s) => s?.method ?? "adaptive",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);

        // sharpen, median and convolve sample neighbouring rows. Run over Sharp's
        // stacked frame strip they reach into the next frame and leave a halo
        // along every frame edge, so animation goes a frame at a time (#1083).
        const core = async (source: Buffer, format = outputFormat): Promise<Buffer> => {
          let image = sharp(source);

          image = await sharpenAdvanced(image, {
            method: settings.method,
            sigma: settings.sigma,
            m1: settings.m1,
            m2: settings.m2,
            x1: settings.x1,
            y2: settings.y2,
            y3: settings.y3,
            amount: settings.amount,
            radius: settings.radius,
            threshold: settings.threshold,
            strength: settings.strength,
            kernelSize: settings.kernelSize,
            denoise: settings.denoise,
          });

          // vips_convolve (high-pass) on a 3-channel image outputs 32-bit float
          // bands (0..255), which LZW tiffsave writes as a float scRGB TIFF where
          // values >= 1.0 clamp to white. Materialising through PNG casts back to
          // 8-bit uchar first (#2586).
          const finalImage = format.format === "tiff" ? sharp(await image.png().toBuffer()) : image;
          return await finalImage.toFormat(format.format, format.encoderOptions).toBuffer();
        };

        let buffer: Buffer;
        try {
          buffer =
            (await runPerFrame(inputBuffer, outputFormat, core)) ?? (await core(inputBuffer));
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        return { buffer, filename, contentType: outputFormat.contentType };
      },
    ),
  });
}
