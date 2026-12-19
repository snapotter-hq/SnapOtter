import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upscale } from "@snapotter/ai";
import {
  getBundleForTool,
  hasServerErrorStatus,
  isToolInputError,
  TOOL_BUNDLE_MAP,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";
import { enqueueToolJob, insertToolJobAlias } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../jobs/types.js";
import { assertSingleFrameFor } from "../../lib/animated-image.js";
import { autoOrient } from "../../lib/auto-orient.js";
import { clientDisconnectSignal, dropIfClientGone } from "../../lib/client-disconnect-signal.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { featureGateErrorFields, isToolInstalled } from "../../lib/feature-status.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { isDecoderUnavailable } from "../../lib/format-decoders.js";
import { encodeJxl } from "../../lib/format-encoders.js";
import { encodeHeic } from "../../lib/heic-converter.js";
import {
  asInputErrorIfUndecodable,
  withAiImageEncodeContext,
  withImageEncodeContext,
} from "../../lib/image-error.js";
import { prepareRouteImage } from "../../lib/image-input-prep.js";
import { logger } from "../../lib/logger.js";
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
import { registerToolProcessFn, type ToolProcessCtx } from "../tool-factory.js";

const settingsSchema = z.object({
  scale: z.union([z.number(), z.string()]).transform(Number).default(2),
  model: z.string().default("auto"),
  faceEnhance: z.boolean().default(false),
  denoise: z.union([z.number(), z.string()]).transform(Number).default(0),
  format: z.string().default("auto"),
  quality: z.union([z.number(), z.string()]).transform(Number).default(95),
});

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

async function runUpscale(
  input: Buffer,
  rawSettings: unknown,
  filename: string,
  scratchDir: string,
  ctx?: ToolProcessCtx,
) {
  const settings = settingsSchema.parse(rawSettings);
  const scale = settings.scale;
  const model = settings.model;
  const faceEnhance = settings.faceEnhance;
  const denoise = settings.denoise;
  let format = settings.format;
  const outputQuality = settings.quality;

  if (format === "auto") {
    const detected = await resolveOutputFormat(input, filename);
    format = detected.format === "jpeg" ? "jpg" : detected.format;
  }
  await assertSingleFrameFor(input, format);

  const needsNodeConversion = ["heic", "heif", "avif", "jxl"].includes(format);
  const pythonFormat = needsNodeConversion ? "png" : format;

  let result: Awaited<ReturnType<typeof upscale>>;
  try {
    result = await upscale(
      input,
      scratchDir,
      {
        scale,
        model,
        faceEnhance,
        denoise,
        format: pythonFormat,
        quality: outputQuality,
        signal: ctx?.signal,
      },
      ctx ? (percent, stage) => ctx.report(percent, stage) : undefined,
    );
  } catch (err) {
    throw await asInputErrorIfUndecodable(input, err);
  }

  let outputBuffer = result.buffer;
  let finalFormat = result.format;
  if (needsNodeConversion) {
    if (format === "heic" || format === "heif") {
      outputBuffer = await encodeHeic(result.buffer, outputQuality);
      finalFormat = format;
    } else if (format === "jxl") {
      outputBuffer = await encodeJxl(result.buffer, outputQuality);
      finalFormat = "jxl";
    } else if (format === "avif") {
      outputBuffer = await sharp(result.buffer).avif({ quality: outputQuality }).toBuffer();
      finalFormat = "avif";
    }
  }

  const ext = EXT_MAP[finalFormat] || "png";
  const outputFilename = `${filename.replace(/\.[^.]+$/, "")}_${scale}x.${ext}`;

  return {
    buffer: outputBuffer,
    filename: outputFilename,
    contentType: CONTENT_TYPES[finalFormat] || "image/png",
    resultPayload: {
      width: result.width,
      height: result.height,
      method: result.method,
      ...(result.inputResizedTo ? { inputResizedTo: result.inputResizedTo } : {}),
    },
  };
}

// ── AI job handler (runs inside the BullMQ worker) ────────────────
registerAiJobHandler(
  "upscale",
  withAiImageEncodeContext<z.infer<typeof settingsSchema>>(
    "Image upscaling failed",
    (s) => String(s?.format ?? "auto"),
    async (input, data, ctx) => {
      return runUpscale(input, data.settings, data.filename, ctx.scratchDir, ctx);
    },
  ),
);

/**
 * AI image upscaling route.
 * Uses Real-ESRGAN when available, falls back to Lanczos.
 */
export function registerUpscale(app: FastifyInstance) {
  app.post("/api/v1/tools/image/upscale", async (request: FastifyRequest, reply: FastifyReply) => {
    const toolId = "upscale";
    const userId = getAuthUser(request)?.id ?? null;
    const jobId = randomUUID();
    let fileBuffer: Buffer | null = null;
    let filename = "image";
    let settingsRaw: string | null = null;
    let clientJobId: string | null = null;
    let clientJobIdRaw: string | null = null;
    let fileId: string | null = null;
    let saveModeRaw: string | null = null;
    let inputKey: string | null = null;

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === "file") {
          const upload = await receiveUpload(part, jobId);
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
      await discardUnenqueuedUploads(jobId, request.log);
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    let enqueued = false;
    let aliasStamped = false;
    try {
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

      if (!inputKey) {
        return reply.status(400).send({ error: "No image file provided" });
      }

      try {
        fileBuffer = await getObjectBuffer(inputKey);
      } catch (err) {
        if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
        throw err;
      }

      const validation = await validateImageBuffer(fileBuffer, filename);
      if (!validation.valid) {
        return reply.status(400).send({ error: `Invalid image: ${validation.reason}` });
      }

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

      try {
        const prepared = await prepareRouteImage(fileBuffer, filename, validation.format, {
          log: request.log,
          signal: clientDisconnectSignal(reply),
          rewriteFilenameToPng: true,
        });
        fileBuffer = prepared.buffer;
        filename = prepared.filename;
      } catch (rawErr) {
        if (dropIfClientGone(request, reply, rawErr, "upscale")) return reply;
        const err = normalizeOperationalWriteError(rawErr);
        if (err instanceof InputValidationError) {
          return reply.status(400).send({ error: err.message });
        }
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
        if (!isToolInputError(err)) {
          request.log.error({ err, toolId: "upscale" }, "Input decoding failed");
        }
        return reply.status(422).send({
          error: "Upscaling failed",
          details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
        });
      }

      // Write decoded input for the worker
      const decodedKey = `uploads/${jobId}/${filename}`;
      if (decodedKey !== inputKey) {
        await putObject(decodedKey, fileBuffer);
        inputKey = decodedKey;
      } else {
        await putObject(inputKey, fileBuffer);
      }

      enqueued = true;
      const jobData: ToolJobData = {
        jobId,
        toolId,
        userId,
        pool: "ai",
        inputRefs: [inputKey],
        filename,
        settings,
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

      return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
    } finally {
      if (!enqueued) {
        await discardUnenqueuedUploads(jobId, request.log);
        if (aliasStamped) {
          await settleUnenqueuedAlias(jobId, clientJobId, request.log);
        }
      }
    }
  });

  // Register in the pipeline/batch registry so this tool can be used
  // as a step in automation pipelines and batch runs.
  registerToolProcessFn({
    toolId: "upscale",
    settingsSchema,
    process: withImageEncodeContext<unknown>(
      "Image upscaling failed",
      (s) => String((s as z.infer<typeof settingsSchema>)?.format ?? "auto"),
      async (inputBuffer, settings, filename, ctx) => {
        const orientedBuffer = await autoOrient(inputBuffer);
        const scratchDir = ctx?.scratchDir ?? join(tmpdir(), "snapotter-scratch", randomUUID());
        const needsCleanup = !ctx?.scratchDir;
        if (needsCleanup) await mkdir(scratchDir, { recursive: true });
        try {
          return await runUpscale(orientedBuffer, settings, filename, scratchDir, ctx);
        } finally {
          if (needsCleanup) {
            await rm(scratchDir, { recursive: true, force: true }).catch((err) => {
              logger.error({ err, scratchDir }, "Failed to clean up upscale scratch directory");
            });
          }
        }
      },
    ),
  });
}
