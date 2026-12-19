import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALT_TEXT_LENGTHS, ALT_TEXT_STYLES, altText } from "@snapotter/ai";
import {
  getBundleForTool,
  hasServerErrorStatus,
  isToolInputError,
  TOOL_BUNDLE_MAP,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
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
import { autoOrient } from "../../lib/auto-orient.js";
import { clientDisconnectSignal, dropIfClientGone } from "../../lib/client-disconnect-signal.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { featureGateErrorFields, isToolInstalled } from "../../lib/feature-status.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { isDecoderUnavailable } from "../../lib/format-decoders.js";
import {
  asInputErrorIfUndecodable,
  withAiImageEncodeContext,
  withImageEncodeContext,
} from "../../lib/image-error.js";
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
import { registerToolProcessFn } from "../tool-factory.js";

export const altTextSettingsSchema = z.object({
  length: z.enum(ALT_TEXT_LENGTHS).default("short"),
  style: z.enum(ALT_TEXT_STYLES).default("neutral"),
});

type AltTextSettings = z.infer<typeof altTextSettingsSchema>;

async function buildAltTextResult(
  input: Buffer,
  filename: string,
  run: (buffer: Buffer, scratchDir: string) => Promise<Awaited<ReturnType<typeof altText>>>,
  scratchDir: string,
) {
  let result: Awaited<ReturnType<typeof altText>>;
  try {
    result = await run(input, scratchDir);
  } catch (err) {
    throw await asInputErrorIfUndecodable(input, err);
  }

  const base = filename.replace(/\.[^.]+$/, "");
  return {
    buffer: Buffer.from(`${result.caption}\n`, "utf8"),
    filename: `${base}_alt_text.txt`,
    contentType: "text/plain",
    resultPayload: {
      caption: result.caption,
      length: result.length,
      style: result.style,
      truncated: result.truncated,
      model: "blip-image-captioning-base",
    },
  };
}

// ── AI job handler (runs inside the BullMQ worker) ────────────────
registerAiJobHandler(
  "alt-text",
  withAiImageEncodeContext<AltTextSettings>(
    "Alt text generation failed",
    (settings) => `caption-${settings?.length ?? "short"}`,
    async (input, data, ctx) => {
      const settings = altTextSettingsSchema.parse(data.settings);
      return buildAltTextResult(
        input,
        data.filename,
        (buffer, scratchDir) =>
          altText(buffer, scratchDir, { ...settings, signal: ctx.signal }, (percent, stage) =>
            ctx.report(percent, stage),
          ),
        ctx.scratchDir,
      );
    },
  ),
);

/**
 * AI alt text route.
 * Describes an image with Salesforce BLIP and returns a plain-text caption
 * sized for an `alt` attribute.
 */
export function registerAltText(app: FastifyInstance) {
  app.post("/api/v1/tools/image/alt-text", async (request: FastifyRequest, reply: FastifyReply) => {
    const toolId = "alt-text";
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

      let settings: AltTextSettings;
      try {
        const parsed = settingsRaw ? JSON.parse(settingsRaw) : {};
        const result = altTextSettingsSchema.safeParse(parsed);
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
        if (dropIfClientGone(request, reply, rawErr, "alt-text")) return reply;
        const err = normalizeOperationalWriteError(rawErr);
        if (err instanceof InputValidationError) {
          return reply.status(400).send({ error: err.message });
        }
        if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err;
        if (!isToolInputError(err)) {
          request.log.error({ err, toolId }, "Input decoding failed");
        }
        return reply.status(422).send({
          error: "Alt text generation failed",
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
  });

  // Register in the pipeline/batch registry
  registerToolProcessFn({
    toolId: "alt-text",
    settingsSchema: altTextSettingsSchema,
    process: withImageEncodeContext(
      "Alt text generation failed",
      (settings) => `caption-${(settings as AltTextSettings)?.length ?? "short"}`,
      async (inputBuffer, settings, filename, ctx) => {
        const parsed = altTextSettingsSchema.parse(settings);
        const orientedBuffer = await autoOrient(inputBuffer);
        const scratchDir = ctx?.scratchDir ?? join(tmpdir(), "snapotter-scratch", randomUUID());
        const needsCleanup = !ctx?.scratchDir;
        if (needsCleanup) await mkdir(scratchDir, { recursive: true });
        try {
          return await buildAltTextResult(
            orientedBuffer,
            filename,
            (buffer, dir) =>
              altText(
                buffer,
                dir,
                { ...parsed, signal: ctx?.signal },
                ctx ? (percent, stage) => ctx.report(percent, stage) : undefined,
              ),
            scratchDir,
          );
        } finally {
          if (needsCleanup) await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
        }
      },
    ),
  });
}
