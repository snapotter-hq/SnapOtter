import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { hasServerErrorStatus, isToolInputError, toolInputErrorCode } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { runPerFrame } from "../../lib/animated-image.js";
import { sendInputValidationError } from "../../lib/engine-unavailable.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { sanitizeFilename } from "../../lib/filename.js";
import { asDecoderOutOfMemory, isDecoderUnavailable } from "../../lib/format-decoders.js";
import { imageSizeLimitError } from "../../lib/image-error.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { normalizeOperationalWriteError, putObject } from "../../lib/object-storage.js";
import { inputOutputFormat, resolveOutputFormat } from "../../lib/output-format.js";
import { InputValidationError } from "../../modality/contract.js";
import { inputHandlerFor } from "../../modality/input-handler.js";

const settingsSchema = z.object({
  position: z
    .enum(["center", "top-left", "top-right", "bottom-left", "bottom-right"])
    .default("bottom-right"),
  opacity: z.number().min(0).max(100).default(50),
  scale: z.number().min(1).max(100).default(25),
});

export function registerWatermarkImage(app: FastifyInstance) {
  // Custom route since we need two file uploads
  app.post("/api/v1/tools/image/watermark-image", async (request, reply) => {
    let mainBuffer: Buffer | null = null;
    let watermarkBuffer: Buffer | null = null;
    let filename = "image";
    let watermarkFilename = "watermark";
    let settingsRaw: string | null = null;

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "file") {
          const chunks: Buffer[] = [];
          for await (const chunk of part.file) {
            chunks.push(chunk);
          }
          const buf = Buffer.concat(chunks);
          if (part.fieldname === "watermark") {
            watermarkBuffer = buf;
            watermarkFilename = sanitizeFilename(part.filename ?? "watermark");
          } else {
            mainBuffer = buf;
            filename = sanitizeFilename(part.filename ?? "image");
          }
        } else if (part.fieldname === "settings") {
          settingsRaw = part.value as string;
        }
      }
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!mainBuffer || mainBuffer.length === 0) {
      return reply.status(400).send({ error: "No main image file provided" });
    }

    // Parse settings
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

    // If no watermark uploaded, just return the image
    if (!watermarkBuffer || watermarkBuffer.length === 0) {
      return reply.status(400).send({ error: "No watermark image provided" });
    }

    const logoLimitKb = env.MAX_LOGO_SIZE_KB;
    if (logoLimitKb > 0 && watermarkBuffer.length > logoLimitKb * 1024) {
      const sizeKb = Math.ceil(watermarkBuffer.length / 1024);
      return reply.status(400).send({
        error: `Watermark image is ${sizeKb} KB, over the ${logoLimitKb} KB limit (MAX_LOGO_SIZE_KB)`,
      });
    }

    try {
      // Shared image input chain (validate, HEIC/RAW decode, SVG sanitize,
      // AVIF probe, autoOrient), the same handler compare/vectorize/compose
      // use. It also rewrites the filename extension after a decode so the
      // output name and resolveOutputFormat below stay consistent.
      const imageHandler = inputHandlerFor("image");
      const preparedMain = await imageHandler.prepare(mainBuffer, filename, {
        scratchDir: tmpdir(),
        outputFormat: (input) => inputOutputFormat(input, settings, filename),
        log: request.log,
      });
      mainBuffer = preparedMain.buffer;
      filename = preparedMain.filename;

      try {
        watermarkBuffer = (
          await imageHandler.prepare(watermarkBuffer, watermarkFilename, {
            scratchDir: tmpdir(),
            log: request.log,
          })
        ).buffer;
      } catch (err) {
        // Attribute validation failures to the watermark upload so the user
        // knows which of the two files was rejected, preserving the route's
        // established "Invalid watermark image: ..." message contract.
        if (err instanceof InputValidationError && err.statusCode < 500) {
          const message = err.message.startsWith("Invalid image")
            ? err.message.replace("Invalid image", "Invalid watermark image")
            : `${err.message} (watermark)`;
          const rewrapped = new InputValidationError(
            message,
            err.statusCode,
            err.details,
            err.code,
          );
          if (err.cause !== undefined) rewrapped.cause = err.cause;
          throw rewrapped;
        }
        throw err;
      }

      const mainImage = sharp(mainBuffer);
      const mainMeta = await mainImage.metadata();
      const mainW = mainMeta.width ?? 800;
      const mainH = mainMeta.height ?? 600;

      // Scale by width, but cap the height at the base's: sharp refuses to
      // composite an overlay larger than the base, which a tall watermark on a
      // landscape base would otherwise be (#4399). A narrow base at a low
      // scale rounds to 0, which sharp's resize rejects (#4856).
      const wmWidth = Math.max(1, Math.round((mainW * settings.scale) / 100));
      let wmImage = sharp(watermarkBuffer).resize({
        width: wmWidth,
        height: mainH,
        fit: "inside",
      });

      // Apply opacity via ensureAlpha + modulate
      if (settings.opacity < 100) {
        const wmBuf = await wmImage.ensureAlpha().toBuffer();
        const wmMeta = await sharp(wmBuf).metadata();
        const wmW = wmMeta.width ?? wmWidth;
        const wmH = wmMeta.height ?? wmWidth;
        // Create an opacity mask
        const opacityOverlay = await sharp({
          create: {
            width: wmW,
            height: wmH,
            channels: 4,
            background: { r: 0, g: 0, b: 0, alpha: settings.opacity / 100 },
          },
        })
          .png()
          .toBuffer();

        wmImage = sharp(wmBuf).composite([{ input: opacityOverlay, blend: "dest-in" }]);
      }

      const wmBuffer = await wmImage.toBuffer();
      const wmMeta = await sharp(wmBuffer).metadata();
      const wmW = wmMeta.width ?? wmWidth;
      const wmH = wmMeta.height ?? 0;

      // Calculate position
      const pad = 20;
      let top = 0;
      let left = 0;

      switch (settings.position) {
        case "top-left":
          top = pad;
          left = pad;
          break;
        case "top-right":
          top = pad;
          left = Math.max(0, mainW - wmW - pad);
          break;
        case "bottom-left":
          top = Math.max(0, mainH - wmH - pad);
          left = pad;
          break;
        case "bottom-right":
          top = Math.max(0, mainH - wmH - pad);
          left = Math.max(0, mainW - wmW - pad);
          break;
        default:
          top = Math.max(0, Math.round((mainH - wmH) / 2));
          left = Math.max(0, Math.round((mainW - wmW) / 2));
          break;
      }

      const outputFormat = await resolveOutputFormat(mainBuffer, filename);
      const placeWatermark = (page: Buffer) =>
        sharp(page).composite([{ input: wmBuffer, top, left }]);
      // A composite on a page stack lands on page 1 alone, so a multi-page TIFF
      // or an animated GIF goes page by page. Every page shares page 1's size,
      // so the watermark sized above fits each one (#5104).
      const result =
        (await runPerFrame(mainBuffer, outputFormat, (page) =>
          placeWatermark(page).png().toBuffer(),
        )) ??
        (await placeWatermark(mainBuffer)
          .toFormat(outputFormat.format, outputFormat.encoderOptions)
          .toBuffer());

      const jobId = randomUUID();
      const outputFilename = `${filename.replace(/\.[^.]+$/, "")}_watermarked.${outputFormat.extension}`;
      await putObject(`outputs/${jobId}/${outputFilename}`, result);

      return reply.send({
        jobId,
        downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(outputFilename)}`,
        originalSize: mainBuffer.length,
        processedSize: result.length,
      });
    } catch (rawErr) {
      if (rawErr instanceof InputValidationError) {
        return sendInputValidationError(reply, rawErr, "watermark-image", request.log);
      }
      // A page stack the tool can't keep, refused the way the factory routes
      // refuse it, so a rotated base and an unrotated one answer alike (#5133).
      if (isToolInputError(rawErr)) {
        const code = toolInputErrorCode(rawErr);
        return reply.status(400).send({ error: rawErr.message, ...(code && { code }) });
      }
      const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
      if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
      const tooLarge = imageSizeLimitError(err);
      if (tooLarge) return reply.status(400).send({ error: tooLarge.message });
      request.log?.warn({ err, toolId: "watermark-image" }, "Image watermarking failed");
      return reply.status(422).send({
        error: "Processing failed",
        details: stripInternalPaths(err instanceof Error ? err.message : "Image processing failed"),
      });
    }
  });
}
