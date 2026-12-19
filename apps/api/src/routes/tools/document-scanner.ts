import { type Point, scanDocument } from "@snapotter/image-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const cornerSchema = z.object({
  // Percentages of the frame, so the same settings work across image sizes.
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
});

const settingsSchema = z.object({
  corners: z.tuple([cornerSchema, cornerSchema, cornerSchema, cornerSchema]).optional(),
  mode: z.enum(["color", "grayscale", "black-white"]).default("color"),
  maxDimension: z.number().int().min(400).max(6000).default(2400),
});

export function registerDocumentScanner(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "document-scanner",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Document scan failed",
      (s) => s?.mode ?? "scan",
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        let scan: Awaited<ReturnType<typeof scanDocument>>;
        try {
          scan = await scanDocument(inputBuffer, {
            mode: settings.mode,
            maxDimension: settings.maxDimension,
            maxPixels: env.MAX_RESIZE_OUTPUT_PIXELS,
            corners: settings.corners
              ? (settings.corners.map((point) => ({
                  x: point.x / 100,
                  y: point.y / 100,
                })) as [Point, Point, Point, Point])
              : undefined,
          });
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }

        let buffer: Buffer;
        try {
          buffer = await scan.image
            .toFormat(outputFormat.format, outputFormat.encoderOptions)
            .toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }

        return {
          buffer,
          filename,
          contentType: outputFormat.contentType,
          resultPayload: {
            width: scan.width,
            height: scan.height,
            detected: scan.detected,
            corners: scan.corners,
          },
        };
      },
    ),
  });
}
