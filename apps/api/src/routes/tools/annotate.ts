import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { annotateImage } from "../../lib/annotate-render.js";
import { hexColor } from "../../lib/hex-color.js";
import { withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const coordSchema = z.number().finite().min(0).max(50_000);
const dimSchema = z.number().finite().min(1).max(50_000);

export const annotationItemSchema = z.object({
  type: z.enum(["arrow", "rect", "ellipse", "line", "text", "blur"]),
  x: coordSchema.default(0),
  y: coordSchema.default(0),
  width: dimSchema.default(100),
  height: dimSchema.default(100),
  x2: coordSchema.optional(),
  y2: coordSchema.optional(),
  points: z.array(coordSchema).max(2000).optional(),
  text: z.string().max(1000).optional(),
  color: hexColor.default("#EF4444"),
  fill: hexColor.optional(),
  strokeWidth: z.number().finite().min(1).max(100).default(4),
  fontSize: z.number().finite().min(8).max(300).default(28),
  opacity: z.number().finite().min(0.05).max(1).default(1),
  blurSigma: z.number().finite().min(1).max(100).default(12),
});

export const annotateSettingsSchema = z.object({
  annotations: z.array(annotationItemSchema).max(200).default([]),
  format: z.enum(["auto", "png", "jpeg", "jpg", "webp", "avif", "tiff"]).default("auto"),
  quality: z.number().int().min(1).max(100).default(95),
});

type AnnotateSettings = z.infer<typeof annotateSettingsSchema>;

const runAnnotateGuarded = withImageEncodeContext<AnnotateSettings>(
  "Annotate failed",
  (s) => s?.format ?? "auto",
  (inputBuffer, settings, filename) => annotateImage(inputBuffer, undefined, settings, filename),
);

export function registerAnnotate(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "annotate",
    minInputs: 1,
    maxInputs: 2,
    settingsSchema: annotateSettingsSchema,
    outputFormat: async (inputBuffer, settings, filename) => {
      if (settings.format !== "auto") {
        return settings.format === "jpg" ? "jpeg" : settings.format;
      }
      return inputOutputFormat(inputBuffer, settings, filename);
    },
    process: (inputBuffer, settings, filename) =>
      runAnnotateGuarded(inputBuffer, settings, filename),
    processV2: async (ctx) => {
      const primary = ctx.inputs[0];
      const overlay = ctx.inputs[1];
      const settings = annotateSettingsSchema.parse(ctx.settings);
      const runWithOverlay = withImageEncodeContext<AnnotateSettings>(
        "Annotate failed",
        (s) => s?.format ?? "auto",
        (inputBuffer, parsedSettings, filename) =>
          annotateImage(inputBuffer, overlay?.buffer, parsedSettings, filename),
      );
      return await runWithOverlay(primary.buffer, settings, primary.filename);
    },
  });
}
