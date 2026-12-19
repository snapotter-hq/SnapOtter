import { randomUUID } from "node:crypto";
import { hasServerErrorStatus } from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { asDecoderOutOfMemory, isDecoderUnavailable } from "../../lib/format-decoders.js";
import { normalizeOperationalWriteError, putObject } from "../../lib/object-storage.js";

export const settingsSchema = z.object({
  // No length cap: each symbology has its own capacity, and bwip-js already
  // rejects text its format cannot hold with a 400 naming the reason (#4406).
  text: z.string().min(1),
  type: z.enum(["code128", "ean13", "upca", "code39", "itf14", "datamatrix"]).default("code128"),
  scale: z.number().int().min(1).max(8).default(3),
  includeText: z.boolean().default(true),
});

/**
 * Barcode generator - custom route (not factory) since it generates
 * images from text input, not from uploaded files.
 * Mirrors qr-generate.ts exactly in route shape.
 */
export function registerBarcodeGenerate(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/image/barcode-generate",
    async (request: FastifyRequest, reply: FastifyReply) => {
      let body: unknown;
      try {
        body = request.body;
      } catch {
        return reply.status(400).send({ error: "Invalid request body" });
      }

      const result = settingsSchema.safeParse(body);
      if (!result.success) {
        return reply.status(400).send({
          error: "Invalid settings",
          details: formatZodErrors(result.error.issues),
        });
      }

      const settings = result.data;

      try {
        const { default: bwipjs } = await import("bwip-js/node");
        const buffer = await bwipjs.toBuffer({
          bcid: settings.type,
          text: settings.text,
          scale: settings.scale,
          includetext: settings.includeText,
        });

        const jobId = randomUUID();
        const filename = "barcode.png";
        await putObject(`outputs/${jobId}/${filename}`, buffer);

        return reply.send({
          jobId,
          downloadUrl: `/api/v1/download/${jobId}/${filename}`,
          originalSize: 0,
          processedSize: buffer.length,
        });
      } catch (err) {
        const normalized = normalizeOperationalWriteError(asDecoderOutOfMemory(err));
        if (isDecoderUnavailable(normalized) || hasServerErrorStatus(normalized)) throw normalized;
        const msg = stripInternalPaths(
          normalized instanceof Error ? normalized.message.split("\n")[0] : "Unknown error",
        );
        return reply.status(400).send({
          error: `Invalid text for this barcode type: ${msg}`,
        });
      }
    },
  );
}
