import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { htmlToPdfPy, runPandoc } from "@snapotter/doc-engine";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  html: "text/html",
  md: "text/markdown",
};

const settingsSchema = z.object({
  format: z.enum(["pdf", "docx", "html", "md"]),
});

export function registerEpubConvert(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "epub-convert",
    settingsSchema,
    process: async () => {
      throw new Error("epub-convert is v2-only");
    },
    processV2: async (ctx) => {
      const settings = ctx.settings as z.infer<typeof settingsSchema>;
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      const { format } = settings;
      ctx.report(10, "Converting");

      if (format === "pdf") {
        // Two-step chain: epub -> self-contained HTML -> PDF via WeasyPrint.
        // runPandoc always runs with --sandbox (PandocPure: no network or
        // filesystem IO beyond the input file), so selfContained inlines the
        // EPUB's own MediaBag assets (cover, images, CSS) as data: URIs while
        // refusing any remote refs. WeasyPrint's url_fetcher then serves only
        // data: URIs and omits any remaining non-data: URL (#1157).
        const intermediateHtml = join(ctx.scratchDir, "book.html");
        await runPandoc(inPath, intermediateHtml, {
          selfContained: true,
          signal: ctx.signal,
        });
        const outPath = join(ctx.scratchDir, `${base}.pdf`);
        const { warnings } = await htmlToPdfPy(intermediateHtml, outPath, "html", {
          signal: ctx.signal,
        });
        ctx.report(90, "Done");
        return {
          scratchPath: outPath,
          filename: `${base}.pdf`,
          contentType: CONTENT_TYPES.pdf,
          ...(warnings.length > 0 ? { warnings } : {}),
        };
      }

      // Direct pandoc conversion for docx, html, md.
      // Pandoc's EPUB reader wraps each chapter in a span whose id is the
      // chapter href, and the default markdown writer renders it as
      // `[]{#chapter.xhtml}` (or a raw <span id=...>) at the top of the
      // output. GFM with raw HTML disabled drops those span and header ids
      // while keeping headings, lists and tables (#4381).
      const outPath = join(ctx.scratchDir, `${base}.${format}`);
      await runPandoc(inPath, outPath, {
        ...(format === "html" ? { selfContained: true } : {}),
        ...(format === "md" ? { extraArgs: ["-t", "gfm-raw_html"] } : {}),
        signal: ctx.signal,
      });
      ctx.report(90, "Done");

      return {
        scratchPath: outPath,
        filename: `${base}.${format}`,
        contentType: CONTENT_TYPES[format],
      };
    },
  });
}
