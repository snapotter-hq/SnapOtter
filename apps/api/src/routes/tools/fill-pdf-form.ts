import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pdfFillFormPy } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";

const MAX_FIELDS = 200;

/**
 * One value per form field: a string for text and choice widgets, a boolean
 * for checkboxes, and a list for a multi-select list box. Bounded so a crafted
 * request cannot push an unbounded map into the worker.
 */
const fieldValueSchema = z.union([
  z.string().max(20_000),
  z.boolean(),
  z.array(z.string().max(2_000)).max(100),
]);

const settingsSchema = z.object({
  fields: z
    .record(z.string().min(1).max(500), fieldValueSchema)
    .refine((fields) => Object.keys(fields).length <= MAX_FIELDS, {
      message: `At most ${MAX_FIELDS} form fields per request`,
    })
    .default({}),
  flatten: z.boolean().default(true),
});

/**
 * Fill PDF Form route.
 * Takes one PDF and a map of AcroForm field names to values, types each value
 * into its widget, and (by default) bakes the widgets into the page content so
 * the result is no longer editable. PyMuPDF does both halves in one pass.
 */
export function registerFillPdfForm(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "fill-pdf-form",
    settingsSchema,
    process: async () => {
      throw new Error("fill-pdf-form is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_filled.pdf`);
      ctx.report(10, settings.flatten ? "Filling and flattening" : "Filling");
      const result = await pdfFillFormPy(inPath, outPath, settings.fields, settings.flatten, {
        signal: ctx.signal,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_filled.pdf`,
        contentType: "application/pdf",
        resultPayload: { ...result },
      };
    },
  });
}
