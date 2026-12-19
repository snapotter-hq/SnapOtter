import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gsGrayscalePdf } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({});

export function registerGrayscalePdf(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "grayscale-pdf",
    settingsSchema,
    process: async () => {
      throw new Error("grayscale-pdf is v2-only");
    },
    processV2: async (ctx) => {
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const outPath = join(ctx.scratchDir, `${base}_grayscale.pdf`);
      ctx.report(10, "Converting to grayscale");
      await gsGrayscalePdf(inPath, outPath, {
        timeoutMs: env.GS_TIMEOUT_S * 1000,
        signal: ctx.signal,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}_grayscale.pdf`,
        contentType: "application/pdf",
      };
    },
  });
}
