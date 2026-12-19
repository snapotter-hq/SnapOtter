import { extname } from "node:path";
import { TOOL_SETTING_LIMITS } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { isAnimated, isMultiPageTiff, runPerFrame } from "../../lib/animated-image.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { assertOutputRasterFits } from "../../lib/output-budget.js";
import {
  inputOutputFormat,
  outputFormatFor,
  resolveOutputFormat,
} from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  // Bounded by the shared image ceiling; the route still checks the final
  // canvas because a border grows the input on every side.
  borderWidth: z.number().int().min(0).max(TOOL_SETTING_LIMITS.border.borderWidth).default(10),
  borderColor: hexColor.default("#000000"),
  padding: z.number().int().min(0).max(200).default(0),
  paddingColor: hexColor.default("#FFFFFF"),
  cornerRadius: z.number().int().min(0).max(2000).default(0),
  shadow: z.boolean().default(false),
  shadowBlur: z.number().int().min(1).max(200).default(15),
  shadowOffsetX: z.number().int().min(-50).max(50).default(0),
  shadowOffsetY: z.number().int().min(-50).max(50).default(5),
  shadowColor: hexColor.default("#000000"),
  shadowOpacity: z.number().min(0).max(100).default(40),
});

function parseHex(hex: string) {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

type BorderSettings = z.infer<typeof settingsSchema>;

/**
 * The final canvas is the input plus padding and border on every side, plus
 * the shadow's spread and offset. Refuse it before the worker allocates
 * (#4406). `height` is one frame's height, not an animated strip's.
 */
async function assertBorderOutputFits(buffer: Buffer, settings: BorderSettings): Promise<void> {
  let width: number;
  let height: number;
  try {
    const meta = await sharp(buffer).metadata();
    if (!meta.width || !(meta.pageHeight ?? meta.height)) return;
    width = meta.width;
    height = meta.pageHeight ?? (meta.height as number);
  } catch {
    // Unreadable headers are the job's to classify as an undecodable input.
    return;
  }

  const sides = settings.padding + settings.borderWidth;
  width += sides * 2;
  height += sides * 2;
  if (settings.shadow) {
    const spread = Math.ceil(settings.shadowBlur * 2);
    width +=
      Math.max(0, spread - settings.shadowOffsetX) + Math.max(0, spread + settings.shadowOffsetX);
    height +=
      Math.max(0, spread - settings.shadowOffsetY) + Math.max(0, spread + settings.shadowOffsetY);
  }
  assertOutputRasterFits(
    `A ${settings.borderWidth}px border and ${settings.padding}px padding`,
    width,
    height,
  );
}

export function registerBorder(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "border",
    settingsSchema,
    outputFormat: inputOutputFormat,
    // The canvas depends on the decoded input, so the cap can only be checked
    // after intake. Batch and pipeline runs skip this hook, so the process fn
    // runs the same check.
    preValidate: ({ inputs, settings }) => assertBorderOutputFits(inputs[0].buffer, settings),
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image border failed",
      (s) => (s?.shadow ? "shadow" : "border"),
      async (inputBuffer, settings, filename) => {
        await assertBorderOutputFits(inputBuffer, settings);
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        const ALPHA_FORMATS = new Set(["png", "webp", "avif"]);
        const needsAlpha = settings.cornerRadius > 0 || settings.shadow;
        // Rounded corners and drop shadows need full alpha. PNG is the right
        // landing place for a still, but it cannot hold frames, so an animation
        // switches to WebP instead of being flattened (#1083, #3067), and a
        // multi-page TIFF stays TIFF, which holds alpha too (#4877). No quality
        // on the forced PNG: Sharp reads it as palette quantisation (#710).
        const useFormat =
          needsAlpha &&
          !ALPHA_FORMATS.has(outputFormat.format) &&
          !(await isMultiPageTiff(inputBuffer, outputFormat.format))
            ? (await isAnimated(inputBuffer))
              ? outputFormatFor("webp", outputFormat.quality)
              : outputFormatFor("png")
            : outputFormat;

        // Rounded corners and shadows composite over the canvas, and a composite
        // lands on the first frame only, so animation is handled a frame at a
        // time (#1083, #3067).
        const core = async (source: Buffer, format = useFormat): Promise<Buffer> => {
          let buf = source;

          // Both steps below name PNG so the colour they paint is not re-encoded in
          // the input's own container: a green border came back as 76,105,113 out
          // of a GIF, whose palette has no green in it (#1190).

          // 1. Add padding
          if (settings.padding > 0) {
            const c = parseHex(settings.paddingColor);
            buf = await sharp(buf)
              .extend({
                top: settings.padding,
                bottom: settings.padding,
                left: settings.padding,
                right: settings.padding,
                background: { r: c.r, g: c.g, b: c.b, alpha: 1 },
              })
              .png()
              .toBuffer();
          }

          // 2. Add border
          if (settings.borderWidth > 0) {
            const c = parseHex(settings.borderColor);
            buf = await sharp(buf)
              .extend({
                top: settings.borderWidth,
                bottom: settings.borderWidth,
                left: settings.borderWidth,
                right: settings.borderWidth,
                background: { r: c.r, g: c.g, b: c.b, alpha: 1 },
              })
              .png()
              .toBuffer();
          }

          // 3. Apply corner radius
          if (settings.cornerRadius > 0) {
            buf = await sharp(buf).ensureAlpha().png().toBuffer();
            const meta = await sharp(buf).metadata();
            const w = meta.width ?? 100;
            const h = meta.height ?? 100;
            const r = Math.min(settings.cornerRadius, w / 2, h / 2);

            const mask = Buffer.from(
              `<svg width="${w}" height="${h}"><rect x="0" y="0" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="white"/></svg>`,
            );
            buf = await sharp(buf)
              .composite([{ input: await sharp(mask).resize(w, h).toBuffer(), blend: "dest-in" }])
              .png()
              .toBuffer();
          }

          // 4. Apply shadow
          if (settings.shadow) {
            buf = await sharp(buf).ensureAlpha().png().toBuffer();
            const meta = await sharp(buf).metadata();
            const bW = meta.width ?? 100;
            const bH = meta.height ?? 100;

            const sc = parseHex(settings.shadowColor);
            const alpha = settings.shadowOpacity / 100;
            const blur = settings.shadowBlur;
            const spread = Math.ceil(blur * 2);
            const ox = settings.shadowOffsetX;
            const oy = settings.shadowOffsetY;

            // Create shadow silhouette matching image shape (respects rounded corners)
            const shadowSilhouette = await sharp({
              create: {
                width: bW,
                height: bH,
                channels: 4,
                background: { r: sc.r, g: sc.g, b: sc.b, alpha },
              },
            })
              .composite([{ input: buf, blend: "dest-in" }])
              .extend({
                top: spread,
                bottom: spread,
                left: spread,
                right: spread,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .blur(Math.max(blur, 0.3))
              .png()
              .toBuffer();

            // Calculate canvas padding for shadow spread + offset
            const padL = Math.max(0, spread - ox);
            const padR = Math.max(0, spread + ox);
            const padT = Math.max(0, spread - oy);
            const padB = Math.max(0, spread + oy);

            const canvasW = bW + padL + padR;
            const canvasH = bH + padT + padB;

            const imgX = padL;
            const imgY = padT;
            const shadX = Math.max(0, imgX + ox - spread);
            const shadY = Math.max(0, imgY + oy - spread);

            buf = await sharp({
              create: {
                width: canvasW,
                height: canvasH,
                channels: 4,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              },
            })
              .composite([
                { input: shadowSilhouette, left: shadX, top: shadY },
                { input: buf, left: imgX, top: imgY },
              ])
              .png()
              .toBuffer();
          }

          return await sharp(buf).toFormat(format.format, format.encoderOptions).toBuffer();
        };

        let buffer: Buffer;
        try {
          buffer = (await runPerFrame(inputBuffer, useFormat, core)) ?? (await core(inputBuffer));
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }

        const ext = extname(filename);
        const baseName = ext ? filename.slice(0, -ext.length) : filename;
        const outputFilename =
          useFormat.format !== outputFormat.format
            ? `${baseName}.${useFormat.extension}`
            : filename;

        return { buffer, filename: outputFilename, contentType: useFormat.contentType };
      },
    ),
  });
}
