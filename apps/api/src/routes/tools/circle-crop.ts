import { TOOL_SETTING_LIMITS } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp, { type OverlayOptions } from "sharp";
import { z } from "zod";
import { hexColor, transparentOrHexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { assertOutputRasterFits } from "../../lib/output-budget.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  // Framing: zoom (>=1 crops tighter) + where the circle sits in the image (0..1).
  zoom: z.number().min(1).max(5).default(1),
  offsetX: z.number().min(0).max(1).default(0.5),
  offsetY: z.number().min(0).max(1).default(0.5),
  // Styling.
  borderWidth: z.number().int().min(0).max(200).default(0),
  borderColor: hexColor.default("#ffffff"),
  // "transparent" leaves the corners clear; a hex fills them.
  background: transparentOrHexColor.default("transparent"),
  // Final output dimension in px (square). Omitted = native size. Bounded by
  // the shared image ceiling; MAX_RESIZE_OUTPUT_PIXELS still bounds the area.
  outputSize: z
    .number()
    .int()
    .min(16)
    .max(TOOL_SETTING_LIMITS["circle-crop"].outputSize)
    .optional(),
});

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function assertCircleCropOutput(outputSize: number): void {
  assertOutputRasterFits(`An outputSize of ${outputSize}px`, outputSize, outputSize);
}

export function registerCircleCrop(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "circle-crop",
    settingsSchema,
    // The square output's pixel count is only knowable from outputSize, so the
    // cap cannot live in the schema. Check it before enqueueing, and again in
    // the process fn for batch and pipeline runs that skip this hook.
    preValidate: ({ settings }) => {
      if (settings.outputSize) {
        assertCircleCropOutput(settings.outputSize);
      }
    },
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Circle crop failed",
      () => "circle-crop",
      async (inputBuffer, settings, filename) => {
        if (settings.outputSize) {
          assertCircleCropOutput(settings.outputSize);
        }
        const meta = await sharp(inputBuffer).metadata();
        const W = meta.width ?? 1;
        const H = meta.height ?? 1;

        // The circle's bounding square, derived from zoom + offsets.
        let d = Math.round(Math.min(W, H) / settings.zoom);
        d = Math.max(8, Math.min(d, W, H));
        let left = Math.round((W - d) * settings.offsetX);
        let top = Math.round((H - d) * settings.offsetY);
        left = Math.max(0, Math.min(left, W - d));
        top = Math.max(0, Math.min(top, H - d));

        const bw = Math.min(settings.borderWidth, Math.floor(d / 2));
        const canvas = d + 2 * bw;

        // Extract the square, mask it to a circle. PNG, so a JPEG source does not
        // pay a second generation at Sharp's default quality here (#1190).
        let squareBuf: Buffer;
        try {
          squareBuf = await sharp(inputBuffer)
            .extract({ left, top, width: d, height: d })
            .png()
            .toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        const circleMask = Buffer.from(
          `<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}" fill="#fff"/></svg>`,
        );
        const imgCircle = await sharp(squareBuf)
          .ensureAlpha()
          .composite([{ input: circleMask, blend: "dest-in" }])
          .png()
          .toBuffer();

        // Compose: background, optional border ring, then the circular image.
        const bg =
          settings.background === "transparent"
            ? { r: 0, g: 0, b: 0, alpha: 0 }
            : { ...hexToRgb(settings.background), alpha: 1 };
        const layers: OverlayOptions[] = [];
        if (bw > 0) {
          const ring = Buffer.from(
            `<svg width="${canvas}" height="${canvas}"><circle cx="${canvas / 2}" cy="${canvas / 2}" r="${d / 2 + bw}" fill="${settings.borderColor}"/></svg>`,
          );
          layers.push({ input: ring, left: 0, top: 0 });
        }
        layers.push({ input: imgCircle, left: bw, top: bw });

        let out = await sharp({
          create: { width: canvas, height: canvas, channels: 4, background: bg },
        })
          .composite(layers)
          .png()
          .toBuffer();

        if (settings.outputSize) {
          out = await sharp(out)
            .resize(settings.outputSize, settings.outputSize, { fit: "fill" })
            .png()
            .toBuffer();
        }

        const base = filename.replace(/\.[^.]+$/, "");
        return { buffer: out, filename: `${base}_circle.png`, contentType: "image/png" };
      },
    ),
  });
}
