import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { runPerFrame } from "../../lib/animated-image.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  strength: z.number().min(0.1).max(1).default(0.5),
  color: hexColor.default("#000000"),
  radius: z.number().int().min(0).max(100).default(70),
  softness: z.number().int().min(0).max(100).default(50),
  roundness: z.number().int().min(0).max(100).default(100),
  centerX: z.number().int().min(0).max(100).default(50),
  centerY: z.number().int().min(0).max(100).default(50),
});

export function registerVignette(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "vignette",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Vignette failed",
      () => "vignette",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        // The gradient is composited, and a composite lands on the first frame
        // only, so animation is handled a frame at a time (#1083).
        const core = async (source: Buffer, format = outputFormat): Promise<Buffer> => {
          const meta = await sharp(source).metadata();
          const w = meta.width ?? 1;
          const h = meta.height ?? 1;

          const { radius, softness, roundness, centerX, centerY } = settings;

          // Outer radius of the gradient (percentage of the half-diagonal)
          const outerR = radius / 100;
          // Inner transparent stop: higher softness pushes it inward (more feather)
          const innerStop = Math.max(0, Math.min(1, outerR * (1 - softness / 100)));

          // For roundness < 100, stretch the gradient to match image aspect ratio.
          // At roundness 0 the gradient is fully elliptical (matching the image AR);
          // at roundness 100 it is a perfect circle.
          const ar = w / h;
          const roundFactor = roundness / 100;
          // scaleX: interpolate from aspect ratio to 1 as roundness goes 0..100
          const scaleX = ar >= 1 ? 1 : 1 / (roundFactor + (1 - roundFactor) * ar);
          const scaleY = ar >= 1 ? roundFactor + (1 - roundFactor) / ar : 1;

          const gradientTransform =
            roundness < 100
              ? ` gradientTransform="translate(${centerX / 100} ${centerY / 100}) scale(${scaleX.toFixed(6)} ${scaleY.toFixed(6)}) translate(-${centerX / 100} -${centerY / 100})"`
              : "";

          // Build radial-gradient SVG overlay
          const svg = Buffer.from(
            `<svg width="${w}" height="${h}">` +
              `<defs><radialGradient id="v" cx="${centerX}%" cy="${centerY}%" r="${outerR * 100}%"${gradientTransform}>` +
              `<stop offset="${(innerStop * 100).toFixed(1)}%" stop-color="${settings.color}" stop-opacity="0"/>` +
              `<stop offset="100%" stop-color="${settings.color}" stop-opacity="${settings.strength}"/>` +
              `</radialGradient></defs>` +
              `<rect width="100%" height="100%" fill="url(#v)"/>` +
              `</svg>`,
          );

          const overlay = await sharp(svg).resize(w, h).toBuffer();

          // PNG: the overlay darkens toward a colour the source palette need not
          // hold, and a GIF intermediate could not express the gradient (#1190).
          const buf = await sharp(source)
            .composite([{ input: overlay, blend: "over" }])
            .png()
            .toBuffer();

          return await sharp(buf).toFormat(format.format, format.encoderOptions).toBuffer();
        };

        let buffer: Buffer;
        try {
          buffer =
            (await runPerFrame(inputBuffer, outputFormat, core)) ?? (await core(inputBuffer));
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        const base = filename.replace(/\.[^.]+$/, "");
        const ext = outputFormat.extension;
        return {
          buffer,
          filename: `${base}_vignette.${ext}`,
          contentType: outputFormat.contentType,
        };
      },
    ),
  });
}
