import { basename, extname } from "node:path";
import { MOCKUP_TEMPLATE_IDS } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { gradientStopSchema, SHADOW_PRESETS } from "../../lib/beautify/constants.js";
import { hexColor } from "../../lib/hex-color.js";
import { asInputErrorIfUndecodable, withImageEncodeContextV2 } from "../../lib/image-error.js";
import type { Quad } from "../../lib/mockup/homography.js";
import {
  MockupQuadError,
  MockupTemplateDecodeError,
  renderMockup,
} from "../../lib/mockup/render.js";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

const cornerSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

const settingsSchema = z.object({
  template: z.enum([...MOCKUP_TEMPLATE_IDS, "custom"]).default("iphone"),
  // Fractions of the template image, clockwise from the top-left. Only read in custom mode.
  customCorners: z
    .array(cornerSchema)
    .length(4)
    .default([
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]),
  fit: z.enum(["cover", "contain", "stretch"]).default("cover"),
  backgroundType: z
    .enum(["transparent", "solid", "linear-gradient", "radial-gradient"])
    .default("transparent"),
  backgroundColor: hexColor.default("#f3f4f6"),
  gradientStops: z
    .array(gradientStopSchema)
    .min(2)
    .default([
      { color: "#667eea", position: 0 },
      { color: "#764ba2", position: 100 },
    ]),
  gradientAngle: z.number().min(0).max(360).default(135),
  padding: z.number().int().min(0).max(256).default(0),
  shadowPreset: z.enum(["none", "subtle", "medium", "dramatic"]).default("none"),
  outputFormat: z.enum(["png", "jpeg", "webp"]).default("png"),
});

type MockupSettings = z.infer<typeof settingsSchema>;

const CONTENT_TYPES = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" } as const;
const FILE_EXTENSIONS = { png: "png", jpeg: "jpg", webp: "webp" } as const;

/** Built-in templates take the design alone; custom mode takes the design, then the template. */
function assertInputCount(count: number, settings: MockupSettings): void {
  if (settings.template === "custom") {
    if (count !== 2) {
      throw new InputValidationError(
        "Custom mode needs two images: the design first, then your template image",
      );
    }
    return;
  }
  if (count !== 1) {
    throw new InputValidationError(
      "Built-in templates take a single design image; remove the extra file or switch to custom mode",
    );
  }
}

export function registerMockupGenerator(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "mockup-generator",
    maxInputs: 2,
    minInputs: 1,
    settingsSchema,
    preValidate: ({ inputs, settings }) => assertInputCount(inputs.length, settings),
    process: async () => {
      throw new Error("mockup-generator is v2-only");
    },
    processV2: withImageEncodeContextV2<MockupSettings>(
      "Mockup generation failed",
      (s) => s?.outputFormat ?? "png",
      async (ctx) => {
        const settings = settingsSchema.parse(ctx.settings);
        assertInputCount(ctx.inputs.length, settings);
        const [designInput, templateInput] = ctx.inputs;

        let render: Awaited<ReturnType<typeof renderMockup>>;
        try {
          render = await renderMockup({
            design: designInput.buffer,
            source:
              settings.template === "custom"
                ? {
                    kind: "custom",
                    image: templateInput.buffer,
                    corners: settings.customCorners as unknown as Quad,
                  }
                : { kind: "builtin", id: settings.template },
            fit: settings.fit,
            background: {
              type: settings.backgroundType,
              color: settings.backgroundColor,
              stops: settings.gradientStops,
              angle: settings.gradientAngle,
            },
            padding: settings.padding,
            shadow:
              settings.shadowPreset === "none"
                ? { ...SHADOW_PRESETS.none }
                : { ...SHADOW_PRESETS[settings.shadowPreset] },
          });
        } catch (err) {
          if (err instanceof MockupQuadError) throw new InputValidationError(err.message);
          if (err instanceof MockupTemplateDecodeError) {
            throw await asInputErrorIfUndecodable(templateInput.buffer, err.cause);
          }
          throw await asInputErrorIfUndecodable(designInput.buffer, err);
        }

        const pipeline = sharp(render.png);
        let buffer: Buffer;
        if (settings.outputFormat === "jpeg") {
          buffer = await pipeline
            .flatten({ background: "#ffffff" })
            .jpeg({ quality: 90 })
            .toBuffer();
        } else if (settings.outputFormat === "webp") {
          buffer = await pipeline.webp({ quality: 90 }).toBuffer();
        } else {
          buffer = render.png;
        }

        const stem = basename(designInput.filename, extname(designInput.filename)) || "design";
        return {
          buffer,
          filename: `${stem}-mockup.${FILE_EXTENSIONS[settings.outputFormat]}`,
          contentType: CONTENT_TYPES[settings.outputFormat],
          resultPayload: {
            template: settings.template,
            width: render.width,
            height: render.height,
            designCorners: render.designCorners,
          },
        };
      },
    ),
  });
}
