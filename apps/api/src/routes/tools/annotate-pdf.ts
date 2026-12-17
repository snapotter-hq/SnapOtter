import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type PdfAnnotateItem, pdfAnnotatePy } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";
import { pagePlacementSchema } from "./pdf-placement.js";

const MAX_ITEMS = 200;
const MAX_TEXT_LENGTH = 2000;
// The Base-14 fonts PyMuPDF draws with cover Latin-1 only. Reject anything else
// up front so the failure is a clear 400, not a mid-render error.
const LATIN_TEXT = /^[\n\u0020-\u007E\u00A0-\u00FF]*$/;
const COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const textItem = pagePlacementSchema.extend({
  kind: z.literal("text"),
  // PyMuPDF's insert_textbox refuses an empty rect, so a text box needs area.
  w: z.number().gt(0).max(4),
  h: z.number().gt(0).max(4),
  text: z
    .string()
    .min(1)
    .max(MAX_TEXT_LENGTH)
    .regex(LATIN_TEXT, "Text supports Latin letters, digits and common punctuation only"),
  fontSize: z.number().min(4).max(144).default(12),
  font: z.enum(["helv", "tiro", "cour"]).default("helv"),
  bold: z.boolean().default(false),
  color: COLOR.default("#000000"),
});
const rectItem = pagePlacementSchema.extend({
  kind: z.literal("rect"),
  color: COLOR.default("#000000"),
  fill: COLOR.nullable().default(null),
  strokeWidth: z.number().min(0).max(24).default(2),
});
const lineItem = pagePlacementSchema.extend({
  kind: z.literal("line"),
  color: COLOR.default("#000000"),
  strokeWidth: z.number().min(0.25).max(24).default(2),
  flip: z.boolean().default(false),
});

const settingsSchema = z.object({
  items: z
    .array(z.discriminatedUnion("kind", [textItem, rectItem, lineItem]))
    .min(1)
    .max(MAX_ITEMS),
});

export function registerAnnotatePdf(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "annotate-pdf",
    settingsSchema,
    process: async () => {
      throw new Error("annotate-pdf is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_annotated.pdf`);
      ctx.report(10, "Annotating");
      const { placed } = await pdfAnnotatePy(inPath, outPath, settings.items as PdfAnnotateItem[], {
        signal: ctx.signal,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_annotated.pdf`,
        contentType: "application/pdf",
        resultPayload: { placed },
      };
    },
  });
}
