import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { hasServerErrorStatus } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { sendInputValidationError } from "../../lib/engine-unavailable.js";
import { stripInternalPaths } from "../../lib/errors.js";
import { sanitizeFilename } from "../../lib/filename.js";
import { asDecoderOutOfMemory, isDecoderUnavailable } from "../../lib/format-decoders.js";
import { imageSizeLimitError } from "../../lib/image-error.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { normalizeOperationalWriteError, putObject } from "../../lib/object-storage.js";
import { InputValidationError } from "../../modality/contract.js";
import { inputHandlerFor } from "../../modality/input-handler.js";

/**
 * Compare two images: compute a pixel-level diff and similarity score.
 */
export function registerCompare(app: FastifyInstance) {
  app.post("/api/v1/tools/image/compare", async (request, reply) => {
    let bufferA: Buffer | null = null;
    let bufferB: Buffer | null = null;
    let filenameA = "first.png";
    let filenameB = "second.png";

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "file") {
          const chunks: Buffer[] = [];
          for await (const chunk of part.file) {
            chunks.push(chunk);
          }
          const buf = Buffer.concat(chunks);
          if (!bufferA) {
            bufferA = buf;
            filenameA = sanitizeFilename(part.filename ?? filenameA);
          } else {
            bufferB = buf;
            filenameB = sanitizeFilename(part.filename ?? filenameB);
          }
        }
      }
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!bufferA || !bufferB) {
      return reply.status(400).send({ error: "Two image files are required for comparison" });
    }

    try {
      const imageHandler = inputHandlerFor("image");
      // Attribute validation failures to the specific upload: with two
      // inputs, a bare "Invalid image: ..." does not tell the user which of
      // their files was rejected. Restores the route's pre-migration
      // "Invalid first/second image: ..." message contract.
      const prepareInput = async (buffer: Buffer, filename: string, which: string) => {
        try {
          return (
            await imageHandler.prepare(buffer, filename, {
              scratchDir: tmpdir(),
              log: request.log,
            })
          ).buffer;
        } catch (err) {
          if (err instanceof InputValidationError && err.statusCode < 500) {
            const message = err.message.startsWith("Invalid image")
              ? err.message.replace("Invalid image", `Invalid ${which} image`)
              : `${err.message} (${which} image)`;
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
      };
      bufferA = await prepareInput(bufferA, filenameA, "first");
      bufferB = await prepareInput(bufferB, filenameB, "second");

      // Normalize both to same size for comparison
      const metaA = await sharp(bufferA).metadata();
      const metaB = await sharp(bufferB).metadata();
      const w = Math.max(metaA.width ?? 100, metaB.width ?? 100);
      const h = Math.max(metaA.height ?? 100, metaB.height ?? 100);

      const rawA = await sharp(bufferA)
        .resize(w, h, { fit: "fill" })
        .ensureAlpha()
        .raw()
        .toBuffer();
      const rawB = await sharp(bufferB)
        .resize(w, h, { fit: "fill" })
        .ensureAlpha()
        .raw()
        .toBuffer();

      // Compute pixel diff
      const diffPixels = Buffer.alloc(w * h * 4);
      let totalDiff = 0;
      const pixelCount = w * h;

      for (let i = 0; i < rawA.length; i += 4) {
        const dr = Math.abs(rawA[i] - rawB[i]);
        const dg = Math.abs(rawA[i + 1] - rawB[i + 1]);
        const db = Math.abs(rawA[i + 2] - rawB[i + 2]);
        const pixelDiff = (dr + dg + db) / 3;
        totalDiff += pixelDiff;

        // Red tint for differences, transparent for identical
        if (pixelDiff > 10) {
          diffPixels[i] = 255; // R
          diffPixels[i + 1] = 0; // G
          diffPixels[i + 2] = 0; // B
          diffPixels[i + 3] = Math.min(255, Math.round(pixelDiff * 3)); // A
        } else {
          // Slightly show original
          diffPixels[i] = rawA[i];
          diffPixels[i + 1] = rawA[i + 1];
          diffPixels[i + 2] = rawA[i + 2];
          diffPixels[i + 3] = 128;
        }
      }

      const similarity = Math.max(0, 100 - (totalDiff / (pixelCount * 255)) * 100);

      const diffBuffer = await sharp(diffPixels, {
        raw: { width: w, height: h, channels: 4 },
      })
        .png()
        .toBuffer();

      const jobId = randomUUID();
      const diffFilename = "diff.png";
      await putObject(`outputs/${jobId}/${diffFilename}`, diffBuffer);

      return reply.send({
        jobId,
        similarity: Math.round(similarity * 100) / 100,
        dimensions: { width: w, height: h },
        downloadUrl: `/api/v1/download/${jobId}/${diffFilename}`,
        originalSize: bufferA.length + bufferB.length,
        processedSize: diffBuffer.length,
      });
    } catch (rawErr) {
      if (rawErr instanceof InputValidationError) {
        return sendInputValidationError(reply, rawErr, "compare", request.log);
      }
      const err = normalizeOperationalWriteError(asDecoderOutOfMemory(rawErr));
      if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
      const tooLarge = imageSizeLimitError(err);
      if (tooLarge) return reply.status(400).send({ error: tooLarge.message });
      request.log?.warn({ err, toolId: "compare" }, "Comparison failed");
      return reply.status(422).send({
        error: "Comparison failed",
        details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
      });
    }
  });
}
