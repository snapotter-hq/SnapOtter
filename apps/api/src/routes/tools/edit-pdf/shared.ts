import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { idSchema } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../../config.js";
import { db, schema } from "../../../db/index.js";
import { enqueueToolJob, waitForJob } from "../../../jobs/enqueue.js";
import type { ToolJobData, ToolJobResult } from "../../../jobs/types.js";
import { reportEngineUnavailable } from "../../../lib/engine-unavailable.js";
import {
  markQueueEventsJobFailure,
  markUpstreamError,
  reportError,
} from "../../../lib/error-report.js";
import { friendlyError } from "../../../lib/errors.js";
import {
  deletePrefix,
  getObjectBuffer,
  isStorageServiceFault,
  normalizeS3ReadFault,
} from "../../../lib/object-storage.js";
import {
  getSession,
  type PdfEditorSessionMeta,
  touchSession,
} from "../../../lib/pdf-editor/session-store.js";
import type { InputValidationError } from "../../../modality/contract.js";
import { getAuthUser } from "../../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../../async-response.js";

export const TOOL_ID = "edit-pdf";
export const BASE = "/api/v1/tools/pdf/edit-pdf";
export const FIRST_INSPECT_PAGES = 10;
export const MAX_INSPECT_RANGE = 20;
export const CERT_MAX_BYTES = 100 * 1024;
export const MIB = 1024 * 1024;
export const IMAGE_FORMATS = new Set(["png", "jpeg"]);
export const CERT_EXTENSIONS = new Set(["p12", "pfx"]);
export const ASSET_KINDS = ["image", "pdf", "cert", "attachment"] as const;
export const JSON_MODES = new Set(["inspect", "ocr", "sigs"]);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const pageRangeSchema = z.union([
  z.tuple([z.number().int().min(0), z.number().int().min(0)]),
  z.tuple([]),
]);

export const inspectSettingsSchema = z.object({
  mode: z.literal("inspect"),
  sessionId: idSchema,
  pages: pageRangeSchema,
  includeDocument: z.boolean(),
  /** Set when the inspected file is an uploaded PDF asset rather than the source. */
  assetId: idSchema.optional(),
});
export const sigsSettingsSchema = z.object({ mode: z.literal("sigs"), sessionId: idSchema });
export const ocrSettingsSchema = z.object({
  mode: z.literal("ocr"),
  sessionId: idSchema,
  language: z.string(),
  pageCount: z.number().int().min(1),
});
export const sessionAssetSchema = z.object({
  assetId: idSchema,
  kind: z.enum(ASSET_KINDS),
  filename: z.string(),
  key: z.string(),
  pageCount: z.number().int().min(1).optional(),
});
export const editSecretsSchema = z.object({
  userPassword: z.string().optional(),
  ownerPassword: z.string().optional(),
  certPassword: z.string().optional(),
});
/**
 * The edit document itself waits in object storage at `opsKey`, redacted;
 * only its passwords ride in the queue payload, so neither Redis nor the
 * jobs row carries a multi-megabyte document or a secret it does not need.
 */
export const applySettingsSchema = z.object({
  mode: z.literal("apply"),
  sessionId: idSchema,
  opsKey: z.string(),
  secrets: editSecretsSchema,
  assets: z.record(z.string(), sessionAssetSchema),
  author: z.string(),
  date: z.string(),
  ephemeral: z.boolean(),
});
export const jobSettingsSchema = z.discriminatedUnion("mode", [
  inspectSettingsSchema,
  sigsSettingsSchema,
  ocrSettingsSchema,
  applySettingsSchema,
]);

export const languageSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/);
export const ocrBodySchema = z.object({ language: languageSchema.default("eng") });
export const rangeQuerySchema = z
  .object({ from: z.coerce.number().int().min(0), to: z.coerce.number().int().min(0) })
  .refine((q) => q.to >= q.from, "to must not be before from")
  .refine((q) => q.to - q.from < MAX_INSPECT_RANGE, `at most ${MAX_INSPECT_RANGE} pages per call`);

export type Params = { id: string };

export function opsLimitBytes(): number {
  return env.PDF_EDITOR_MAX_OPS_MB * MIB;
}

export function uploadLimitBytes(): number | undefined {
  return env.MAX_UPLOAD_SIZE_MB > 0 ? env.MAX_UPLOAD_SIZE_MB * MIB : undefined;
}

export function assetLimitBytes(): number | undefined {
  if (env.PDF_EDITOR_MAX_ASSET_MB > 0) return env.PDF_EDITOR_MAX_ASSET_MB * MIB;
  return uploadLimitBytes();
}

export function userIdOf(request: FastifyRequest): string | null {
  return getAuthUser(request)?.id ?? null;
}

export function notFound(reply: FastifyReply) {
  return reply.status(404).send({ error: "Editing session not found", code: "SESSION_NOT_FOUND" });
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Fold a storage read fault into its 503 so it is not mistaken for a missing object. */
export async function readObject(key: string): Promise<Buffer> {
  try {
    return await getObjectBuffer(key);
  } catch (err) {
    if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
    throw err;
  }
}

export const DAMAGED_HINT =
  "This PDF is damaged. Run it through the Repair PDF tool, then open it in the editor again.";

/**
 * A rejection a route answers directly. InputValidationError carries the
 * status (413 for limits, 503 for a broken qpdf); a damaged PDF answers 422
 * with the repair hint, keeping qpdf's diagnosis in details.
 */
export function inputErrorBody(err: InputValidationError): {
  status: number;
  body: Record<string, unknown>;
} {
  if (err.code === "PDF_DAMAGED") {
    return { status: 422, body: { error: DAMAGED_HINT, code: err.code, details: err.message } };
  }
  return {
    status: err.statusCode,
    body: {
      error: err.message,
      ...(err.code && { code: err.code }),
      ...(err.details && { details: err.details }),
    },
  };
}

export function sendInputError(
  request: FastifyRequest,
  reply: FastifyReply,
  err: InputValidationError,
): FastifyReply {
  if (err.statusCode >= 500) reportEngineUnavailable(err, TOOL_ID, request.log);
  const { status, body } = inputErrorBody(err);
  return reply.status(status).send(body);
}

export type JobOutcome =
  | { kind: "done"; result: ToolJobResult }
  | { kind: "queued" }
  | { kind: "failed"; reply: FastifyReply };

/**
 * Wait out the sync window for a queued job and turn a failure into the
 * status the worker recorded, following sign-pdf: coded input errors 400, a
 * damaged PDF 422, limits 413, cancels 422 with `canceled`.
 */
export async function awaitJob(
  request: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
): Promise<JobOutcome> {
  try {
    const result = await waitForJob("docs", jobId);
    return result ? { kind: "done", result } : { kind: "queued" };
  } catch (err) {
    return { kind: "failed", reply: await replyJobFailure(request, reply, jobId, err) };
  }
}

export async function readJobRow(request: FastifyRequest, jobId: string) {
  return db
    .select({
      status: schema.jobs.status,
      error: schema.jobs.error,
      userId: schema.jobs.userId,
      toolId: schema.jobs.toolId,
      settings: schema.jobs.settings,
      outputRefs: schema.jobs.outputRefs,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId))
    .then((rows) => rows[0] ?? null)
    .catch((readErr) => {
      request.log.warn({ err: readErr, jobId }, "edit-pdf job row read failed");
      void reportError(markUpstreamError(readErr), {
        source: "http",
        route: request.routeOptions?.url,
        method: request.method,
        toolId: TOOL_ID,
        jobId,
      });
      return null;
    });
}

export type JobRow = NonNullable<Awaited<ReturnType<typeof readJobRow>>>;

export function failureBody(failure: NonNullable<JobRow["error"]>): {
  status: number;
  body: Record<string, unknown>;
} {
  const body: Record<string, unknown> = { error: failure.message };
  if (failure.details !== undefined) body.details = failure.details;
  if (failure.code) body.code = failure.code;
  const status =
    failure.code === "PDF_DAMAGED" ? 422 : ((failure.httpStatus as number | undefined) ?? 422);
  return { status, body };
}

export async function replyJobFailure(
  request: FastifyRequest,
  reply: FastifyReply,
  jobId: string,
  err: unknown,
): Promise<FastifyReply> {
  const row = await readJobRow(request, jobId);
  if (row?.status === "canceled") {
    return reply.status(422).send({ error: "Canceled", canceled: true });
  }
  const failure = row?.error ?? null;
  if (failure === null) throw markQueueEventsJobFailure(err);
  if (typeof failure.httpStatus === "number") {
    if (failure.httpStatus >= 500) {
      request.log.error({ err, toolId: TOOL_ID }, "edit-pdf processing failed");
    } else {
      request.log.info({ err, toolId: TOOL_ID }, "edit-pdf rejected input");
    }
    const { status, body } = failureBody(failure);
    return reply.status(status).send(body);
  }
  request.log.error({ err, toolId: TOOL_ID }, "edit-pdf processing failed");
  const rawDetail =
    typeof failure.message === "string" && failure.message.length > 0
      ? failure.message
      : err instanceof Error
        ? err.message
        : String(err);
  return reply.status(422).send({ error: "Processing failed", details: friendlyError(rawDetail) });
}

/**
 * Read a JSON job's output, then drop it: the result is not a file the user
 * keeps, so it must not linger in outputs/ or show in the job tray.
 */
export async function takeJsonOutput(
  request: FastifyRequest,
  jobId: string,
  outputRefs: string[],
): Promise<unknown> {
  const key = outputRefs[0];
  if (!key) throw new Error(`edit-pdf job ${jobId} has no output`);
  const parsed = JSON.parse((await readObject(key)).toString("utf8")) as unknown;
  await deletePrefix(`outputs/${jobId}/`).catch((err) => {
    request.log.warn({ err, jobId }, "edit-pdf JSON output cleanup failed; the storage sweep will");
  });
  await db
    .update(schema.jobs)
    .set({ purgedAt: new Date() })
    .where(eq(schema.jobs.id, jobId))
    .catch((err) => {
      request.log.warn({ err, jobId }, "edit-pdf JSON job purge mark failed");
    });
  return parsed;
}

export function jsonJob(
  request: FastifyRequest,
  meta: PdfEditorSessionMeta,
  inputRef: string,
  settings: z.infer<
    typeof inspectSettingsSchema | typeof sigsSettingsSchema | typeof ocrSettingsSchema
  >,
): ToolJobData {
  return {
    jobId: randomUUID(),
    toolId: TOOL_ID,
    userId: userIdOf(request),
    pool: "docs",
    inputRefs: [inputRef],
    filename: meta.filename,
    settings,
    step: "analyze",
    kind: "ai-tool",
  };
}

/** Enqueue a JSON job and answer 200 with `wrap(result)` or 202 with the progress handle. */
export async function runJsonJob(
  request: FastifyRequest,
  reply: FastifyReply,
  data: ToolJobData,
  wrap: (json: unknown) => Record<string, unknown>,
  extra202: Record<string, unknown> = {},
): Promise<FastifyReply> {
  await enqueueToolJob(data);
  const outcome = await awaitJob(request, reply, data.jobId);
  if (outcome.kind === "failed") return outcome.reply;
  if (outcome.kind === "queued") {
    return reply.status(202).send({ ...extra202, ...buildAsyncAcceptedPayload(data.jobId) });
  }
  const json = await takeJsonOutput(request, data.jobId, outcome.result.outputRefs);
  return reply.send(wrap(json));
}

export function firstInspectRange(pageCount: number): [number, number] {
  return [0, Math.min(FIRST_INSPECT_PAGES, pageCount) - 1];
}

export async function liveSession(
  request: FastifyRequest<{ Params: Params }>,
): Promise<PdfEditorSessionMeta | null> {
  const meta = await getSession(request.params.id, userIdOf(request));
  if (meta) await touchSession(meta.sessionId);
  return meta;
}

export function safeExtension(filename: string): string {
  const ext = extname(filename).slice(1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "bin";
}
