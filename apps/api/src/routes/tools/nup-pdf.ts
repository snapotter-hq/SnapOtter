import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_NUP_MARGIN_POINTS, type NupValue, pdfcpuNup } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  perSheet: z
    .union([
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(8),
      z.literal(9),
      z.literal(12),
      z.literal(16),
    ])
    .default(2),
  // Stays on to match pdfcpu's default so saved pipelines render unchanged.
  border: z.boolean().default(true),
  // Points around each imposed page. 0 keeps pdfcpu's default so saved
  // pipelines render unchanged.
  margin: z.number().min(0).max(MAX_NUP_MARGIN_POINTS).default(0),
});

export function registerNupPdf(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "nup-pdf",
    settingsSchema,
    process: async () => {
      throw new Error("nup-pdf is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_nup.pdf`);
      ctx.report(10, "Arranging pages");
      await pdfcpuNup(inPath, settings.perSheet as NupValue, outPath, {
        signal: ctx.signal,
        border: settings.border,
        margin: settings.margin,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_nup.pdf`,
        contentType: "application/pdf",
      };
    },
  });
}
