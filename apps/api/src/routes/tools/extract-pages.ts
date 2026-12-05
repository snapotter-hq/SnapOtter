import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { qpdfPageCount, qpdfPagesSpec } from "@snapotter/doc-engine";
import { MAX_PAGE_SPEC_LENGTH } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { assertPageSpecInRange } from "../../lib/page-spec.js";
import { createToolRoute } from "../tool-factory.js";

const rangeField = z
  .string()
  .max(MAX_PAGE_SPEC_LENGTH)
  .regex(/^[0-9rz][0-9rz,-]*$/i, "Invalid page range");

const settingsSchema = z.object({
  range: rangeField,
});

export function registerExtractPages(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "extract-pages",
    settingsSchema,
    process: async () => {
      throw new Error("extract-pages is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      assertPageSpecInRange(settings.range, await qpdfPageCount(inPath, { signal: ctx.signal }));
      const outPath = join(ctx.scratchDir, `${base}_extracted.pdf`);
      ctx.report(10, "Extracting pages");
      await qpdfPagesSpec(inPath, settings.range, outPath, { signal: ctx.signal });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_extracted.pdf`,
        contentType: "application/pdf",
      };
    },
  });
}
