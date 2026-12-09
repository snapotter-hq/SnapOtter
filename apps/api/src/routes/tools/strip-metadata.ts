import { extname } from "node:path";
import { parseExif, parseGps, parseXmp, stripMetadata } from "@snapotter/image-engine";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp, { type Metadata } from "sharp";
import { z } from "zod";
import {
  needsPerFrame,
  openAnimated,
  readAnimationFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { stripInternalPaths } from "../../lib/errors.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { sanitizeFilename } from "../../lib/filename.js";
import { asDecoderOutOfMemory, isDecoderUnavailable } from "../../lib/format-decoders.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { inputOutputFormat, outputFormatFor } from "../../lib/output-format.js";
import {
  decompressSvgz,
  isSvgBuffer,
  isSvgClientError,
  sanitizeSvg,
  svgClientErrorFields,
} from "../../lib/svg-sanitize.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  stripExif: z.boolean().default(false),
  stripGps: z.boolean().default(false),
  stripIcc: z.boolean().default(false),
  stripXmp: z.boolean().default(false),
  stripAll: z.boolean().default(true),
});

/**
 * Parse ICC profile buffer into basic info.
 */
function parseIccProfile(iccBuffer: Buffer): Record<string, string> {
  const info: Record<string, string> = {};

  if (iccBuffer.length < 128) return info;

  info["Profile Size"] = `${iccBuffer.length} bytes`;

  const colorSpace = iccBuffer.subarray(16, 20).toString("ascii").trim();
  if (colorSpace) info["Color Space"] = colorSpace;

  const pcs = iccBuffer.subarray(20, 24).toString("ascii").trim();
  if (pcs) info["Connection Space"] = pcs;

  const classMap: Record<string, string> = {
    scnr: "Input (Scanner)",
    mntr: "Display (Monitor)",
    prtr: "Output (Printer)",
    link: "Device Link",
    spac: "Color Space",
    abst: "Abstract",
    nmcl: "Named Color",
  };
  const deviceClass = iccBuffer.subarray(12, 16).toString("ascii").trim();
  if (deviceClass) info["Device Class"] = classMap[deviceClass] ?? deviceClass;

  const major = iccBuffer[8];
  const minor = (iccBuffer[9] >> 4) & 0xf;
  if (major) info.Version = `${major}.${minor}`;

  // Extract description tag from ICC tag table
  const tagCount = iccBuffer.readUInt32BE(128);
  for (let i = 0; i < tagCount && i < 50; i++) {
    const tagOffset = 132 + i * 12;
    if (tagOffset + 12 > iccBuffer.length) break;
    const sig = iccBuffer.subarray(tagOffset, tagOffset + 4).toString("ascii");
    if (sig === "desc") {
      const dataOffset = iccBuffer.readUInt32BE(tagOffset + 4);
      const dataLen = iccBuffer.readUInt32BE(tagOffset + 8);
      if (dataOffset + dataLen <= iccBuffer.length && dataLen > 12) {
        const descType = iccBuffer.subarray(dataOffset, dataOffset + 4).toString("ascii");
        if (descType === "desc") {
          const strLen = iccBuffer.readUInt32BE(dataOffset + 8);
          if (strLen > 0 && strLen < 256) {
            const desc = iccBuffer
              .subarray(dataOffset + 12, dataOffset + 12 + strLen - 1)
              .toString("ascii");
            info.Description = desc;
          }
        } else if (descType === "mluc") {
          const recCount = iccBuffer.readUInt32BE(dataOffset + 8);
          if (recCount > 0) {
            const strOffset = iccBuffer.readUInt32BE(dataOffset + 20);
            const strLength = iccBuffer.readUInt32BE(dataOffset + 16);
            if (strOffset && strLength && dataOffset + strOffset + strLength <= iccBuffer.length) {
              const raw = iccBuffer.subarray(
                dataOffset + strOffset,
                dataOffset + strOffset + strLength,
              );
              // ICC mluc strings are UTF-16BE: swap bytes for Node's utf16le decoder
              const swapped = Buffer.alloc(raw.length);
              for (let j = 0; j < raw.length - 1; j += 2) {
                swapped[j] = raw[j + 1];
                swapped[j + 1] = raw[j];
              }
              const desc = swapped.toString("utf16le");
              info.Description = desc.replace(/\0/g, "");
            }
          }
        }
      }
      break;
    }
  }

  return info;
}

export function registerStripMetadata(app: FastifyInstance) {
  // Inspect endpoint: returns parsed metadata as JSON
  app.post(
    "/api/v1/tools/image/strip-metadata/inspect",
    async (request: FastifyRequest, reply: FastifyReply) => {
      let fileBuffer: Buffer | null = null;
      let filename = "image";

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
          }
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        return reply.status(400).send({ error: "No image file provided" });
      }

      let inspectBuffer = fileBuffer;
      const sanitizedUpFront =
        extname(filename).toLowerCase() === ".svgz" || isSvgBuffer(fileBuffer);
      if (sanitizedUpFront) {
        try {
          inspectBuffer = decompressSvgz(fileBuffer);
          if (isSvgBuffer(inspectBuffer)) {
            inspectBuffer = sanitizeSvg(inspectBuffer);
          } else {
            const validation = await validateImageBuffer(inspectBuffer, filename);
            if (!validation.valid) {
              return reply.status(400).send({ error: "Invalid SVGZ file" });
            }
          }
        } catch (err) {
          if (isSvgClientError(err)) {
            return reply.status(400).send({
              error: err instanceof Error ? err.message : "Invalid SVG",
              ...svgClientErrorFields(err),
            });
          }
          throw asDecoderOutOfMemory(err);
        }
      }

      let metadata: Metadata;
      try {
        metadata = await sharp(inspectBuffer).metadata();
      } catch (err) {
        const oomErr = asDecoderOutOfMemory(err);
        if (isDecoderUnavailable(oomErr)) throw oomErr;
        request.log?.warn({ err, toolId: "strip-metadata" }, "Failed to read image metadata");
        return reply.status(422).send({
          error: "Failed to read image metadata",
          details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
        });
      }

      if (!sanitizedUpFront && metadata.format === "svg") {
        try {
          inspectBuffer = decompressSvgz(inspectBuffer);
          inspectBuffer = sanitizeSvg(inspectBuffer);
        } catch (err) {
          if (isSvgClientError(err)) {
            return reply.status(400).send({
              error: err instanceof Error ? err.message : "Invalid SVG",
              ...svgClientErrorFields(err),
            });
          }
          throw asDecoderOutOfMemory(err);
        }
      }

      try {
        if (!sanitizedUpFront && metadata.format === "svg") {
          metadata = await sharp(inspectBuffer).metadata();
        }

        const result: Record<string, unknown> = {
          filename,
          fileSize: fileBuffer.length,
        };

        // Parse EXIF
        if (metadata.exif) {
          try {
            const parsed = parseExif(metadata.exif, { throwOnError: true });
            const exifData: Record<string, unknown> = {
              ...parsed.image,
              ...parsed.photo,
              ...parsed.iop,
            };
            const gpsData: Record<string, unknown> = { ...parsed.gps };

            if (Object.keys(parsed.gps).length > 0) {
              const coords = parseGps(parsed.gps);
              if (coords.latitude !== null) gpsData._latitude = coords.latitude;
              if (coords.longitude !== null) gpsData._longitude = coords.longitude;
              if (coords.altitude !== null) gpsData._altitude = coords.altitude;
            }

            if (Object.keys(exifData).length > 0) result.exif = exifData;
            if (Object.keys(gpsData).length > 0) result.gps = gpsData;
          } catch (err) {
            const oomErr = asDecoderOutOfMemory(err);
            if (isDecoderUnavailable(oomErr)) throw oomErr;
            result.exif = null;
            result.exifError = "Failed to parse EXIF data";
          }
        }

        // Parse ICC
        if (metadata.icc) {
          try {
            result.icc = parseIccProfile(metadata.icc);
          } catch (err) {
            const oomErr = asDecoderOutOfMemory(err);
            if (isDecoderUnavailable(oomErr)) throw oomErr;
            result.icc = null;
          }
        }

        // Parse XMP
        if (metadata.xmp) {
          try {
            result.xmp = parseXmp(metadata.xmp);
          } catch (err) {
            const oomErr = asDecoderOutOfMemory(err);
            if (isDecoderUnavailable(oomErr)) throw oomErr;
            result.xmp = null;
          }
        }

        return reply.send(result);
      } catch (err) {
        const oomErr = asDecoderOutOfMemory(err);
        if (isDecoderUnavailable(oomErr)) throw oomErr;
        request.log?.warn({ err, toolId: "strip-metadata" }, "Failed to read image metadata");
        return reply.status(422).send({
          error: "Failed to read image metadata",
          details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
        });
      }
    },
  );

  // Strip endpoint: processes and returns cleaned image
  createToolRoute(app, {
    toolId: "strip-metadata",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Metadata strip failed",
      () => "strip-metadata",
      async (inputBuffer, settings, filename) => {
        const metadata = await sharp(inputBuffer).metadata();
        const format = metadata.format ?? "png";
        const animation = await readAnimationFor(inputBuffer, format);
        // An APNG is rebuilt a frame at a time; Sharp cannot stack its pages,
        // and the format switch below would write frame 1 alone (#1181).
        if (needsPerFrame(animation)) {
          const perFrame = await runPerFrame(inputBuffer, outputFormatFor("png"), async (frame) => {
            const stripped = await stripMetadata(sharp(frame), settings);
            return stripped.png({ compressionLevel: 9 }).toBuffer();
          });
          if (!perFrame) throw new Error("APNG frames must strip one at a time");
          return { buffer: perFrame, filename, contentType: "image/png" };
        }
        const image = openAnimated(inputBuffer, animation);
        const result = await stripMetadata(image, settings);

        // Re-encode in the original format so we don't inflate the file.
        // Sharp re-encodes from scratch, so we pick settings that stay close
        // to the original size while still stripping metadata.
        switch (format) {
          case "jpeg":
            result.jpeg({ quality: 90, mozjpeg: true });
            break;
          case "png":
            result.png({ compressionLevel: 9 });
            break;
          case "webp":
            result.webp({ quality: 85 });
            break;
          case "heif":
            result.avif({ quality: 50 });
            break;
          case "tiff":
            result.tiff({ compression: "lzw" });
            break;
          default:
            break;
        }

        // First full decode + re-encode: intake only parsed headers, so a file
        // with broken pixel data (truncated IDAT) fails right here (#897)
        let buffer: Buffer;
        try {
          buffer = await result.toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        const mimeMap: Record<string, string> = {
          jpeg: "image/jpeg",
          png: "image/png",
          webp: "image/webp",
          avif: "image/avif",
          tiff: "image/tiff",
          gif: "image/gif",
        };
        return { buffer, filename, contentType: mimeMap[format] ?? "image/png" };
      },
    ),
  });
}
