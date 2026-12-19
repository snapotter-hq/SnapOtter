import { randomUUID } from "node:crypto";
import { removeBackground } from "@snapotter/ai";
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
import { blurBackground } from "../../lib/bg-effects.js";
import { clientDisconnectSignal, dropIfClientGone } from "../../lib/client-disconnect-signal.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { featureGateErrorFields, isToolInstalled } from "../../lib/feature-status.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { isDecoderUnavailable } from "../../lib/format-decoders.js";
import { asInputErrorIfUndecodable, withImageEncodeContext } from "../../lib/image-error.js";
import { prepareRouteImage } from "../../lib/image-input-prep.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import {
  getObjectBuffer,
  isStorageServiceFault,
  normalizeOperationalWriteError,
  normalizeS3ReadFault,
  putObject,
} from "../../lib/object-storage.js";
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
  intensity: z.number().int().min(1).max(100).default(50),
  feather: z.number().int().min(0).max(20).default(0),
  format: z.enum(["png", "webp"]).default("png"),
});

// -- AI job handler (runs inside the BullMQ worker) --
registerAiJobHandler("blur-background", async (input, data, ctx) => {
  const settings = settingsSchema.parse(data.settings);

  ctx.report(5, "Removing background");

  let subjectPng: Buffer;
  try {
    subjectPng = await removeBackground(
      input,
      ctx.scratchDir,
      { signal: ctx.signal, toolId: "blur-background" },
      (percent, stage) => {
        // Scale rembg progress into 5..80 range
        const scaled = 5 + Math.round(percent * 0.75);
        ctx.report(Math.min(scaled, 80), stage);
      },
    );
  } catch (err) {
    throw await asInputErrorIfUndecodable(input, err);
  }

  ctx.report(85, "Blurring background");

  return withImageEncodeContext<z.infer<typeof settingsSchema>>(
    "Background blur failed",
    (s) => s.format,
    async (inputBuffer, s, filename) => {
      // If feather > 0, soften the subject alpha edge before compositing. Read the
      // subject as raw RGBA plus a separately-blurred copy of its alpha and
      // overwrite the alpha bytes in place; joinChannel does not reliably re-tag the
      // merged channel as alpha.
      let compositeSubject = subjectPng;
      if (s.feather > 0) {
        const { data: rgba, info } = await sharp(subjectPng)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const { data: blurredAlpha } = await sharp(subjectPng)
          .extractChannel(3)
          .blur(s.feather)
          .raw()
          .toBuffer({ resolveWithObject: true });
        for (let p = 3, a = 0; p < rgba.length; p += 4, a++) {
          rgba[p] = blurredAlpha[a];
        }
        compositeSubject = await sharp(rgba, {
          raw: { width: info.width, height: info.height, channels: 4 },
        })
          .png()
          .toBuffer();
      }

      let blurred: Buffer;
      try {
        blurred = await blurBackground(inputBuffer, compositeSubject, s.intensity);
      } catch (err) {
        throw await asInputErrorIfUndecodable(inputBuffer, err);
      }

      // Encode in the requested output format
      const fmt = s.format;
      const base = filename.replace(/\.[^.]+$/, "");
      const outName = `${base}_blurbg.${fmt}`;
      const contentType = fmt === "webp" ? "image/webp" : "image/png";
      const result =
        fmt === "webp" ? await sharp(blurred).webp({ lossless: true }).toBuffer() : blurred; // blurBackground already returns PNG

      return {
        buffer: result,
        filename: outName,
        contentType,
      };
    },
  )(input, settings, data.filename, ctx);
});

export function registerBlurBackground(app: FastifyInstance) {
  app.post(
    "/api/v1/tools/image/blur-background",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "blur-background";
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

        if (!fileBuffer || fileBuffer.length === 0) {
          return reply.status(400).send({ error: "No image file provided" });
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
          if (dropIfClientGone(request, reply, rawErr, toolId)) return reply;
          const err = normalizeOperationalWriteError(rawErr);
          if (err instanceof InputValidationError) {
            return reply.status(400).send({ error: err.message });
          }
          if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
          if (!isToolInputError(err)) {
            request.log.error({ err, toolId }, "Input decoding failed");
          }
          return reply.status(422).send({
            error: "Processing failed",
            details: stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
          });
        }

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
    },
  );
}
