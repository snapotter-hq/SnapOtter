import { setImageDpi } from "@snapotter/image-engine";
import { IMAGE_DPI_FORMATS, MAX_IMAGE_DPI, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { apngFrameCount } from "../../lib/apng.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { createToolRoute } from "../tool-factory.js";

const dpiCapableFormats = new Set<string>(IMAGE_DPI_FORMATS);

const settingsSchema = z.object({
  dpi: z.number().int().min(1).max(MAX_IMAGE_DPI).default(300),
  mode: z.enum(["metadataOnly", "resample"]).default("metadataOnly"),
});

export function registerImageDpi(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "image-dpi",
    settingsSchema,
    // Same container in, same container out: the resolution lives in the
    // header of the format the user already has.
    outputFormat: inputOutputFormat,
    process: withImageEncodeContext<z.infer<typeof settingsSchema>>(
      "Setting the image DPI failed",
      (s) => s.mode,
      async (inputBuffer, settings, filename) => {
        const outputFormat = await resolveOutputFormat(inputBuffer, filename);
        if (!dpiCapableFormats.has(outputFormat.format)) {
          throw new ToolInputError(
            `A ${outputFormat.format} file cannot store a print resolution. Convert it to PNG, JPEG, or TIFF first.`,
            { code: "DPI_UNSUPPORTED_FORMAT" },
          );
        }

        // Sharp is blind to APNG, so a plain re-encode would flatten the
        // animation to its first frame. The APNG codec rebuilds frames, not
        // the header density, so refuse the input instead of losing frames.
        if (outputFormat.format === "png") {
          const frames = apngFrameCount(inputBuffer);
          if (frames !== null && frames > 1) {
            throw new ToolInputError(
              "An animated APNG cannot keep its frames when the density changes. Convert it to a still PNG first.",
              { code: "MULTI_FRAME_UNSUPPORTED" },
            );
          }
        }

        // Sharp reads page 1 of a page stack by default, so a plain handle
        // would drop every TIFF page after the first on the re-encode. This
        // applies to tag-only mode; resample is refused inside setImageDpi for
        // any page stack.
        let source = sharp(inputBuffer);
        const sourcePages = (await sharp(inputBuffer).metadata()).pages ?? 1;
        if (sourcePages > 1) {
          const stack = sharp(inputBuffer, { pages: -1 });
          try {
            await stack.metadata();
          } catch {
            // libvips refuses a page stack whose pages differ in size. Refuse
            // it as the input problem it is instead of letting the encode fail
            // as a server error, and never fall back to page 1 alone.
            throw new ToolInputError(
              "This multi-page TIFF has pages that cannot be read as one stack. Split it into single-page files first.",
              { code: "IMAGE_UNDECODABLE" },
            );
          }
          source = stack;
        }

        const { image, result } = await setImageDpi(source, settings);
        let buffer: Buffer;
        try {
          buffer = await image
            .toFormat(outputFormat.format, outputFormat.encoderOptions)
            .toBuffer();
        } catch (err) {
          throw await asInputErrorIfUndecodable(inputBuffer, err);
        }

        return {
          buffer,
          filename,
          contentType: outputFormat.contentType,
          resultPayload: { ...result },
        };
      },
    ),
  });
}
