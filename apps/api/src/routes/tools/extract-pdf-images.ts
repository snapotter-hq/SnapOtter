import { createWriteStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type PdfExtractImagesResult,
  pdfExtractImagesPy,
  qpdfPageCount,
} from "@snapotter/doc-engine";
import {
  MAX_PAGE_SPEC_LENGTH,
  MAX_RESIZE_OUTPUT_DIMENSION,
  NO_EMBEDDED_IMAGES_CODE,
  ToolInputError,
} from "@snapotter/shared";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parsePageSpec } from "../../lib/page-spec.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  pages: z
    .string()
    .max(MAX_PAGE_SPEC_LENGTH)
    .regex(/^(all|[0-9rz][0-9rz,-]*)$/i, "Invalid page range")
    .default("all"),
  // The filter compares against an image side, so it shares the server's
  // per-side pixel ceiling rather than inventing a second bound.
  minSize: z.number().int().min(0).max(MAX_RESIZE_OUTPUT_DIMENSION).default(0),
  format: z.enum(["original", "png", "jpg"]).default("original"),
});

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  tiff: "image/tiff",
  tif: "image/tiff",
  webp: "image/webp",
};

function noImagesError(result: PdfExtractImagesResult): ToolInputError {
  if (result.skippedSmall > 0) {
    return new ToolInputError(
      "This PDF has no embedded images at or above the minimum size. Lower the minimum size or select another page range and try again.",
      { code: NO_EMBEDDED_IMAGES_CODE },
    );
  }
  return new ToolInputError(
    "This PDF has no embedded images to extract. Use PDF to Image to render the pages instead.",
    { code: NO_EMBEDDED_IMAGES_CODE },
  );
}

/** Resolve the page selection, counting pages first so a bad range is a 400. */
async function selectedPages(spec: string, inPath: string, signal: AbortSignal) {
  const trimmed = spec.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "all") return null;
  const total = await qpdfPageCount(inPath, { signal });
  return [...parsePageSpec(trimmed, total)].sort((a, b) => a - b);
}

async function zipExtracted(outDir: string, result: PdfExtractImagesResult, zipPath: string) {
  const archive = archiver("zip", { zlib: { level: 5 } });
  const output = createWriteStream(zipPath);
  archive.pipe(output);
  for (const image of result.images) {
    archive.append(await readFile(join(outDir, image.name)), { name: image.name });
  }
  await new Promise<void>((resolve, reject) => {
    output.on("close", () => resolve());
    archive.on("error", (err: Error) => reject(err));
    void archive.finalize();
  });
}

export function registerExtractPdfImages(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "extract-pdf-images",
    settingsSchema,
    process: async () => {
      throw new Error("extract-pdf-images is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "") || "document";
      const inPath = join(ctx.scratchDir, `in-${input.filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
      await writeFile(inPath, input.buffer);

      ctx.report(5, "Reading PDF");
      const pages = await selectedPages(settings.pages, inPath, ctx.signal);

      const outDir = join(ctx.scratchDir, "extracted");
      await mkdir(outDir, { recursive: true });

      ctx.report(15, "Extracting images");
      const result = await pdfExtractImagesPy(
        inPath,
        outDir,
        { pages, minSize: settings.minSize, format: settings.format },
        { signal: ctx.signal },
      );
      if (result.images.length === 0) throw noImagesError(result);
      ctx.report(85, "Packaging");
      // A single embedded image comes back as that image; several are packaged
      // into one ZIP, the same contract extract-zip uses for its folder.
      const resultPayload = {
        count: result.images.length,
        pages: result.pages,
        format: settings.format,
        images: result.images,
        skippedSmall: result.skippedSmall,
        skippedLarge: result.skippedLarge,
        duplicates: result.duplicates,
      };

      if (result.images.length === 1) {
        const image = result.images[0];
        ctx.report(95, "Done");
        return {
          buffer: await readFile(join(outDir, image.name)),
          filename: `${base}_${image.name}`,
          contentType: CONTENT_TYPES[image.ext] ?? "application/octet-stream",
          resultPayload,
        };
      }

      const zipPath = join(ctx.scratchDir, `${base}_images.zip`);
      await zipExtracted(outDir, result, zipPath);
      ctx.report(95, "Done");
      return {
        scratchPath: zipPath,
        filename: `${base}_images.zip`,
        contentType: "application/zip",
        resultPayload,
      };
    },
  });
}
