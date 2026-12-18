import { randomUUID } from "node:crypto";
import { assertInpaintInputWithinPixelLimit, gpuMayBeAvailable, inpaint } from "@snapotter/ai";
import {
  FEATURE_BUNDLES,
  getBundleForTool,
  hasServerErrorStatus,
  isToolInputError,
  TOOL_BUNDLE_MAP,
  toolInputErrorCode,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { env } from "../../config.js";
import { enqueueToolJob, insertToolJobAlias } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../jobs/types.js";
import { assertSingleFrameFor } from "../../lib/animated-image.js";
import { clientDisconnectSignal, dropIfClientGone } from "../../lib/client-disconnect-signal.js";
import { stripInternalPaths } from "../../lib/errors.js";
import {
  featureGateErrorFields,
  isFeatureInstalled,
  isToolInstalled,
} from "../../lib/feature-status.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { createUniqueNamer } from "../../lib/filename.js";
import { isDecoderUnavailable } from "../../lib/format-decoders.js";
import { encodeJxl } from "../../lib/format-encoders.js";
import { encodeHeic } from "../../lib/heic-converter.js";
import { containerMemoryLimitBytes, hqCpuMemoryRefusal } from "../../lib/hq-memory-gate.js";
import { asInputErrorIfUndecodable, withAiImageEncodeContext } from "../../lib/image-error.js";
import { prepareRouteImage } from "../../lib/image-input-prep.js";
import { trackClientDisconnect } from "../../lib/ingress-disconnect.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import {
  getObjectBuffer,
  isStorageServiceFault,
  normalizeOperationalWriteError,
  normalizeS3ReadFault,
  putObject,
} from "../../lib/object-storage.js";
import { resolveOutputFormat } from "../../lib/output-format.js";
import {
  discardUnenqueuedUploads,
  hasPersistedJobRow,
  settleUnenqueuedAlias,
} from "../../lib/upload-cleanup.js";
import { receiveUpload } from "../../lib/upload-stream.js";
import { InputValidationError } from "../../modality/contract.js";
import { getAuthUser } from "../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../async-response.js";

const settingsSchema = z.object({
  format: z
    .enum(["auto", "png", "jpg", "jpeg", "webp", "tiff", "gif", "avif", "heic", "heif", "jxl"])
    .default("auto"),
  quality: z.number().int().min(1).max(100).default(95),
  // "fast" = LaMa (always available); "hq" = diffusion, gated behind inpaint-hq.
  qualityMode: z.enum(["fast", "hq"]).default("fast"),
});

const HQ_BUNDLE_ID = "inpaint-hq";

async function rejectOversizedInpaintInput(
  imageBuffer: Buffer,
  maskBuffer: Buffer,
  reply: FastifyReply,
): Promise<FastifyReply | null> {
  try {
    await assertInpaintInputWithinPixelLimit(imageBuffer, maskBuffer, env.MAX_INPAINT_INPUT_PIXELS);
  } catch (err) {
    if (!isToolInputError(err)) throw err;
    const code = toolInputErrorCode(err);
    return reply.status(400).send({
      error: err.message,
      ...(code ? { code } : {}),
    });
  }
  return null;
}

/**
 * Object eraser / inpainting route.
 * Accepts an image and a mask image, erases masked areas using LaMa.
 *
 * Enqueues with kind "ai-tool" and uses registerAiJobHandler for the
 * worker. The mask is passed as the second entry in inputRefs and read
 * via getObjectBuffer(data.inputRefs[1]) inside the handler.
 */
export function registerEraseObject(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/image/erase-object",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "erase-object";
      const userId = getAuthUser(request)?.id ?? null;
      const jobId = randomUUID();
      let imageBuffer: Buffer | null = null;
      let maskBuffer: Buffer | null = null;
      let filename = "image";
      let maskFilename = "mask.png";
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;
      let fileId: string | null = null;
      let saveModeRaw: string | null = null;
      let format = "png";
      let quality = 95;
      let qualityMode = "fast";
      let imageKey: string | null = null;
      let maskKey: string | null = null;
      // The web client always names the mask part mask.png.
      const uniqueName = createUniqueNamer();
      const disconnect = trackClientDisconnect(request, reply);
      let uploadsCleaned = false;
      let enqueued = false;
      let aliasStamped = false;

      try {
        try {
          const parts = request.parts();
          for await (const part of parts) {
            if (part.type === "file") {
              if (part.fieldname === "mask") {
                const upload = await receiveUpload(part, jobId, { uniqueName });
                maskKey = upload.key;
                maskFilename = upload.filename;
              } else {
                const upload = await receiveUpload(part, jobId, { uniqueName });
                imageKey = upload.key;
                filename = upload.filename;
              }
            } else if (part.fieldname === "clientJobId") {
              clientJobIdRaw = part.value as string;
            } else if (part.fieldname === "fileId") {
              fileId = part.value as string;
            } else if (part.fieldname === "saveMode") {
              saveModeRaw = part.value as string;
            } else if (part.fieldname === "format") {
              format = (part.value as string) || "png";
            } else if (part.fieldname === "quality") {
              quality = Number(part.value) || 95;
            } else if (part.fieldname === "qualityMode") {
              qualityMode = (part.value as string) || "fast";
            }
          }
        } catch (err) {
          await discardUnenqueuedUploads(jobId, request.log);
          uploadsCleaned = true;
          const failure = multipartFailure(err);
          return reply.status(failure.status).send(failure.body);
        }

        const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
        if (clientJobIdField === null) {
          return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
        }
        clientJobId = clientJobIdField ?? null;

        // Stamp the client-facing alias before any pre-enqueue work (#892): a
        // cancel landing between parse and enqueueToolJob needs a durable pointer
        // to resolve. Insert-only; enqueueToolJob re-points it at enqueue (#886).
        if (clientJobId && clientJobId !== jobId) {
          aliasStamped =
            (await insertToolJobAlias({ jobId, clientJobId, userId, pool: "ai" })) !== false;
        }

        const saveMode = parseSaveModeField(saveModeRaw);
        if (saveMode === null) {
          return reply.status(400).send({ error: INVALID_SAVE_MODE_ERROR });
        }

        if (!imageKey) {
          return reply.status(400).send({ error: "No image file provided" });
        }
        if (!maskKey) {
          return reply.status(400).send({
            error: "No mask image provided. Upload a mask as a second file with fieldname 'mask'",
          });
        }
        const uploadedImageKey = imageKey;

        if (disconnect.clientGone()) {
          await disconnect.settleAbandoned({
            jobId,
            clientJobId,
            uploadKeys: [uploadedImageKey, maskKey],
            log: request.log,
          });
          uploadsCleaned = true;
          return;
        }

        try {
          imageBuffer = await getObjectBuffer(imageKey);
          maskBuffer = await getObjectBuffer(maskKey);
        } catch (err) {
          if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
          throw err;
        }

        const imageValidation = await validateImageBuffer(imageBuffer, filename);
        if (!imageValidation.valid) {
          return reply.status(400).send({ error: `Invalid image: ${imageValidation.reason}` });
        }
        const maskValidation = await validateImageBuffer(maskBuffer, maskFilename);
        if (!maskValidation.valid) {
          return reply.status(400).send({ error: `Invalid mask: ${maskValidation.reason}` });
        }

        // Validate format, quality, and quality mode via Zod
        const settingsResult = settingsSchema.safeParse({ format, quality, qualityMode });
        if (!settingsResult.success) {
          return reply.status(400).send({
            error: "Invalid settings",
            details: settingsResult.error.issues
              .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
              .join("; "),
          });
        }
        format = settingsResult.data.format;
        quality = settingsResult.data.quality;
        qualityMode = settingsResult.data.qualityMode;

        if (!isToolInstalled(toolId)) {
          const bundle = getBundleForTool(toolId);
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: TOOL_BUNDLE_MAP[toolId],
            featureName: bundle?.name ?? toolId,
            estimatedSize: bundle?.estimatedSize ?? "unknown",
            ...featureGateErrorFields(TOOL_BUNDLE_MAP[toolId]),
          });
        }

        // High-Quality mode needs the optional diffusion bundle on top of the base
        // (LaMa) bundle already checked above. Fail loud with the standard install
        // contract; never silently downgrade HQ to the fast path.
        if (qualityMode === "hq" && !isFeatureInstalled(HQ_BUNDLE_ID)) {
          const hqBundle = FEATURE_BUNDLES[HQ_BUNDLE_ID];
          return reply.status(409).send({
            error: "Feature not installed",
            code: "FEATURE_NOT_INSTALLED",
            feature: HQ_BUNDLE_ID,
            featureName: hqBundle?.name ?? "High-Quality Inpainting",
            estimatedSize: hqBundle?.estimatedSize ?? "unknown",
            ...featureGateErrorFields(HQ_BUNDLE_ID),
          });
        }

        // Refuse HQ up front on CPU hosts whose cgroup limit cannot fit SD1.5
        // inference; the alternative is an OOM-killed dispatcher ~40s in and a
        // "try a smaller image" hint that cannot help (#670).
        if (qualityMode === "hq") {
          const refusal = hqCpuMemoryRefusal(
            gpuMayBeAvailable("torch"),
            containerMemoryLimitBytes(),
          );
          if (refusal) {
            return reply
              .status(422)
              .send({ error: "Not enough memory for HQ mode", details: refusal });
          }
        }

        if (format === "auto") {
          const detected = await resolveOutputFormat(imageBuffer, filename);
          format = detected.format === "jpeg" ? "jpg" : detected.format;
          // detected.quality is undefined for PNG, whose encode path below never
          // reads it anyway; keep the stored setting a plain number.
          quality = detected.quality ?? quality;
        }

        // Refuse an over-limit upload before the decoders touch it (#6431).
        const preRejected = await rejectOversizedInpaintInput(imageBuffer, maskBuffer, reply);
        if (preRejected) return preRejected;

        const maxPixels =
          env.MAX_INPAINT_INPUT_PIXELS > 0 ? env.MAX_INPAINT_INPUT_PIXELS : undefined;
        try {
          const preparedImage = await prepareRouteImage(
            imageBuffer,
            filename,
            imageValidation.format,
            {
              log: request.log,
              signal: clientDisconnectSignal(reply),
              rewriteFilenameToPng: true,
              maxPixels,
            },
          );
          imageBuffer = preparedImage.buffer;
          filename = preparedImage.filename;

          // The mask goes through the same CLI-decoded and SVG formats the main
          // image does. Without this, a HEIC/RAW/SVG/etc. mask reaches the
          // unguarded sharp() calls inside inpaint() and fails with a generic,
          // misclassified error instead of the clear message the image gets.
          const preparedMask = await prepareRouteImage(
            maskBuffer,
            maskFilename,
            maskValidation.format,
            {
              log: request.log,
              signal: clientDisconnectSignal(reply),
              maxPixels,
            },
          );
          maskBuffer = preparedMask.buffer;
        } catch (rawErr) {
          if (dropIfClientGone(request, reply, rawErr, "erase-object")) return reply;
          const err = normalizeOperationalWriteError(rawErr);
          if (err instanceof InputValidationError) {
            return reply.status(400).send({ error: err.message });
          }
          if (isToolInputError(err) && toolInputErrorCode(err) === "IMAGE_TOO_LARGE") {
            return reply.status(400).send({ error: err.message, code: "IMAGE_TOO_LARGE" });
          }
          if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
          if (!isToolInputError(err)) {
            request.log.error({ err, toolId: "erase-object" }, "Input decoding failed");
          }
          return reply.status(422).send({
            error: "Object erasing failed",
            details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
          });
        }

        // Check the prepared dimensions too: SVG rasterization or orientation
        // can change the pixel count the sidecar would receive.
        const preparedRejected = await rejectOversizedInpaintInput(imageBuffer, maskBuffer, reply);
        if (preparedRejected) return preparedRejected;

        if (disconnect.clientGone()) {
          await disconnect.settleAbandoned({
            jobId,
            clientJobId,
            uploadKeys: [uploadedImageKey, imageKey, maskKey],
            log: request.log,
          });
          uploadsCleaned = true;
          return;
        }

        // Write decoded image for the worker
        const decodedKey = `uploads/${jobId}/${filename}`;
        if (decodedKey !== imageKey) {
          await putObject(decodedKey, imageBuffer);
          imageKey = decodedKey;
        } else {
          await putObject(imageKey, imageBuffer);
        }
        await putObject(maskKey, maskBuffer);

        if (disconnect.clientGone()) {
          await disconnect.settleAbandoned({
            jobId,
            clientJobId,
            uploadKeys: [uploadedImageKey, imageKey, maskKey],
            log: request.log,
          });
          uploadsCleaned = true;
          return;
        }

        // Enqueue with both image and mask as inputRefs; the worker handler
        // reads them via getObjectBuffer.
        enqueued = true;
        const jobData: ToolJobData = {
          jobId,
          toolId,
          userId,
          pool: "ai",
          inputRefs: [imageKey, maskKey],
          filename,
          settings: { format, quality, qualityMode },
          clientJobId: clientJobId ?? undefined,
          fileId: fileId ?? undefined,
          saveMode,
          kind: "ai-tool",
        };
        try {
          await enqueueToolJob(jobData);
          clientJobId = jobData.clientJobId ?? null;
        } catch (err) {
          if (!(await hasPersistedJobRow(jobId, request.log))) enqueued = false;
          throw err;
        }

        if (await disconnect.armCancelAfterEnqueue(jobId, request.log)) {
          return;
        }

        return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
      } finally {
        disconnect.release();
        if (!enqueued && !uploadsCleaned) {
          await discardUnenqueuedUploads(jobId, request.log);
          if (aliasStamped) {
            await settleUnenqueuedAlias(jobId, clientJobId, request.log);
          }
        }
      }
    },
  );
}

// ── AI job handler (separate import for the worker) ───────────────
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";

registerAiJobHandler(
  "erase-object",
  withAiImageEncodeContext<z.infer<typeof settingsSchema>>(
    "Object erasing failed",
    (s) => s?.format ?? "auto",
    async (input, data, ctx) => {
      const settings = settingsSchema.parse(data.settings);
      // The route has already resolved "auto" to the input's own format.
      await assertSingleFrameFor(input, settings.format);

      // Second inputRef is the mask
      let maskBuffer: Buffer;
      try {
        maskBuffer = await getObjectBuffer(data.inputRefs[1]);
      } catch (err) {
        if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
        throw err;
      }
      const format = settings.format;
      const quality = settings.quality;

      await assertInpaintInputWithinPixelLimit(input, maskBuffer, env.MAX_INPAINT_INPUT_PIXELS);

      let resultBuffer: Buffer;
      try {
        resultBuffer = await inpaint(
          input,
          maskBuffer,
          ctx.scratchDir,
          (percent, stage) => ctx.report(percent, stage),
          settings.qualityMode,
          { signal: ctx.signal, maxPixels: env.MAX_INPAINT_INPUT_PIXELS },
        );
      } catch (err) {
        const classifiedInput = await asInputErrorIfUndecodable(input, err);
        if (isToolInputError(classifiedInput) || isDecoderUnavailable(classifiedInput)) {
          throw classifiedInput;
        }
        throw await asInputErrorIfUndecodable(maskBuffer, err);
      }

      // Convert to requested output format
      const needsNodeConversion = ["heic", "heif", "avif", "jxl"].includes(format);
      let outputBuffer: Buffer;
      let finalFormat = format;

      if (needsNodeConversion) {
        if (format === "heic" || format === "heif") {
          outputBuffer = await encodeHeic(resultBuffer, quality);
          finalFormat = format;
        } else if (format === "jxl") {
          outputBuffer = await encodeJxl(resultBuffer, quality);
          finalFormat = "jxl";
        } else {
          outputBuffer = await sharp(resultBuffer).avif({ quality }).toBuffer();
          finalFormat = "avif";
        }
      } else if (format === "jpg" || format === "jpeg") {
        outputBuffer = await sharp(resultBuffer).jpeg({ quality }).toBuffer();
        finalFormat = "jpg";
      } else if (format === "webp") {
        outputBuffer = await sharp(resultBuffer).webp({ quality }).toBuffer();
        finalFormat = "webp";
      } else if (format === "tiff") {
        outputBuffer = await sharp(resultBuffer).tiff({ quality }).toBuffer();
        finalFormat = "tiff";
      } else if (format === "gif") {
        outputBuffer = await sharp(resultBuffer).gif().toBuffer();
        finalFormat = "gif";
      } else {
        outputBuffer = resultBuffer;
        finalFormat = "png";
      }

      const EXT_MAP: Record<string, string> = {
        jpeg: "jpg",
        jpg: "jpg",
        png: "png",
        webp: "webp",
        tiff: "tiff",
        gif: "gif",
        avif: "avif",
        heic: "heic",
        heif: "heif",
        jxl: "jxl",
      };
      const ext = EXT_MAP[finalFormat] || "png";
      const outputFilename = `${data.filename.replace(/\.[^.]+$/, "")}_erased.${ext}`;

      const CONTENT_TYPES: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        tiff: "image/tiff",
        gif: "image/gif",
        avif: "image/avif",
        heic: "image/heic",
        heif: "image/heif",
        jxl: "image/jxl",
      };

      return {
        buffer: outputBuffer,
        filename: outputFilename,
        contentType: CONTENT_TYPES[finalFormat] || "image/png",
      };
    },
  ),
);
