import { TOOL_SETTING_LIMITS } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { z } from "zod";
import { asInputErrorIfUndecodable, withImageEncodeContextV2 } from "../../lib/image-error.js";
import { assertOutputRasterFits } from "../../lib/output-budget.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  // Bounded by the shared image ceiling; the route still checks the output
  // area because an LQIP keeps the source aspect ratio (#4406).
  width: z.number().int().min(4).max(TOOL_SETTING_LIMITS["lqip-placeholder"].width).default(16),
  blur: z.union([z.literal(0), z.number().min(0.3).max(20)]).default(2),
  strategy: z.enum(["blur", "pixelate", "solid"]).default("blur"),
  format: z.enum(["webp", "png", "jpeg"]).default("webp"),
  quality: z.number().int().min(1).max(100).default(50),
});

const MIME: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpeg: "image/jpeg",
};

const EXT: Record<string, string> = {
  webp: ".webp",
  png: ".png",
  jpeg: ".jpg",
};

function encode(pipeline: Sharp, fmt: string, q: number): Sharp {
  if (fmt === "jpeg") return pipeline.jpeg({ quality: q });
  if (fmt === "png") return pipeline.png();
  return pipeline.webp({ quality: q });
}

type LqipSettings = z.infer<typeof settingsSchema>;

/**
 * The placeholder keeps the source aspect ratio (the solid strategy is square),
 * so the area is only knowable from the input. Refuse it before the worker
 * allocates (#4406).
 */
async function assertLqipOutputFits(buffer: Buffer, settings: LqipSettings): Promise<void> {
  let width: number;
  let height: number;
  if (settings.strategy === "solid") {
    width = settings.width;
    height = settings.width;
  } else {
    try {
      const meta = await sharp(buffer).metadata();
      const sourceWidth = meta.width;
      const sourceHeight = meta.pageHeight ?? meta.height;
      if (!sourceWidth || !sourceHeight) return;
      width = settings.width;
      height = Math.max(1, Math.round((sourceHeight / sourceWidth) * settings.width));
    } catch {
      // Unreadable headers are the job's to classify as an undecodable input.
      return;
    }
  }
  assertOutputRasterFits(`A width of ${settings.width}px`, width, height);
}

export function registerLqipPlaceholder(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "lqip-placeholder",
    settingsSchema,
    preValidate: ({ inputs, settings }) => assertLqipOutputFits(inputs[0].buffer, settings),
    process: async () => {
      throw new Error("lqip-placeholder is v2-only");
    },
    processV2: withImageEncodeContextV2<z.infer<typeof settingsSchema>>(
      "LQIP generation failed",
      (s) => s?.strategy ?? "blur",
      async (ctx) => {
        const settings = settingsSchema.parse(ctx.settings);
        const inputBuffer = ctx.inputs[0].buffer;
        const filename = ctx.inputs[0].filename;
        await assertLqipOutputFits(inputBuffer, settings);

        let buffer: Buffer;
        try {
          let pipeline: Sharp;

          if (settings.strategy === "solid") {
            const pixel = await sharp(inputBuffer).resize(1, 1).raw().toBuffer();
            pipeline = sharp({
              create: {
                width: settings.width,
                height: settings.width,
                channels: 3,
                background: { r: pixel[0], g: pixel[1], b: pixel[2] },
              },
            });
          } else if (settings.strategy === "pixelate") {
            pipeline = sharp(inputBuffer).resize(settings.width, null, {
              kernel: sharp.kernel.nearest,
            });
          } else {
            pipeline = sharp(inputBuffer).resize(settings.width);
            if (settings.blur > 0) {
              pipeline = pipeline.blur(settings.blur);
            }
          }

          buffer = await encode(pipeline, settings.format, settings.quality).toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        const meta = await sharp(buffer).metadata();
        const mime = MIME[settings.format];
        const dataUri = `data:${mime};base64,${buffer.toString("base64")}`;

        const base = filename.replace(/\.[^.]+$/, "");
        return {
          buffer,
          filename: `${base}_lqip${EXT[settings.format]}`,
          contentType: mime,
          resultPayload: {
            dataUri,
            width: meta.width ?? settings.width,
            height: meta.height ?? 0,
            bytes: buffer.length,
            strategy: settings.strategy,
            html: `<img src="${dataUri}" />`,
            css: `background-image:url('${dataUri}');background-size:cover;background-position:center;`,
          },
        };
      },
    ),
  });
}
