import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pdfRedactPy } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";
import { pagePlacementSchema } from "./pdf-placement.js";

const MAX_AREAS = 200;

const settingsSchema = z
  .object({
    terms: z.array(z.string().min(1).max(200)).max(50).default([]),
    // Rects blacked (or whitened) out by hand, on top of any term hits.
    areas: z.array(pagePlacementSchema).max(MAX_AREAS).default([]),
    fill: z.enum(["black", "white"]).default("black"),
    caseSensitive: z.boolean().default(false),
  })
  .refine((s) => s.terms.length > 0 || s.areas.length > 0, {
    message: "Provide at least one term or one area to redact",
    path: ["terms"],
  });

export function registerRedactPdf(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "redact-pdf",
    settingsSchema,
    process: async () => {
      throw new Error("redact-pdf is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_redacted.pdf`);
      ctx.report(10, "Redacting");
      const { found } = await pdfRedactPy(inPath, outPath, settings.terms, settings.caseSensitive, {
        signal: ctx.signal,
        areas: settings.areas,
        fill: settings.fill,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_redacted.pdf`,
        contentType: "application/pdf",
        resultPayload: { found, areas: settings.areas.length },
      };
    },
  });
}
