import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { convert } from "@snapotter/image-engine";
import type { FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { z } from "zod";
import { encodeAnimatedAvif } from "../../lib/animated-avif.js";
import {
  needsPerFrame,
  openAnimated,
  readAnimation,
  readAnimationFor,
  runPerFrame,
} from "../../lib/animated-image.js";
import { decodeApngFrames } from "../../lib/apng.js";
import {
  encodeBmp,
  encodeEps,
  encodeIco,
  encodeJp2,
  encodeJxl,
  encodePpm,
  encodeQoi,
  encodeTga,
} from "../../lib/format-encoders.js";
import { encodeHeic } from "../../lib/heic-converter.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { outputFormatFor } from "../../lib/output-format.js";
import { openSvgAtDensity } from "../../lib/svg-density.js";
import { isSvgBuffer } from "../../lib/svg-sanitize.js";
import { createToolRoute } from "../tool-factory.js";

const execFileAsync = promisify(execFile);

let cachedMagickCmd: string | null = null;

async function findMagickCmd(): Promise<string> {
  if (cachedMagickCmd) return cachedMagickCmd;
  for (const cmd of ["magick", "convert"]) {
    try {
      await execFileAsync(cmd, ["--version"], { timeout: 5_000 });
      cachedMagickCmd = cmd;
      return cmd;
    } catch {
      // try next
    }
  }
  throw new Error("No ImageMagick found. Install imagemagick (provides convert/magick).");
}

function magickArgs(cmd: string, args: string[]): string[] {
  return cmd === "magick" ? ["convert", ...args] : args;
}

const FORMAT_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  tiff: "image/tiff",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  jxl: "image/jxl",
  bmp: "image/bmp",
  ico: "image/x-icon",
  jp2: "image/jp2",
  qoi: "image/x-qoi",
  psd: "image/vnd.adobe.photoshop",
  ppm: "image/x-portable-pixmap",
  eps: "application/postscript",
  tga: "image/x-tga",
};

const CLI_ENCODERS: Record<string, (buf: Buffer, quality?: number) => Promise<Buffer>> = {
  bmp: encodeBmp,
  eps: encodeEps,
  ico: encodeIco,
  jp2: encodeJp2,
  jxl: encodeJxl,
  ppm: encodePpm,
  qoi: encodeQoi,
  tga: encodeTga,
};

const settingsSchema = z.object({
  format: z.enum([
    "jpg",
    "png",
    "webp",
    "avif",
    "tiff",
    "gif",
    "heic",
    "heif",
    "jxl",
    "bmp",
    "ico",
    "jp2",
    "qoi",
    "psd",
    "ppm",
    "eps",
    "tga",
  ]),
  quality: z.number().int().min(1).max(100).optional(),
});

export function registerConvert(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "convert",
    settingsSchema,
    outputFormat: async (_input, settings) => settings.format,
    svgDensity: 300,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image conversion failed",
      (s) => s.format,
      async (inputBuffer, settings, filename, ctx) => {
        // CLI-encoded formats bypass Sharp entirely
        const cliEncoder = CLI_ENCODERS[settings.format];
        if (cliEncoder) {
          let outputBuffer: Buffer;
          try {
            outputBuffer = await cliEncoder(inputBuffer, settings.quality);
          } catch (err) {
            throw await asInputErrorIfUndecodable(inputBuffer, err);
          }
          const ext = extname(filename);
          const baseName = ext ? filename.slice(0, -ext.length) : filename;
          const contentType = FORMAT_CONTENT_TYPES[settings.format] || "application/octet-stream";
          return {
            buffer: outputBuffer,
            filename: `${baseName}.${settings.format}`,
            contentType,
          };
        }

        // Sharp would flatten an animation headed for AVIF to its first frame
        // (#4827), so those frames go through ffmpeg instead.
        if (settings.format === "avif" && !isSvgBuffer(inputBuffer)) {
          const frames = await readAnimation(inputBuffer);
          if (frames.animated) {
            const ext = extname(filename);
            const baseName = ext ? filename.slice(0, -ext.length) : filename;
            return {
              buffer: await encodeAnimatedAvif(inputBuffer, frames, {
                quality: settings.quality,
                signal: ctx?.signal,
                scratchDir: ctx?.scratchDir,
                // Sharp cannot split APNG frames, so those arrive decoded.
                frames:
                  frames.container === "apng" ? await decodeApngFrames(inputBuffer) : undefined,
              }),
              filename: `${baseName}.avif`,
              contentType: FORMAT_CONTENT_TYPES.avif,
            };
          }
        }

        // Preserve animation frames when both input and output are animatable formats
        const animation = await readAnimationFor(inputBuffer, settings.format);

        const encodeTarget = async (image: Sharp): Promise<Buffer> => {
          if (settings.format === "psd") {
            let pngBuffer: Buffer;
            try {
              pngBuffer = await image.png().toBuffer();
            } catch (err) {
              throw await asInputErrorIfUndecodable(inputBuffer, err);
            }
            const id = randomUUID();
            const inputPath = join(tmpdir(), `psd-enc-in-${id}.png`);
            const outputPath = join(tmpdir(), `psd-enc-out-${id}.psd`);
            try {
              await writeFile(inputPath, pngBuffer);
              const cmd = await findMagickCmd();
              await execFileAsync(cmd, magickArgs(cmd, [inputPath, `psd:${outputPath}`]), {
                timeout: 120_000,
              });
              return await readFile(outputPath);
            } finally {
              await rm(inputPath, { force: true }).catch(() => {});
              await rm(outputPath, { force: true }).catch(() => {});
            }
          }
          if (settings.format === "heic" || settings.format === "heif") {
            let pngBuffer: Buffer;
            try {
              pngBuffer = await image.png().toBuffer();
            } catch (err) {
              throw await asInputErrorIfUndecodable(inputBuffer, err);
            }
            return await encodeHeic(pngBuffer, settings.quality);
          }
          const result = await convert(image, settings as Parameters<typeof convert>[1]);
          try {
            return await result.toBuffer();
          } catch (err) {
            throw await asInputErrorIfUndecodable(inputBuffer, err);
          }
        };

        let buffer: Buffer;
        if (needsPerFrame(animation)) {
          // APNG never travels on Sharp's stacked strip, so it converts one
          // frame at a time into whichever animated container the target asks
          // for (#1181). needsPerFrame only answers for the animated
          // containers, so PNG is the fallback that cannot be reached.
          const target: "gif" | "webp" | "png" =
            settings.format === "gif" || settings.format === "webp" ? settings.format : "png";
          const perFrame = await runPerFrame(
            inputBuffer,
            outputFormatFor(target, settings.quality),
            async (frame) => {
              const result = await convert(sharp(frame), { format: "png" });
              return result.toBuffer();
            },
          );
          if (!perFrame) throw new Error("APNG frames must convert one at a time");
          buffer = perFrame;
        } else {
          const image = isSvgBuffer(inputBuffer)
            ? openSvgAtDensity(inputBuffer, 300)
            : openAnimated(inputBuffer, animation);
          buffer = await encodeTarget(image);
        }

        // Change filename extension to match the output format
        const ext = extname(filename);
        const baseName = ext ? filename.slice(0, -ext.length) : filename;
        const outputFilename = `${baseName}.${settings.format}`;

        const contentType = FORMAT_CONTENT_TYPES[settings.format] || "application/octet-stream";

        return { buffer, filename: outputFilename, contentType };
      },
    ),
  });
}
