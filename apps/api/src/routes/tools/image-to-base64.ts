import { basename, extname } from "node:path";
import { hasServerErrorStatus } from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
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
import { imageSizeLimitError } from "../../lib/image-error.js";
import { rasterizeSanitizedSvg } from "../../lib/image-input-prep.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { normalizeOperationalWriteError } from "../../lib/object-storage.js";
import {
  decompressSvgz,
  isSvgClientError,
  sanitizeSvg,
  svgClientErrorFields,
} from "../../lib/svg-sanitize.js";

const settingsSchema = z.object({
  outputFormat: z.enum(["original", "jpeg", "png", "webp", "avif", "jxl"]).default("original"),
  quality: z.number().int().min(1).max(100).default(80),
  maxWidth: z.number().int().min(0).default(0),
  maxHeight: z.number().int().min(0).default(0),
});

interface FileResult {
  filename: string;
  mimeType: string;
  width: number;
  height: number;
  originalSize: number;
  encodedSize: number;
  overheadPercent: number;
  base64: string;
  dataUri: string;
}

interface FileError {
  filename: string;
  error: string;
  code?: string;
}

const MIME_MAP: Record<string, string> = {
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  tiff: "image/tiff",
  bmp: "image/bmp",
  ico: "image/x-icon",
  heic: "image/jpeg",
  heif: "image/jpeg",
};

function detectMimeType(format: string): string {
  return MIME_MAP[format.toLowerCase()] ?? "application/octet-stream";
}

export function registerImageToBase64(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/image/image-to-base64",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const files: Array<{ buffer: Buffer; filename: string }> = [];
      let settingsRaw = "";

      try {
        const parts = request.parts();
        for await (const part of parts) {
          if (part.type === "file") {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) {
              chunks.push(chunk);
            }
            files.push({
              buffer: Buffer.concat(chunks),
              filename: basename(part.filename ?? "image"),
            });
          } else if (part.fieldname === "settings") {
            settingsRaw = part.value as string;
          }
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      if (files.length === 0) {
        return reply.status(400).send({ error: "No image files provided" });
      }

      // An empty field means the defaults, like the tool factory; anything
      // else has to parse, or a mistyped settings string would silently
      // produce a default-encoded result that looks right and isn't (#2224).
      let settings: unknown;
      try {
        settings = settingsRaw ? JSON.parse(settingsRaw) : {};
      } catch {
        return reply.status(400).send({ error: "Settings must be valid JSON" });
      }

      const parsed = settingsSchema.safeParse(settings);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid settings",
          details: formatZodErrors(parsed.error.issues),
        });
      }
      const opts = parsed.data;

      const results: FileResult[] = [];
      const errors: FileError[] = [];

      for (const { buffer, filename } of files) {
        let unexpectedSvgFault = false;
        const sanitizeSvgBuffer = (buf: Buffer): Buffer => {
          try {
            return sanitizeSvg(decompressSvgz(buf));
          } catch (err) {
            if (!isSvgClientError(err)) {
              unexpectedSvgFault = true;
            }
            throw asDecoderOutOfMemory(err);
          }
        };
        try {
          const originalSize = buffer.length;

          let decoded = buffer;
          const validation = await validateImageBuffer(buffer, filename);
          if (!validation.valid) {
            errors.push({ filename, error: validation.reason });
            continue;
          }
          if (validation.format === "heif") {
            decoded = await decodeHeic(decoded);
          }
          if (needsCliDecode(validation.format)) {
            try {
              const fileExt = extname(filename).toLowerCase().replace(/^\./, "") || undefined;
              decoded = await decodeToSharpCompat(decoded, validation.format, fileExt);
            } catch (rawDecodeErr) {
              const decodeErr = normalizeOperationalWriteError(asDecoderOutOfMemory(rawDecodeErr));
              if (
                decodeErr instanceof DecoderOutOfMemoryError ||
                (hasServerErrorStatus(decodeErr) && !isDecoderUnavailable(decodeErr))
              ) {
                throw decodeErr;
              }
              try {
                const meta = await sharp(decoded).metadata();
                if (meta.format !== "svg") {
                  await sharp(decoded).resize(1).raw().toBuffer();
                }
                noteDecoderFallback(decodeErr, validation.format, request.log);
              } catch (rawProbeErr) {
                const probeErr = asDecoderOutOfMemory(rawProbeErr);
                if (probeErr instanceof DecoderOutOfMemoryError) {
                  throw probeErr;
                }
                throw decodeErr;
              }
            }
          }
          let isSvg = validation.format === "svg";
          if (isSvg) {
            decoded = sanitizeSvgBuffer(decoded);
          }
          let pipeline = sharp(decoded);

          // Get original metadata for dimensions
          const metadata = await pipeline.metadata();
          if (!isSvg && metadata.format === "svg") {
            isSvg = true;
            decoded = sanitizeSvgBuffer(decoded);
            pipeline = sharp(decoded);
          }
          let width = metadata.width ?? 0;
          let height = metadata.height ?? 0;

          // "original" hands the SVG text back untouched, so only a conversion
          // renders it, and that render goes through the deadline-bound child.
          if (isSvg && opts.outputFormat !== "original") {
            const rendered = await rasterizeSanitizedSvg(decoded);
            pipeline = sharp(rendered);
            const renderedMeta = await pipeline.metadata();
            width = renderedMeta.width ?? width;
            height = renderedMeta.height ?? height;
          }

          // Apply resize if requested
          if (opts.maxWidth > 0 || opts.maxHeight > 0) {
            pipeline = pipeline.resize({
              width: opts.maxWidth > 0 ? opts.maxWidth : undefined,
              height: opts.maxHeight > 0 ? opts.maxHeight : undefined,
              fit: "inside",
              withoutEnlargement: true,
            });
          }

          // Determine output format and encode
          let outputBuffer: Buffer;
          let mimeType: string;
          const ext = extname(filename).toLowerCase().replace(/^\./, "");
          const isHeic = ["heic", "heif", "hif"].includes(ext);

          if (opts.outputFormat !== "original") {
            switch (opts.outputFormat) {
              case "jpeg":
                outputBuffer = await pipeline.jpeg({ quality: opts.quality }).toBuffer();
                mimeType = "image/jpeg";
                break;
              case "png":
                outputBuffer = await pipeline.png().toBuffer();
                mimeType = "image/png";
                break;
              case "webp":
                outputBuffer = await pipeline.webp({ quality: opts.quality }).toBuffer();
                mimeType = "image/webp";
                break;
              case "avif":
                outputBuffer = await pipeline.avif({ quality: opts.quality, effort: 4 }).toBuffer();
                mimeType = "image/avif";
                break;
              case "jxl": {
                const pngBuf = await pipeline.png().toBuffer();
                outputBuffer = await encodeJxl(pngBuf, opts.quality);
                mimeType = "image/jxl";
                break;
              }
              default:
                outputBuffer = await pipeline.toBuffer();
                mimeType = detectMimeType(ext);
            }
          } else if (isHeic) {
            outputBuffer = await pipeline.jpeg({ quality: opts.quality }).toBuffer();
            mimeType = "image/jpeg";
          } else if (isSvg) {
            outputBuffer = decoded;
            mimeType = "image/svg+xml";
          } else if (opts.maxWidth > 0 || opts.maxHeight > 0) {
            // Resize requested - must go through Sharp pipeline
            outputBuffer = await pipeline.toBuffer();
            mimeType = detectMimeType(metadata.format ?? ext);
          } else {
            // No conversion, no resize - pass through decoded buffer as-is
            outputBuffer = decoded;
            mimeType = detectMimeType(metadata.format ?? ext);
          }

          // Get final dimensions after resize
          if (opts.maxWidth > 0 || opts.maxHeight > 0) {
            const resizedMeta = await sharp(outputBuffer).metadata();
            width = resizedMeta.width ?? width;
            height = resizedMeta.height ?? height;
          }

          const base64 = outputBuffer.toString("base64");
          const encodedSize = Buffer.byteLength(base64, "utf8");
          const overheadPercent =
            originalSize > 0
              ? Math.round(((encodedSize - originalSize) / originalSize) * 1000) / 10
              : 0;

          results.push({
            filename,
            mimeType,
            width,
            height,
            originalSize,
            encodedSize,
            overheadPercent,
            base64,
            dataUri: `data:${mimeType};base64,${base64}`,
          });
        } catch (rawErr) {
          if (unexpectedSvgFault) throw rawErr;
          const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
          if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
          errors.push({
            filename,
            error:
              imageSizeLimitError(err)?.message ??
              stripInternalPaths(err instanceof Error ? err.message : "Failed to process image"),
            ...svgClientErrorFields(err),
          });
        }
      }

      // A 200 with nothing in it reads as success to a caller that checks only
      // the status (#4409). The body keeps the batch shape so per-file reasons
      // still reach the client; partial success stays 200.
      const firstError = errors[0];
      if (results.length === 0 && firstError) {
        return reply.status(400).send({ error: firstError.error, results, errors });
      }

      return reply.send({ results, errors });
    },
  );
}
