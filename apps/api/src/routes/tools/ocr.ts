import { randomUUID } from "node:crypto";
import {
  extractText,
  getOcrRuntimeCapability,
  MAX_OCR_INPUT_DIMENSION,
  type OcrResult,
} from "@snapotter/ai";
import { getOptionalBundleForTool, TOOL_OPTIONAL_BUNDLE_MAP } from "@snapotter/shared";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";
import { enqueueToolJob, insertToolJobAlias } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../jobs/types.js";
import { NO_TEXT_DETECTED_WARNING } from "../../lib/empty-result-warnings.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { asInputErrorIfUndecodable } from "../../lib/image-error.js";
import { trackClientDisconnect } from "../../lib/ingress-disconnect.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import { deleteObject } from "../../lib/object-storage.js";
import {
  ocrIngressStatus,
  ocrRuntimeUnavailable,
  resolveOcrIngressSettings,
} from "../../lib/ocr-capability.js";
import { validateStagedOcrImage } from "../../lib/ocr-ingress-validation.js";
import {
  ocrUploadErrorMessage,
  ocrUploadErrorStatus,
  resolveOcrEncodedInputLimit,
} from "../../lib/ocr-limits.js";
import { extractTiffPages, tiffPageCount } from "../../lib/ocr-tiff-pages.js";
import { hasPersistedJobRow, settleUnenqueuedAlias } from "../../lib/upload-cleanup.js";
import { receiveUpload } from "../../lib/upload-stream.js";
import { inputHandlerFor } from "../../modality/input-handler.js";
import { requireToolAccess } from "../../permissions.js";
import { buildAsyncAcceptedPayload } from "../async-response.js";
import { registerToolProcessFn } from "../tool-factory.js";

const settingsSchema = z.object({
  quality: z.enum(["fast", "balanced", "best"]).optional(),
  language: z.enum(["auto", "en", "de", "fr", "es", "zh", "ja", "ko", "ar"]).default("auto"),
  enhance: z.boolean().optional(),
  // Backward compat: old "engine" param still accepted
  engine: z.enum(["tesseract", "paddleocr"]).optional(),
});

type OcrSettings = z.infer<typeof settingsSchema>;

function resolveWorkerQuality(settings: OcrSettings): "fast" | "balanced" | "best" {
  const quality =
    settings.quality ??
    (settings.engine ? (settings.engine === "tesseract" ? "fast" : "balanced") : undefined);
  if (quality) return quality;
  const capability = getOcrRuntimeCapability();
  return capability.available && capability.qualities.includes("best") ? "best" : "fast";
}

async function processOcrJob(
  input: Buffer,
  settingsValue: unknown,
  filename: string,
  ctx: {
    scratchDir: string;
    signal: AbortSignal;
    report: (percent: number, stage?: string) => void;
    log?: FastifyBaseLogger;
  },
) {
  const settings = settingsSchema.parse(settingsValue);
  const quality = resolveWorkerQuality(settings);
  if (quality !== "fast") {
    const capability = getOcrRuntimeCapability();
    if (!capability.available || !capability.qualities.includes(quality)) {
      throw ocrRuntimeUnavailable(quality, capability);
    }
  }

  ctx.signal.throwIfAborted();
  ctx.report(2, "Validating image");
  const maxPixels = env.MAX_OCR_INPUT_PIXELS > 0 ? env.MAX_OCR_INPUT_PIXELS : undefined;
  const prepared = await inputHandlerFor("image").prepare(input, filename, {
    scratchDir: ctx.scratchDir,
    maxDimension: MAX_OCR_INPUT_DIMENSION,
    maxPixels,
    signal: ctx.signal,
    log: ctx.log,
  });
  ctx.signal.throwIfAborted();
  ctx.report(10, "Preparing OCR");

  const ocrOptions = {
    quality,
    language: settings.language,
    enhance: settings.enhance ?? quality === "best",
    maxPixels: env.MAX_OCR_INPUT_PIXELS,
    signal: ctx.signal,
  };
  // autoOrient rewrites a rotated TIFF as its first page alone, so the pages
  // come from the upload whenever preparation kept it a TIFF. renderTiffPage
  // orients each page itself. Formats that preparation converted (DNG, which
  // sharp also reads as TIFF) stay on the prepared buffer.
  const pageCount = (await tiffPageCount(prepared.buffer)) > 0 ? await tiffPageCount(input) : 0;
  let result: OcrResult;
  if (pageCount > 1) {
    result = await extractTiffPages(input, pageCount, ocrOptions, ctx);
  } else {
    try {
      result = await extractText(prepared.buffer, ctx.scratchDir, ocrOptions, (percent, stage) =>
        ctx.report(10 + Math.max(0, Math.min(100, percent)) * 0.9, stage),
      );
    } catch (err) {
      throw await asInputErrorIfUndecodable(prepared.buffer, err);
    }
  }
  const base = prepared.filename.replace(/\.[^.]+$/, "");
  return {
    buffer: Buffer.from(result.text, "utf-8"),
    filename: `${base}_ocr.txt`,
    contentType: "text/plain",
    resultPayload: {
      ...result,
      ...(result.text.trim() === "" && { warning: NO_TEXT_DETECTED_WARNING }),
    },
  };
}

registerAiJobHandler("ocr", async (input, data, ctx) =>
  processOcrJob(input, data.settings, data.filename, ctx),
);

registerToolProcessFn({
  toolId: "ocr",
  settingsSchema,
  process: async (input, settings, filename, ctx) => {
    if (!ctx) throw new Error("OCR processing context is required");
    const result = await processOcrJob(input, settings, filename, ctx);
    return {
      buffer: result.buffer,
      filename: result.filename,
      contentType: result.contentType,
      resultPayload: result.resultPayload,
    };
  },
});

/**
 * OCR / text extraction route.
 * Accepts the long-running job immediately; the terminal SSE result contains
 * both extracted text metadata and the generated text artifact URL.
 */
export function registerOcr(app: FastifyInstance) {
  app.post("/api/v1/tools/image/ocr", async (request: FastifyRequest, reply: FastifyReply) => {
    const toolId = "ocr";
    const authUser = await requireToolAccess(request, reply, toolId);
    if (!authUser) return reply;
    const userId = authUser.id;
    const jobId = randomUUID();
    let filename = "image";
    let settingsRaw: string | null = null;
    let clientJobId: string | null = null;
    let clientJobIdRaw: string | null = null;
    let fileId: string | null = null;
    let saveModeRaw: string | null = null;
    let inputKey: string | null = null;
    let enqueued = false;
    let aliasStamped = false;
    const disconnect = trackClientDisconnect(request, reply);
    const discardUpload = (key: string) =>
      deleteObject(key).catch((err) => {
        request.log.warn?.({ err, jobId, key }, "Failed to delete rejected upload");
      });

    try {
      try {
        const parts = request.parts();
        for await (const part of parts) {
          if (part.type === "file") {
            if (inputKey) throw new Error("Only one image file may be uploaded");
            const upload = await receiveUpload(part, jobId, {
              maxBytes: resolveOcrEncodedInputLimit(env.MAX_UPLOAD_SIZE_MB),
            });
            inputKey = upload.key;
            filename = upload.filename;
          } else if (part.fieldname === "settings") {
            settingsRaw = part.value as string;
          } else if (part.fieldname === "clientJobId") {
            clientJobIdRaw = part.value as string;
          } else if (part.fieldname === "fileId") {
            fileId = part.value as string;
          } else if (part.fieldname === "saveMode") {
            saveModeRaw = part.value as string;
          }
        }
      } catch (err) {
        if (inputKey) await discardUpload(inputKey);
        const statusCode = ocrUploadErrorStatus(err);
        if (statusCode === 413) {
          const failure = multipartFailure(err);
          return reply.status(failure.status).send(failure.body);
        }
        return reply.status(statusCode).send({
          error: ocrUploadErrorMessage(statusCode),
          details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
        });
      }

      const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
      if (clientJobIdField === null) {
        if (inputKey) await discardUpload(inputKey);
        return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
      }
      clientJobId = clientJobIdField ?? null;

      // Stamp the client-facing alias before any pre-enqueue work (#892): a
      // cancel landing between parse and enqueueToolJob needs a durable pointer
      // to resolve. Insert-only; enqueueToolJob re-points it at enqueue (#886).
      if (clientJobId && clientJobId !== jobId) {
        try {
          aliasStamped =
            (await insertToolJobAlias({ jobId, clientJobId, userId, pool: "ai" })) !== false;
        } catch (err) {
          if (inputKey) await discardUpload(inputKey);
          throw err;
        }
      }

      const saveMode = parseSaveModeField(saveModeRaw);
      if (saveMode === null) {
        if (inputKey) await discardUpload(inputKey);
        return reply.status(400).send({ error: INVALID_SAVE_MODE_ERROR });
      }

      if (!inputKey) {
        return reply.status(400).send({ error: "No image file provided" });
      }

      let settings: OcrSettings;
      let requestedSettings: unknown;
      try {
        const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
        requestedSettings = parsed;
        const result = settingsSchema.safeParse(parsed);
        if (!result.success) {
          await discardUpload(inputKey);
          return reply.status(400).send({
            error: "Invalid settings",
            details: formatZodErrors(result.error.issues),
          });
        }
        settings = result.data;
      } catch {
        await discardUpload(inputKey);
        return reply.status(400).send({ error: "Settings must be valid JSON" });
      }

      const ocrResolution = resolveOcrIngressSettings(toolId, settings, { requestedSettings });
      if (!ocrResolution.ok) {
        await discardUpload(inputKey);
        const bundleId = TOOL_OPTIONAL_BUNDLE_MAP[toolId];
        const bundle = getOptionalBundleForTool(toolId);
        return reply.status(ocrIngressStatus(ocrResolution.code)).send({
          error:
            ocrResolution.code === "FEATURE_INCOMPATIBLE"
              ? "Feature incompatible"
              : "Feature not installed",
          code: ocrResolution.code,
          feature: bundleId,
          featureName: bundle?.name ?? toolId,
          estimatedSize: bundle?.estimatedSize ?? "unknown",
          requestedQuality: ocrResolution.requestedQuality,
          compatibilityReason: ocrResolution.reason,
          ...(ocrResolution.guidance && { guidance: ocrResolution.guidance }),
        });
      }
      settings = ocrResolution.settings as OcrSettings;
      const quality = settings.quality as "fast" | "balanced" | "best";

      // Refuse an image over the pixel cap here, before a jobs row exists.
      // The worker keeps the same check as defense in depth (#4425).
      const rejection = await validateStagedOcrImage({
        key: inputKey,
        maxPixels: env.MAX_OCR_INPUT_PIXELS,
        maxDimension: MAX_OCR_INPUT_DIMENSION,
        log: request.log,
      });
      if (rejection) {
        await discardUpload(inputKey);
        return reply.status(rejection.status).send(rejection.body);
      }

      if (disconnect.clientGone()) {
        await disconnect.settleAbandoned({
          jobId,
          clientJobId,
          uploadKeys: [inputKey],
          log: request.log,
        });
        aliasStamped = false;
        return;
      }

      enqueued = true;
      const { engine: _legacyEngine, ...normalizedSettings } = settings;
      const jobData: ToolJobData = {
        jobId,
        toolId,
        userId,
        pool: "ai",
        inputRefs: [inputKey],
        filename,
        settings: { ...normalizedSettings, quality },
        clientJobId: clientJobId ?? undefined,
        fileId: fileId ?? undefined,
        saveMode,
        kind: "ai-tool",
        analyticsDistinctId: request.headers["x-posthog-distinct-id"] as string | undefined,
      };
      try {
        await enqueueToolJob(jobData);
        clientJobId = jobData.clientJobId ?? null;
      } catch (err) {
        const jobPersisted = await hasPersistedJobRow(jobId, request.log);
        if (!jobPersisted) {
          enqueued = false;
        }
        if (disconnect.clientGone()) {
          await disconnect.settleAbandoned({
            jobId,
            clientJobId,
            uploadKeys: jobPersisted ? [] : [inputKey],
            log: request.log,
          });
          aliasStamped = false;
          return;
        }
        if (!jobPersisted) {
          await discardUpload(inputKey);
        }
        if ((err as { statusCode?: number } | null)?.statusCode === 429) {
          throw err;
        }
        request.log.error({ err, toolId, jobId }, "Failed to enqueue OCR");
        return reply.status(503).send({
          error: "Failed to queue OCR",
          details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
        });
      }

      if (await disconnect.armCancelAfterEnqueue(jobId, request.log)) {
        return;
      }

      return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
    } finally {
      disconnect.release();
      if (!enqueued && aliasStamped) {
        await settleUnenqueuedAlias(jobId, clientJobId, request.log);
      }
    }
  });
}
