import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import sharp, { type Sharp } from "sharp";
import { z } from "zod";
import { runPerFrame } from "../../lib/animated-image.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { clampRegionBlockSize } from "../../lib/pixelate-region.js";
import { InputValidationError } from "../../modality/contract.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  blockSize: z.number().int().min(2).max(128).default(12),
  region: z
    .object({
      left: z.number().int().min(0),
      top: z.number().int().min(0),
      width: z.number().int().min(1),
      height: z.number().int().min(1),
    })
    .optional(),
});

/**
 * Shrink to one pixel per block, then blow it back up with nearest-neighbour.
 *
 * The two resizes have to run as separate pipelines. Sharp holds a single set
 * of resize options per pipeline, so chaining them lets the second call
 * replace the first and the image comes back untouched (issue #678).
 *
 * `fit: "fill"` pins both steps to exact dimensions; the default `cover` would
 * crop whenever the block grid does not divide the image evenly.
 */
async function mosaic(
  source: Sharp,
  width: number,
  height: number,
  blockSize: number,
): Promise<Buffer> {
  const cols = Math.max(1, Math.round(width / blockSize));
  const rows = Math.max(1, Math.round(height / blockSize));

  // The shrink resamples with the default kernel, so a block's colour is drawn
  // from the region it covers rather than one sampled pixel. Nearest-neighbour
  // on the way back up is what keeps the block edges hard.
  const shrunk = await source.resize(cols, rows, { fit: "fill" }).png().toBuffer();

  return sharp(shrunk)
    .resize(width, height, { fit: "fill", kernel: sharp.kernel.nearest })
    .png()
    .toBuffer();
}

/** A fully opaque rectangle, used as a stencil to clear the region being replaced. */
function opaqueRect(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

/**
 * A mosaic always rewrites the pixels, so a byte-identical output means the
 * resize never ran. That is the #678 failure, and it answers 200 with a
 * perfectly valid file of the wrong content, so tool telemetry has nothing to
 * report. A warn line naming the tool and the settings is the trail that finds
 * this class again (#4219).
 *
 * Byte equality is a floor, not proof: it catches the #678 passthrough exactly,
 * and a legitimate no-op on an already-flat image. A re-encode that adds noise,
 * or a small block size on a low-detail photo, can look unchanged without
 * matching byte for byte.
 */
function warnIfOutputUnchanged(
  input: Buffer,
  output: Buffer,
  settings: z.infer<typeof settingsSchema>,
  size: { width: number; height: number },
  log?: FastifyBaseLogger,
): void {
  if (!input.equals(output)) return;
  log?.warn(
    {
      toolId: "pixelate",
      blockSize: settings.blockSize,
      width: size.width,
      height: size.height,
      region: settings.region,
    },
    "pixelate output is byte-identical to its input",
  );
}

export function registerPixelate(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "pixelate",
    settingsSchema,
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Image pixelation failed",
      (s) => (s?.region ? "region" : "full"),
      async (inputBuffer, settings, filename, ctx) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        // Full-size dimensions of the image the mosaic ran on, for the no-op guard.
        let size: { width: number; height: number } | undefined;
        // mosaic() re-encodes to PNG between its two resizes, and the region path
        // composites, so animation is handled a frame at a time (#1083).
        const core = async (source: Buffer, format = outputFormat): Promise<Buffer> => {
          const meta = await sharp(source).metadata();
          if (!meta.width || !meta.height) {
            // Defaulting to 1x1 here would hand back a one-pixel image with a 200.
            throw new InputValidationError("Could not read image dimensions");
          }
          const w = meta.width;
          const h = meta.height;
          size ??= { width: w, height: h };
          const bs = settings.blockSize;

          let pixelated: Sharp;

          if (settings.region) {
            // Reject if origin is completely outside image bounds
            if (settings.region.left >= w || settings.region.top >= h) {
              throw new InputValidationError("Region exceeds image bounds");
            }

            // Clamp region dimensions to image edges (handles rounding from normalized coords)
            const r = {
              left: settings.region.left,
              top: settings.region.top,
              width: Math.min(settings.region.width, w - settings.region.left),
              height: Math.min(settings.region.height, h - settings.region.top),
            };

            const region = await mosaic(
              sharp(source).extract(r),
              r.width,
              r.height,
              clampRegionBlockSize(bs, r.width, r.height),
            );

            // The mosaic has to REPLACE the region, not blend into it. Compositing
            // straight over means any block whose averaged alpha is below 255 lets
            // the original show through, so a partly transparent image keeps the
            // detail the user asked to hide. Punching the region out with an opaque
            // rectangle first leaves nothing underneath to bleed back in.
            pixelated = sharp(source)
              .ensureAlpha()
              .composite([
                {
                  input: await opaqueRect(r.width, r.height),
                  left: r.left,
                  top: r.top,
                  blend: "dest-out",
                },
                { input: region, left: r.left, top: r.top },
              ]);
          } else {
            pixelated = sharp(await mosaic(sharp(source), w, h, bs));
          }

          // resolveOutputFormat leaves quality undefined for PNG, which keeps the
          // flat blocks free of palette dithering (#710).
          return await pixelated.toFormat(format.format, format.encoderOptions).toBuffer();
        };

        let buffer: Buffer;
        try {
          buffer =
            (await runPerFrame(inputBuffer, outputFormat, core)) ?? (await core(inputBuffer));
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }
        if (size) warnIfOutputUnchanged(inputBuffer, buffer, settings, size, ctx?.log);
        const base = filename.replace(/\.[^.]+$/, "");
        const ext = outputFormat.extension;
        return {
          buffer,
          filename: `${base}_pixelated.${ext}`,
          contentType: outputFormat.contentType,
        };
      },
    ),
  });
}
