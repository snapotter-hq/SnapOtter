import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type EditDocument,
  editDocumentSchema,
  redactEditDocumentSecrets,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import type { z } from "zod";
import { env } from "../../../config.js";
import { enqueueToolJob, insertToolJobAlias } from "../../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
} from "../../../jobs/types.js";
import { stripInternalPaths } from "../../../lib/errors.js";
import { multipartFailure } from "../../../lib/multipart-parts.js";
import { deleteObject, putObject } from "../../../lib/object-storage.js";
import { editSecrets, limitViolation, resolveAssets } from "../../../lib/pdf-editor/apply-plan.js";
import {
  createSession,
  getSession,
  listAssets,
  opsKey,
  type PdfEditorSessionMeta,
  sourceKey,
  touchSession,
} from "../../../lib/pdf-editor/session-store.js";
import { hasPersistedJobRow, settleUnenqueuedAlias } from "../../../lib/upload-cleanup.js";
import { InputValidationError } from "../../../modality/contract.js";
import { getAuthUser } from "../../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../../async-response.js";
import {
  discardSession,
  displayName,
  prepareSource,
  readSourceMultipart,
  type SourceUpload,
} from "./session.js";
import {
  type applySettingsSchema,
  awaitJob,
  BASE,
  notFound,
  sendInputError,
  TOOL_ID,
  todayUtc,
  userIdOf,
} from "./shared.js";

export function registerSaveRoute(app: FastifyInstance) {
  app.post(BASE, async (request, reply) => {
    const userId = userIdOf(request);
    const jobId = randomUUID();
    const throwawayId = randomUUID();
    let upload: SourceUpload;
    try {
      upload = await readSourceMultipart(request, throwawayId);
    } catch (err) {
      await discardSession(request, throwawayId);
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }
    const ephemeral = upload.filename !== null;
    let enqueued = false;
    let aliasStamped = false;
    let clientJobId: string | null = null;
    // A throwaway session lives exactly as long as the request unless the
    // save outlives the sync window; the worker then deletes it on success.
    let keepThrowaway = false;
    let opsStoredAt: string | null = null;
    const scratch = await mkdtemp(join(tmpdir(), "edit-pdf-"));
    try {
      const fields = upload.fields;
      const clientJobIdField = parseClientJobIdField(fields.get("clientJobId") ?? null);
      if (clientJobIdField === null) {
        return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
      }
      clientJobId = clientJobIdField ?? null;
      if (clientJobId && clientJobId !== jobId) {
        aliasStamped =
          (await insertToolJobAlias({ jobId, clientJobId, userId, pool: "docs" })) !== false;
      }
      const saveMode = parseSaveModeField(fields.get("saveMode") ?? null);
      if (saveMode === null) return reply.status(400).send({ error: INVALID_SAVE_MODE_ERROR });

      const sessionIdField = fields.get("sessionId") ?? null;
      if (!ephemeral && !sessionIdField) {
        return reply.status(400).send({ error: "No PDF file provided", code: "NO_SOURCE" });
      }

      if (upload.opsTooLarge) {
        return reply.status(413).send({
          error: `The edit document is over the ${env.PDF_EDITOR_MAX_OPS_MB} MB limit`,
          code: "OPS_TOO_LARGE",
        });
      }
      const rawOps = fields.get("ops");
      if (!rawOps) return reply.status(400).send({ error: "No ops provided", code: "INVALID_OPS" });
      let ops: EditDocument;
      try {
        const parsed = editDocumentSchema.safeParse(JSON.parse(rawOps));
        if (!parsed.success) {
          return reply.status(400).send({
            error: "Invalid ops",
            code: "INVALID_OPS",
            details: parsed.error.issues
              .slice(0, 5)
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; "),
          });
        }
        ops = parsed.data;
      } catch (err) {
        return reply.status(400).send({
          error: "Invalid ops",
          code: "INVALID_OPS",
          details: stripInternalPaths(err instanceof Error ? err.message : String(err)),
        });
      }
      const overLimit = limitViolation(ops, {
        maxPages: env.PDF_EDITOR_MAX_PAGES,
        maxObjects: env.PDF_EDITOR_MAX_OBJECTS,
      });
      if (overLimit) return reply.status(413).send(overLimit);

      let meta: PdfEditorSessionMeta | null;
      if (ephemeral) {
        try {
          const prepared = await prepareSource(
            throwawayId,
            scratch,
            fields.get("password") ?? null,
            request,
          );
          await createSession({
            sessionId: throwawayId,
            userId,
            filename: displayName(upload.filename),
            fileId: null,
            pageCount: prepared.pageCount,
            encrypted: prepared.encrypted,
          });
        } catch (err) {
          if (err instanceof InputValidationError) return sendInputError(request, reply, err);
          throw err;
        }
        meta = await getSession(throwawayId, userId);
      } else {
        meta = await getSession(sessionIdField ?? "", userId);
        if (meta) await touchSession(meta.sessionId);
      }
      if (!meta) return notFound(reply);

      const assets = resolveAssets(ops, await listAssets(meta.sessionId));
      if (!assets.ok) {
        return reply.status(400).send({
          error: `Asset ${assets.assetId} is not uploaded to this session as ${assets.use === "pdf" ? "a" : "an"} ${assets.use}`,
          code: "ASSET_MISSING",
        });
      }

      const fileId = fields.get("fileId") ?? null;
      const redacted = redactEditDocumentSecrets(ops);
      const storedOps = opsKey(meta.sessionId, jobId);
      await putObject(storedOps, Buffer.from(JSON.stringify(redacted), "utf8"));
      opsStoredAt = storedOps;
      const settings: z.infer<typeof applySettingsSchema> = {
        mode: "apply",
        sessionId: meta.sessionId,
        opsKey: storedOps,
        secrets: editSecrets(ops),
        assets: assets.assets,
        author: getAuthUser(request)?.username ?? "",
        date: todayUtc(),
        ephemeral,
      };
      enqueued = true;
      const jobData: ToolJobData = {
        jobId,
        toolId: TOOL_ID,
        userId,
        pool: "docs",
        inputRefs: [sourceKey(meta.sessionId)],
        filename: meta.filename,
        settings,
        // Passwords ride only in the BullMQ payload the worker reads, never the row.
        dbSettings: {
          mode: "apply",
          sessionId: meta.sessionId,
          ephemeral,
          pages: ops.pages.length,
          objects: ops.objects.length,
          export: redacted.export,
        },
        // The save deletes its certificate and throwaway session whatever
        // happens, so a retry would only fail on inputs that are gone.
        maxAttempts: 1,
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

      const outcome = await awaitJob(request, reply, jobId);
      if (outcome.kind === "failed") return outcome.reply;
      if (outcome.kind === "queued") {
        keepThrowaway = true;
        return reply.status(202).send(buildAsyncAcceptedPayload(jobId, clientJobId));
      }
      const result = outcome.result;
      return reply.send({
        jobId,
        downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(result.filename)}`,
        previewUrl: result.previewRef
          ? `/api/v1/download/${jobId}/${result.previewRef.split("/").pop()}`
          : undefined,
        originalSize: result.originalSize,
        processedSize: result.processedSize,
        savedFileId: result.savedFileId,
        ...(result.autoSaveError && { autoSaveError: result.autoSaveError }),
        ...result.resultPayload,
      });
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
      if (ephemeral && !keepThrowaway) await discardSession(request, throwawayId);
      if (!enqueued && opsStoredAt) {
        await deleteObject(opsStoredAt).catch((err) => {
          request.log.warn({ err, jobId }, "unqueued PDF editor ops cleanup failed");
        });
      }
      if (!enqueued && aliasStamped) {
        await settleUnenqueuedAlias(jobId, clientJobId, request.log);
      }
    }
  });
}
