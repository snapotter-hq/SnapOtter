import { MAX_RESIZE_OUTPUT_DIMENSION } from "@snapotter/image-engine";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp, { type Metadata } from "sharp";
import { z } from "zod";
import { isMultiPageTiff, readAnimation, runPerFrame } from "../../lib/animated-image.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import {
  inputOutputFormat,
  outputFormatFor,
  resolveOutputFormat,
} from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  target: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4", "custom"]).default("1:1"),
  ratioW: z.number().int().min(1).max(100).default(1),
  ratioH: z.number().int().min(1).max(100).default(1),
  background: z.enum(["color", "transparent", "blur"]).default("color"),
  color: hexColor.default("#ffffff"),
  padding: z.number().int().min(0).max(50).default(0),
});

/** Compute canvas dimensions for the given target aspect ratio. */
export function canvasFor(w: number, h: number, target: string): { cw: number; ch: number } {
  const [tw, th] = target.split(":").map(Number);
  const targetRatio = tw / th;
  const srcRatio = w / h;

  let cw: number;
  let ch: number;

  if (srcRatio > targetRatio) {
    // Image is wider than target: expand height
    cw = w;
    ch = Math.round(w / targetRatio);
  } else {
    // Image is taller than target: expand width
    ch = h;
    cw = Math.round(h * targetRatio);
  }

  return { cw, ch };
}

/**
 * libvips refuses to read back an image above 16383 x 16383 pixels (sharp's
 * default limitInputPixels), and the pad pipeline re-reads its own canvas, so
 * a bigger canvas only fails after minutes of work on a multi-gigapixel blur.
 */
export const MAX_PAD_CANVAS_PIXELS = MAX_RESIZE_OUTPUT_DIMENSION ** 2;

type PadSettings = Pick<z.infer<typeof settingsSchema>, "target" | "ratioW" | "ratioH" | "padding">;

/** Final padded canvas for a w x h source: the target ratio plus the uniform margin. */
export function padCanvasFor(
  w: number,
  h: number,
  settings: PadSettings,
): { finalW: number; finalH: number } {
  const ratioStr =
    settings.target === "custom" ? `${settings.ratioW}:${settings.ratioH}` : settings.target;
  const { cw, ch } = canvasFor(w, h, ratioStr);
  // Extra uniform padding margin (% of the canvas larger side)
  const margin = settings.padding > 0 ? Math.round((Math.max(cw, ch) * settings.padding) / 100) : 0;
  return { finalW: cw + margin * 2, finalH: ch + margin * 2 };
}

export function assertPadCanvasFits(finalW: number, finalH: number): void {
  if (finalW * finalH > MAX_PAD_CANVAS_PIXELS) {
    throw new ToolInputError(
      `The padded image would be ${finalW} x ${finalH} pixels, over the ${MAX_PAD_CANVAS_PIXELS.toLocaleString("en-US")} pixel limit. Use a less extreme ratio or less padding.`,
      { code: "RESULT_TOO_LARGE" },
    );
  }
}

function parseHex(hex: string) {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

export function registerImagePad(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "image-pad",
    settingsSchema,
    outputFormat: inputOutputFormat,
    // Rejects an oversized canvas at submit time. The same check runs per frame
    // in the job, which also covers pipeline and batch runs that skip this hook.
    preValidate: async ({ inputs, settings }) => {
      let meta: Metadata;
      try {
        meta = await sharp(inputs[0].buffer).metadata();
      } catch {
        // Unreadable headers are the job's to classify (asInputErrorIfUndecodable).
        return;
      }
      if (!meta.width || !meta.height) return;
      const { finalW, finalH } = padCanvasFor(meta.width, meta.pageHeight ?? meta.height, settings);
      assertPadCanvasFits(finalW, finalH);
    },
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image padding failed",
      (s) => s?.background ?? "color",
      async (inputBuffer, settings, filename) => {
        // A transparent background forces a container with alpha. PNG is that
        // container for a still, but it cannot hold frames, so an animation goes
        // to WebP instead of being flattened (#1083), and a multi-page TIFF stays
        // TIFF, which holds alpha too (#4877). An APNG is the exception: PNG
        // already carries its frames and alpha, so it keeps its container
        // (#1181). No quality for the forced PNG: Sharp reads it as palette
        // quantisation, which dithers the padded image (#710).
        const resolved = await resolveOutputFormat(inputBuffer, filename);
        const animation = await readAnimation(inputBuffer);
        const keepsPng = animation.animated && animation.container === "apng";
        const outputFormat =
          settings.background !== "transparent" ||
          keepsPng ||
          (await isMultiPageTiff(inputBuffer, resolved.format))
            ? resolved
            : animation.animated
              ? outputFormatFor("webp", 95)
              : outputFormatFor("png");

        // The blur background composites the original over a blurred canvas, and
        // a composite lands on the first frame only, so animation is handled a
        // frame at a time (#1083).
        const core = async (source: Buffer, format = outputFormat): Promise<Buffer> => {
          const meta = await sharp(source).metadata();
          const w = meta.width ?? 1;
          const h = meta.height ?? 1;

          const { finalW, finalH } = padCanvasFor(w, h, settings);
          assertPadCanvasFits(finalW, finalH);

          const padTop = Math.floor((finalH - h) / 2);
          const padBottom = finalH - h - padTop;
          const padLeft = Math.floor((finalW - w) / 2);
          const padRight = finalW - w - padLeft;

          let buf: Buffer;

          if (settings.background === "blur") {
            // Instagram-style: blurred cover fill + sharp original composited on top
            const blurred = await sharp(source)
              .resize(finalW, finalH, { fit: "cover" })
              .blur(20)
              .png()
              .toBuffer();
            buf = await sharp(blurred)
              .composite([{ input: source, top: padTop, left: padLeft }])
              .png()
              .toBuffer();
          } else if (settings.background === "transparent") {
            buf = await sharp(source)
              .ensureAlpha()
              .extend({
                top: padTop,
                bottom: padBottom,
                left: padLeft,
                right: padRight,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .png()
              .toBuffer();
          } else {
            const c = parseHex(settings.color);
            buf = await sharp(source)
              // PNG for the same reason as the transparent branch above: out of a
              // GIF, the padding colour has to exist in the source palette
              // (#1190). Animated input is already PNG frames by this point.
              .extend({
                top: padTop,
                bottom: padBottom,
                left: padLeft,
                right: padRight,
                background: { r: c.r, g: c.g, b: c.b, alpha: 1 },
              })
              .png()
              .toBuffer();
          }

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
          filename: `${base}_padded.${ext}`,
          contentType: outputFormat.contentType,
        };
      },
    ),
  });
}
