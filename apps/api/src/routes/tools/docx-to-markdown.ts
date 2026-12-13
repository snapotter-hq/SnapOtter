import { createWriteStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { docxToMarkdown } from "@snapotter/doc-engine";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({});

export function registerDocxToMarkdown(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "docx-to-markdown",
    settingsSchema,
    process: async () => {
      throw new Error("docx-to-markdown is v2-only");
    },
    processV2: async (ctx) => {
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      ctx.report(10, "Converting to Markdown");
      const result = await docxToMarkdown(inPath, ctx.scratchDir, { signal: ctx.signal });

      // Pandoc drops images into a media folder and links them relatively. A
      // lone .md would lose them, so documents with images travel as an archive.
      if (result.mediaFiles.length === 0) {
        ctx.report(90, "Done");
        return {
          scratchPath: result.markdownPath,
          filename: `${base}.md`,
          contentType: "text/markdown",
        };
      }

      ctx.report(75, "Packing images");
      const zipPath = join(ctx.scratchDir, `${base}.zip`);
      await new Promise<void>((resolve, reject) => {
        const output = createWriteStream(zipPath);
        const archive = archiver("zip", { zlib: { level: 6 } });
        output.on("close", () => resolve());
        archive.on("error", (err: Error) => reject(err));
        archive.pipe(output);
        archive.file(result.markdownPath, { name: `${base}.md` });
        for (const mediaFile of result.mediaFiles) {
          archive.file(join(result.mediaDir, mediaFile), { name: mediaFile });
        }
        void archive.finalize();
      });
      ctx.report(90, "Done");

      return {
        scratchPath: zipPath,
        filename: `${base}.zip`,
        contentType: "application/zip",
      };
    },
  });
}
