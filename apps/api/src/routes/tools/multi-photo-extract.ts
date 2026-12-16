import { detectPhotoRects, type MultiPhotoRect } from "@snapotter/image-engine";
import { ToolInputError } from "@snapotter/shared";
import archiver from "archiver";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  // Grey-level gap from the page background that still counts as background.
  backgroundTolerance: z.number().int().min(1).max(255).default(28),
  // Smallest photo box as a percentage of the page area, so the same setting
  // works across scan resolutions.
  minArea: z.number().min(0.1).max(50).default(1),
  maxPhotos: z.number().int().min(1).max(50).default(20),
  padding: z.number().int().min(0).max(200).default(0),
  outputFormat: z.enum(["png", "jpg", "webp"]).default("png"),
  quality: z.number().int().min(1).max(100).default(90),
});

const OUTPUT = {
  png: { ext: "png" },
  jpg: { ext: "jpg" },
  webp: { ext: "webp" },
} as const;

function expand(rect: MultiPhotoRect, padding: number, width: number, height: number) {
  const left = Math.max(0, rect.left - padding);
  const top = Math.max(0, rect.top - padding);
  const right = Math.min(width, rect.left + rect.width + padding);
  const bottom = Math.min(height, rect.top + rect.height + padding);
  return { left, top, width: right - left, height: bottom - top };
}

export function registerMultiPhotoExtract(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "multi-photo-extract",
    settingsSchema,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Photo extraction failed",
      (settings) => settings?.outputFormat ?? "png",
      async (inputBuffer, settings, filename) => {
        let detection: Awaited<ReturnType<typeof detectPhotoRects>>;
        try {
          detection = await detectPhotoRects(inputBuffer, {
            backgroundTolerance: settings.backgroundTolerance,
            minAreaRatio: settings.minArea / 100,
            maxPhotos: settings.maxPhotos,
          });
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        if (detection.photos.length === 0) {
          throw new ToolInputError(
            "No separate photos were found on this page. Lower the background threshold or the minimum photo size, or use a page with a lighter, more even background.",
            { code: "NO_PHOTOS_FOUND" },
          );
        }

        const base = filename.replace(/\.[^.]+$/, "") || "page";
        const format = OUTPUT[settings.outputFormat];
        const archive = archiver("zip", { zlib: { level: 5 } });
        const chunks: Buffer[] = [];
        archive.on("data", (chunk: Buffer) => chunks.push(chunk));
        const done = new Promise<void>((resolve, reject) => {
          archive.on("end", resolve);
          archive.on("error", reject);
        });

        for (const [index, rect] of detection.photos.entries()) {
          const box = expand(rect, settings.padding, detection.width, detection.height);
          const pipeline = sharp(inputBuffer).rotate().extract(box);
          let encoded: Buffer;
          try {
            encoded =
              settings.outputFormat === "png"
                ? await pipeline.png().toBuffer()
                : settings.outputFormat === "jpg"
                  ? await pipeline.jpeg({ quality: settings.quality }).toBuffer()
                  : await pipeline.webp({ quality: settings.quality }).toBuffer();
          } catch (err) {
            throw await asInputErrorIfUndecodable(inputBuffer, err);
          }
          archive.append(encoded, { name: `${base}_photo_${index + 1}.${format.ext}` });
        }

        await archive.finalize();
        await done;

        return {
          buffer: Buffer.concat(chunks),
          filename: `${base}_photos.zip`,
          contentType: "application/zip",
          resultPayload: {
            count: detection.photos.length,
            width: detection.width,
            height: detection.height,
            photos: detection.photos,
          },
        };
      },
    ),
  });
}
