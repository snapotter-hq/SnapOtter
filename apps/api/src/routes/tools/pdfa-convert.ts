import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gsPdfaConvert } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({});

export function registerPdfaConvert(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "pdfa-convert",
    settingsSchema,
    process: async () => {
      throw new Error("pdfa-convert is v2-only");
    },
    processV2: async (ctx) => {
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_pdfa.pdf`);
      ctx.report(10, "Converting to PDF/A");
      await gsPdfaConvert(inPath, outPath, {
        timeoutMs: env.GS_TIMEOUT_S * 1000,
        signal: ctx.signal,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_pdfa.pdf`,
        contentType: "application/pdf",
      };
    },
  });
}
