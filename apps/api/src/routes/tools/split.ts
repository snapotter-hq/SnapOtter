import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import type { Sharp, SharpFormat } from "@snapotter/image-engine";
import { hasServerErrorStatus, isToolInputError, toolInputErrorCode } from "@snapotter/shared";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { openAnimated, readTiffPagesFor } from "../../lib/animated-image.js";
import { autoOrient } from "../../lib/auto-orient.js";
import { getSecurityHeaders } from "../../lib/csp.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { sanitizeFilename } from "../../lib/filename.js";
import {
  asDecoderOutOfMemory,
  DecoderOutOfMemoryError,
  decodeToSharpCompat,
  isDecoderUnavailable,
  needsCliDecode,
  noteDecoderFallback,
} from "../../lib/format-decoders.js";
import { encodeJxl } from "../../lib/format-encoders.js";
import { decodeHeic } from "../../lib/heic-converter.js";
import {
  asInputErrorIfUndecodable,
  imageSizeLimitError,
  withImageEncodeContext,
} from "../../lib/image-error.js";
import { renderSanitizedSvgOrReply } from "../../lib/image-input-prep.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { normalizeOperationalWriteError } from "../../lib/object-storage.js";
import {
  decompressSvgz,
  isSvgClientError,
  sanitizeSvg,
  svgClientErrorFields,
} from "../../lib/svg-sanitize.js";
import { emitInlineRequestAuditIfNeeded } from "../../lib/tool-audit.js";
import { InputValidationError } from "../../modality/contract.js";
import { registerToolProcessFn } from "../tool-factory.js";

// MAX_SPLIT_GRID bounds each axis; 0 removes the axis cap and leaves the
// tile-product limit below as the only bound on one request.
const gridAxis = () => {
  const axis = z.number().int().min(1);
  return env.MAX_SPLIT_GRID > 0 ? axis.max(env.MAX_SPLIT_GRID) : axis;
};

const settingsSchema = z.object({
  columns: gridAxis().default(3),
  rows: gridAxis().default(3),
  tileWidth: z.number().int().min(10).optional(),
  tileHeight: z.number().int().min(10).optional(),
  outputFormat: z.enum(["original", "png", "jpg", "webp", "avif", "jxl"]).default("original"),
  quality: z.number().int().min(1).max(100).default(90),
});

// MAX_SPLIT_GRID bounds each axis, but the defaults (100x100) are 10,000
// tiles: ~20s of Sharp extracts and a 10,000-file ZIP from one request. Bound
// the product so a single split cannot spin the worker; real grids,
// filmstrips, and sprite sheets stay well under this.
const MAX_OUTPUT_TILES = 400;
const GRID_AXIS_CAP = env.MAX_SPLIT_GRID > 0 ? env.MAX_SPLIT_GRID : Number.POSITIVE_INFINITY;

function resolveOutputFormat(
  outputFormat: string,
  originalExt: string,
): { sharpFormat: SharpFormat | null; ext: string } {
  if (outputFormat === "original") {
    return { sharpFormat: null, ext: originalExt };
  }
  const map: Record<string, { sharpFormat: SharpFormat; ext: string }> = {
    png: { sharpFormat: "png", ext: ".png" },
    jpg: { sharpFormat: "jpeg", ext: ".jpg" },
    webp: { sharpFormat: "webp", ext: ".webp" },
    avif: { sharpFormat: "avif", ext: ".avif" },
    jxl: { sharpFormat: "png", ext: ".jxl" },
  };
  return map[outputFormat] ?? { sharpFormat: null, ext: originalExt };
}

/** The format the tiles go out in, for autoOrient (#5133). */
async function tileOutputFormat(
  input: Buffer,
  settings: z.infer<typeof settingsSchema>,
): Promise<string> {
  return (
    resolveOutputFormat(settings.outputFormat, "").sharpFormat ??
    (await sharp(input).metadata()).format ??
    ""
  );
}

function applyTileFormat(
  pipeline: Sharp,
  sharpFormat: SharpFormat | null,
  sourceFormat: string | undefined,
  quality: number,
): Sharp {
  const targetFormat =
    sharpFormat ?? (sourceFormat === "tiff" || sourceFormat === "gif" ? sourceFormat : null);
  if (!targetFormat) {
    return pipeline;
  }
  const formatOpts: Record<string, unknown> = {};
  if (
    targetFormat === "jpeg" ||
    targetFormat === "webp" ||
    targetFormat === "avif" ||
    targetFormat === "tiff"
  ) {
    formatOpts.quality = quality;
  }
  if (targetFormat === "avif") {
    formatOpts.effort = 4;
  }
  if (targetFormat === "tiff") {
    formatOpts.compression = "lzw";
  } else if (targetFormat === "gif") {
    formatOpts.reuse = false;
  }
  return pipeline.toFormat(targetFormat, formatOpts);
}

/**
 * Open the tile source. `extract` is page-aware, so a multi-page TIFF whose
 * tiles stay TIFF keeps every page in each tile instead of only page 1
 * (#4419). Tiles in any other format take page 1, as converting the TIFF does.
 */
async function openTileSource(
  buffer: Buffer,
  sharpFormat: SharpFormat | null,
  sourceFormat: string | undefined,
): Promise<() => Sharp> {
  const tileFormat = sharpFormat ?? sourceFormat ?? "";
  const pages = await readTiffPagesFor(buffer, tileFormat);
  return () => openAnimated(buffer, pages);
}

export function registerSplit(app: FastifyInstance) {
  app.post("/api/v1/tools/image/split", async (request, reply) => {
    let fileBuffer: Buffer | null = null;
    let filename = "image";
    let settingsRaw: string | null = null;

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "file") {
          const chunks: Buffer[] = [];
          for await (const chunk of part.file) {
            chunks.push(chunk);
          }
          fileBuffer = Buffer.concat(chunks);
          filename = sanitizeFilename(part.filename ?? "image");
        } else if (part.fieldname === "settings") {
          settingsRaw = part.value as string;
        }
      }
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: "No image file provided" });
    }

    let settings: z.infer<typeof settingsSchema>;
    try {
      const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
      const result = settingsSchema.safeParse(parsed);
      if (!result.success) {
        return reply
          .status(400)
          .send({ error: "Invalid settings", details: formatZodErrors(result.error.issues) });
      }
      settings = result.data;
    } catch {
      return reply.status(400).send({ error: "Settings must be valid JSON" });
    }

    const validation = await validateImageBuffer(fileBuffer, filename);
    if (!validation.valid) {
      return reply.status(400).send({ error: `Invalid image: ${validation.reason}` });
    }

    if (validation.format === "heif") {
      try {
        fileBuffer = await decodeHeic(fileBuffer);
      } catch (rawErr) {
        const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
        return reply.status(422).send({
          error: "Failed to decode HEIC file. Ensure libheif-examples is installed.",
          details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
        });
      }
      const ext = filename.match(/\.[^.]+$/)?.[0];
      if (ext) filename = `${filename.slice(0, -ext.length)}.png`;
    }

    let fallbackFormat: string | undefined;
    if (needsCliDecode(validation.format)) {
      try {
        const fileExt = extname(filename).toLowerCase().replace(/^\./, "") || undefined;
        fileBuffer = await decodeToSharpCompat(fileBuffer, validation.format, fileExt);
      } catch (rawDecodeErr) {
        const decodeErr = normalizeOperationalWriteError(asDecoderOutOfMemory(rawDecodeErr));
        if (
          decodeErr instanceof DecoderOutOfMemoryError ||
          (hasServerErrorStatus(decodeErr) && !isDecoderUnavailable(decodeErr))
        ) {
          throw decodeErr;
        }
        try {
          const meta = await sharp(fileBuffer).metadata();
          fallbackFormat = meta.format;
          if (fallbackFormat !== "svg") {
            await sharp(fileBuffer).resize(1).raw().toBuffer();
          }
          noteDecoderFallback(decodeErr, validation.format, request.log);
        } catch (rawProbeErr) {
          const probeErr = asDecoderOutOfMemory(rawProbeErr);
          if (probeErr instanceof DecoderOutOfMemoryError) throw probeErr;
          if (isDecoderUnavailable(decodeErr) || hasServerErrorStatus(decodeErr)) throw decodeErr;
          request.log?.warn({ err: decodeErr, toolId: "split" }, "Decode failed");
          return reply.status(422).send({
            error: `Failed to decode ${validation.format.toUpperCase()} file`,
            details: stripInternalPaths(
              decodeErr instanceof Error ? decodeErr.message : String(decodeErr),
            ),
          });
        }
      }
      if (fallbackFormat !== "svg") {
        const ext = filename.match(/\.[^.]+$/)?.[0];
        if (ext) filename = `${filename.slice(0, -ext.length)}.png`;
      }
    }

    const isSvg = validation.format === "svg" || fallbackFormat === "svg";
    if (isSvg) {
      try {
        fileBuffer = decompressSvgz(fileBuffer);
        fileBuffer = sanitizeSvg(fileBuffer);
      } catch (err) {
        if (isSvgClientError(err)) {
          return reply.status(400).send({
            error: err instanceof Error ? err.message : "Invalid SVG",
            ...svgClientErrorFields(err),
          });
        }
        throw asDecoderOutOfMemory(err);
      }
      const rendered = await renderSanitizedSvgOrReply(fileBuffer, reply);
      if (!rendered) return reply;
      fileBuffer = rendered;
    }

    try {
      if (!isSvg) {
        try {
          fileBuffer = await autoOrient(fileBuffer, undefined, {
            outputFormat: (input) => tileOutputFormat(input, settings),
          });
        } catch (err) {
          // Only the orientation refusal is a 400 here; a later decode
          // failure keeps the 422 below.
          if (!isToolInputError(err)) throw err;
          const code = toolInputErrorCode(err);
          return reply.status(400).send({ error: err.message, ...(code && { code }) });
        }
      }
      const metadata = await sharp(fileBuffer).metadata();
      const fullW = metadata.width ?? 0;
      const fullH = metadata.height ?? 0;

      const originalExt = extname(filename) || ".png";
      const { sharpFormat, ext: outputExt } = resolveOutputFormat(
        settings.outputFormat,
        originalExt,
      );
      let openTile: () => Sharp;
      try {
        openTile = await openTileSource(fileBuffer, sharpFormat, metadata.format);
      } catch (err) {
        if (!isToolInputError(err)) throw err;
        const code = toolInputErrorCode(err);
        return reply.status(400).send({ error: err.message, ...(code && { code }) });
      }

      // Force a full pixel decode before streaming starts. Metadata alone
      // lets truncated files through, and a decode failure after
      // reply.hijack() cannot become an error response anymore. This decodes
      // the page stack the tiles come from, so a broken later page of a
      // multi-page TIFF fails here too.
      if (!isSvg) {
        try {
          await openTile().stats();
        } catch (err) {
          throw await asInputErrorIfUndecodable(fileBuffer, err);
        }
      }

      let cols = settings.columns;
      let rows = settings.rows;
      if (settings.tileWidth && settings.tileHeight) {
        cols = Math.max(1, Math.ceil(fullW / settings.tileWidth));
        rows = Math.max(1, Math.ceil(fullH / settings.tileHeight));
      }
      cols = Math.min(cols, GRID_AXIS_CAP);
      rows = Math.min(rows, GRID_AXIS_CAP);

      if (cols * rows > MAX_OUTPUT_TILES) {
        return reply.status(400).send({
          error: `Too many tiles: ${cols}x${rows} exceeds the ${MAX_OUTPUT_TILES}-tile limit. Use a coarser grid.`,
        });
      }

      const cellW = Math.floor(fullW / cols);
      const cellH = Math.floor(fullH / rows);
      const baseName = filename.replace(/\.[^.]+$/, "");
      const jobId = randomUUID();

      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="split-${jobId.slice(0, 8)}.zip"`,
        "Transfer-Encoding": "chunked",
        ...getSecurityHeaders(),
      });

      const archive = archiver("zip", { zlib: { level: 5 } });
      archive.pipe(reply.raw);

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          let left: number;
          let top: number;
          let w: number;
          let h: number;

          if (settings.tileWidth && settings.tileHeight) {
            left = col * settings.tileWidth;
            top = row * settings.tileHeight;
            w = col === cols - 1 ? fullW - left : Math.min(settings.tileWidth, fullW - left);
            h = row === rows - 1 ? fullH - top : Math.min(settings.tileHeight, fullH - top);
          } else {
            left = col * cellW;
            top = row * cellH;
            w = col === cols - 1 ? fullW - left : cellW;
            h = row === rows - 1 ? fullH - top : cellH;
          }

          if (left >= fullW || top >= fullH || w <= 0 || h <= 0) continue;

          const pipeline = applyTileFormat(
            openTile().extract({ left, top, width: w, height: h }),
            sharpFormat,
            metadata.format,
            settings.quality,
          );

          const partBuffer = await pipeline.toBuffer();
          const finalBuffer =
            settings.outputFormat === "jxl"
              ? await encodeJxl(partBuffer, settings.quality)
              : partBuffer;
          archive.append(finalBuffer, {
            name: `${baseName}_r${row + 1}_c${col + 1}${outputExt}`,
          });
        }
      }

      await archive.finalize();
      await emitInlineRequestAuditIfNeeded(
        request,
        200,
        JSON.stringify({ inputFileCount: 1, originalSize: fileBuffer.length }),
      );
    } catch (rawErr) {
      const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
      if (!reply.raw.headersSent) {
        // Once the ZIP is streaming, a rethrow would leave the client hanging.
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
        const tooLarge = imageSizeLimitError(err);
        if (tooLarge) return reply.status(400).send({ error: tooLarge.message });
        return reply.status(422).send({
          error: "Split failed",
          details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
        });
      }
      // The ZIP stream already started; end the connection so clients see a
      // truncated transfer instead of hanging forever.
      reply.raw.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  });

  registerToolProcessFn({
    toolId: "split",
    settingsSchema,
    outputFormat: (input, settings) =>
      tileOutputFormat(input, settings as z.infer<typeof settingsSchema>),
    process: withImageEncodeContext<unknown>(
      "Image split failed",
      (s) => (s as z.infer<typeof settingsSchema>)?.outputFormat ?? "original",
      async (inputBuffer, _settings, filename) => {
        const settings = _settings as z.infer<typeof settingsSchema>;
        let fullW: number;
        let fullH: number;
        let sourceFormat: string | undefined;
        try {
          const metadata = await sharp(inputBuffer).metadata();
          fullW = metadata.width ?? 0;
          fullH = metadata.height ?? 0;
          sourceFormat = metadata.format;
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }

        let cols = settings.columns;
        let rows = settings.rows;
        if (settings.tileWidth && settings.tileHeight) {
          cols = Math.max(1, Math.ceil(fullW / settings.tileWidth));
          rows = Math.max(1, Math.ceil(fullH / settings.tileHeight));
        }
        cols = Math.min(cols, GRID_AXIS_CAP);
        rows = Math.min(rows, GRID_AXIS_CAP);

        if (cols * rows > MAX_OUTPUT_TILES) {
          throw new InputValidationError(
            `Too many tiles: ${cols}x${rows} exceeds the ${MAX_OUTPUT_TILES}-tile limit. Use a coarser grid.`,
          );
        }

        const cellW = Math.floor(fullW / cols);
        const cellH = Math.floor(fullH / rows);
        const originalExt = extname(filename) || ".png";
        const baseName = filename.replace(/\.[^.]+$/, "");
        const { sharpFormat, ext: outputExt } = resolveOutputFormat(
          settings.outputFormat,
          originalExt,
        );

        const openTile = await openTileSource(inputBuffer, sharpFormat, sourceFormat);

        const archive = archiver("zip", { zlib: { level: 5 } });
        const chunks: Buffer[] = [];
        archive.on("data", (chunk: Buffer) => chunks.push(chunk));
        const done = new Promise<void>((resolve, reject) => {
          archive.on("end", resolve);
          archive.on("error", reject);
        });

        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            let left: number;
            let top: number;
            let w: number;
            let h: number;

            if (settings.tileWidth && settings.tileHeight) {
              left = col * settings.tileWidth;
              top = row * settings.tileHeight;
              w = col === cols - 1 ? fullW - left : Math.min(settings.tileWidth, fullW - left);
              h = row === rows - 1 ? fullH - top : Math.min(settings.tileHeight, fullH - top);
            } else {
              left = col * cellW;
              top = row * cellH;
              w = col === cols - 1 ? fullW - left : cellW;
              h = row === rows - 1 ? fullH - top : cellH;
            }

            if (left >= fullW || top >= fullH || w <= 0 || h <= 0) continue;

            const pipeline = applyTileFormat(
              openTile().extract({ left, top, width: w, height: h }),
              sharpFormat,
              sourceFormat,
              settings.quality,
            );

            let partBuffer: Buffer;
            try {
              partBuffer = await pipeline.toBuffer();
            } catch (err) {
              throw await asInputErrorIfUndecodable(inputBuffer, err);
            }
            const finalBuffer =
              settings.outputFormat === "jxl"
                ? await encodeJxl(partBuffer, settings.quality)
                : partBuffer;
            archive.append(finalBuffer, {
              name: `${baseName}_r${row + 1}_c${col + 1}${outputExt}`,
            });
          }
        }

        await archive.finalize();
        await done;

        return {
          buffer: Buffer.concat(chunks),
          filename: `${baseName}_split.zip`,
          contentType: "application/zip",
        };
      },
    ),
  });
}
