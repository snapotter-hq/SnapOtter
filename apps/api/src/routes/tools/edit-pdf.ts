import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import {
  pdfEditorApplyPy,
  pdfEditorInspectPy,
  pdfEditorOcrPy,
  pdfEditorSignPy,
  pdfEditorSigsPy,
  qpdfAvailable,
  qpdfDecryptPrivate,
  qpdfEncryptWithPermissions,
  qpdfInputFault,
  qpdfIsEncrypted,
  qpdfLinearize,
  qpdfPageCount,
  qpdfRequiresPassword,
} from "@snapotter/doc-engine";
import {
  type EditDocument,
  editDocumentSchema,
  idSchema,
  redactEditDocumentSecrets,
  ToolInputError,
} from "@snapotter/shared";
import { isEngineCrash } from "@snapotter/shared/server";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config.js";
import { db, schema } from "../../db/index.js";
import { registerAiJobHandler } from "../../jobs/ai-handlers.js";
import { enqueueToolJob, insertToolJobAlias, waitForJob } from "../../jobs/enqueue.js";
import {
  INVALID_CLIENT_JOB_ID_ERROR,
  INVALID_SAVE_MODE_ERROR,
  parseClientJobIdField,
  parseSaveModeField,
  type ToolJobData,
  type ToolJobResult,
} from "../../jobs/types.js";
import { reportEngineUnavailable } from "../../lib/engine-unavailable.js";
import {
  markQueueEventsJobFailure,
  markUpstreamError,
  reportError,
} from "../../lib/error-report.js";
import { friendlyError, stripInternalPaths } from "../../lib/errors.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { sanitizeFilename } from "../../lib/filename.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import {
  copyObjectToFile,
  deleteObject,
  deletePrefix,
  getObjectBuffer,
  getObjectSize,
  getObjectStream,
  isMissingObjectError,
  isStorageServiceFault,
  normalizeS3ReadFault,
  putObject,
  putObjectStream,
} from "../../lib/object-storage.js";
import {
  encryptPermissions,
  limitViolation,
  resolveAssets,
  signFieldFor,
} from "../../lib/pdf-editor/apply-plan.js";
import { fontFilePath, resolveFontPaths } from "../../lib/pdf-editor/font-paths.js";
import {
  addAsset,
  assetKey,
  createSession,
  deleteSession,
  getSession,
  listAssets,
  type PdfEditorSessionMeta,
  removeAsset,
  type SessionAsset,
  type SessionAssetKind,
  sourceKey,
  touchSession,
} from "../../lib/pdf-editor/session-store.js";
import { hasPersistedJobRow, settleUnenqueuedAlias } from "../../lib/upload-cleanup.js";
import { receiveUpload } from "../../lib/upload-stream.js";
import { InputValidationError } from "../../modality/contract.js";
import { validatePdfPath } from "../../modality/document-input.js";
import { getAuthUser } from "../../plugins/auth.js";
import { buildAsyncAcceptedPayload } from "../async-response.js";

/**
 * PDF editor routes, all under /api/v1/tools/pdf/edit-pdf so the tool access
 * gate covers every one of them.
 *
 * A session holds the decrypted source PDF and the assets the editor uploads
 * (images, inserted PDFs, attachments, signing certificates) under
 * `uploads/pe-<sessionId>/`. Reads (inspect, signatures, OCR) and the save run
 * as BullMQ jobs on the docs pool through one AI job handler that dispatches
 * on `settings.mode`. Read jobs return JSON that the route reads back and
 * deletes; they are tagged as an `analyze` step so tool_used and the audit log
 * count only saves as runs. The save (POST /) is the public tool endpoint: it
 * takes a sessionId, or a `file` for a one-off call, which gets a throwaway
 * session that is deleted once the save settles.
 */

const TOOL_ID = "edit-pdf";
const BASE = "/api/v1/tools/pdf/edit-pdf";
const FIRST_INSPECT_PAGES = 10;
const MAX_INSPECT_RANGE = 20;
const CERT_MAX_BYTES = 100 * 1024;
const MIB = 1024 * 1024;
const OPS_MAX_BYTES = 64 * MIB;
const IMAGE_FORMATS = new Set(["png", "jpeg"]);
const CERT_EXTENSIONS = new Set(["p12", "pfx"]);
const ASSET_KINDS = ["image", "pdf", "cert", "attachment"] as const;
const JSON_MODES = new Set(["inspect", "ocr", "sigs"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pageRangeSchema = z.union([
  z.tuple([z.number().int().min(0), z.number().int().min(0)]),
  z.tuple([]),
]);

const inspectSettingsSchema = z.object({
  mode: z.literal("inspect"),
  sessionId: idSchema,
  pages: pageRangeSchema,
  includeDocument: z.boolean(),
});
const sigsSettingsSchema = z.object({ mode: z.literal("sigs"), sessionId: idSchema });
const ocrSettingsSchema = z.object({
  mode: z.literal("ocr"),
  sessionId: idSchema,
  language: z.string(),
  pageCount: z.number().int().min(1),
});
const sessionAssetSchema = z.object({
  assetId: idSchema,
  kind: z.enum(ASSET_KINDS),
  filename: z.string(),
  key: z.string(),
});
const applySettingsSchema = z.object({
  mode: z.literal("apply"),
  sessionId: idSchema,
  ops: z.unknown(),
  assets: z.record(z.string(), sessionAssetSchema),
  author: z.string(),
  date: z.string(),
  ephemeral: z.boolean(),
});
const jobSettingsSchema = z.discriminatedUnion("mode", [
  inspectSettingsSchema,
  sigsSettingsSchema,
  ocrSettingsSchema,
  applySettingsSchema,
]);

const languageSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/);
const ocrBodySchema = z.object({ language: languageSchema.default("eng") });
const rangeQuerySchema = z
  .object({ from: z.coerce.number().int().min(0), to: z.coerce.number().int().min(0) })
  .refine((q) => q.to >= q.from, "to must not be before from")
  .refine((q) => q.to - q.from < MAX_INSPECT_RANGE, `at most ${MAX_INSPECT_RANGE} pages per call`);

type Params = { id: string };

function uploadLimitBytes(): number | undefined {
  return env.MAX_UPLOAD_SIZE_MB > 0 ? env.MAX_UPLOAD_SIZE_MB * MIB : undefined;
}

function assetLimitBytes(): number | undefined {
  if (env.PDF_EDITOR_MAX_ASSET_MB > 0) return env.PDF_EDITOR_MAX_ASSET_MB * MIB;
  return uploadLimitBytes();
}

function userIdOf(request: FastifyRequest): string | null {
  return getAuthUser(request)?.id ?? null;
}

function notFound(reply: FastifyReply) {
  return reply.status(404).send({ error: "Editing session not found", code: "SESSION_NOT_FOUND" });
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Fold a storage read fault into its 503 so it is not mistaken for a missing object. */
async function readObject(key: string): Promise<Buffer> {
  try {
    return await getObjectBuffer(key);
  } catch (err) {
    if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
    throw err;
  }
}

const DAMAGED_HINT =
  "This PDF is damaged. Run it through the Repair PDF tool, then open it in the editor again.";

/**
 * A rejection a route answers directly. InputValidationError carries the
 * status (413 for limits, 503 for a broken qpdf); a damaged PDF answers 422
 * with the repair hint, keeping qpdf's diagnosis in details.
 */
function inputErrorBody(err: InputValidationError): {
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

function sendInputError(
  request: FastifyRequest,
  reply: FastifyReply,
  err: InputValidationError,
): FastifyReply {
  if (err.statusCode >= 500) reportEngineUnavailable(err, TOOL_ID, request.log);
  const { status, body } = inputErrorBody(err);
  return reply.status(status).send(body);
}

/**
 * Bring a session's uploaded source.pdf to the shape every later step
 * expects: a readable, unencrypted PDF inside the page limit. An encrypted file is
 * decrypted with the given password and the plain copy replaces the stored
 * upload, so the password is used once and never stored. Returns the page
 * count and whether the upload was encrypted.
 */
async function prepareSource(
  sessionId: string,
  scratch: string,
  password: string | null,
  request: FastifyRequest,
): Promise<{ pageCount: number; encrypted: boolean }> {
  if (!qpdfAvailable()) {
    throw new InputValidationError(
      "PDF processing is unavailable on this server because qpdf could not be found.",
      503,
      "Install qpdf, or point QPDF_PATH at an executable qpdf binary.",
      "ENGINE_UNAVAILABLE",
    );
  }
  const key = sourceKey(sessionId);
  const uploaded = join(scratch, "upload.pdf");
  await copyObjectToFile(key, uploaded, { maxBytes: Number.MAX_SAFE_INTEGER });
  await validatePdfPath(uploaded, { log: request.log });

  let path = uploaded;
  const needsPassword = await qpdfRequiresPassword(uploaded);
  // An owner-password-only file opens without a password but still carries
  // /Encrypt; the session works on the user's own unlocked copy either way.
  const encrypted = needsPassword || (await qpdfIsEncrypted(uploaded));
  if (encrypted) {
    if (needsPassword && !password) {
      throw new InputValidationError(
        "This PDF is password-protected. Enter its password to open it.",
        400,
        undefined,
        "PASSWORD_REQUIRED",
      );
    }
    path = join(scratch, "plain.pdf");
    try {
      await qpdfDecryptPrivate(uploaded, path, needsPassword ? password : null);
    } catch (err) {
      if (qpdfInputFault(err) === "invalid-password") {
        throw new InputValidationError(
          "The password for this PDF isn't correct.",
          400,
          undefined,
          "WRONG_PASSWORD",
        );
      }
      throw err;
    }
    await validatePdfPath(path, { log: request.log });
    const size = (await stat(path)).size;
    await putObjectStream(key, createReadStream(path), { maxBytes: size });
  }

  let pageCount: number;
  try {
    pageCount = await qpdfPageCount(path);
  } catch (err) {
    if (isEngineCrash(err)) throw err;
    throw new InputValidationError(
      "This PDF is damaged (its pages could not be counted). Run it through the Repair PDF tool, then try again.",
      400,
      undefined,
      "PDF_DAMAGED",
    );
  }
  if (env.PDF_EDITOR_MAX_PAGES > 0 && pageCount > env.PDF_EDITOR_MAX_PAGES) {
    throw new InputValidationError(
      `This PDF has ${pageCount} pages; the editor opens up to ${env.PDF_EDITOR_MAX_PAGES}.`,
      413,
      undefined,
      "TOO_MANY_PAGES",
    );
  }
  return { pageCount, encrypted };
}

interface SourceUpload {
  filename: string | null;
  fields: Map<string, string>;
}

/** Read a part's bytes as text, failing with a 413 past `maxBytes`. */
async function readTextPart(stream: AsyncIterable<Buffer>, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error("ops part too large"), {
        statusCode: 413,
        limitBytes: maxBytes,
      });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Read a multipart request whose `file` part is a session source. The file
 * streams straight to that session's source.pdf; other files are drained.
 * `ops` may come as a file part as well as a field: a text field stops at
 * 1 MB, which a large edit (ink, many objects) outgrows.
 */
async function readSourceMultipart(
  request: FastifyRequest,
  sessionId: string,
): Promise<SourceUpload> {
  const fields = new Map<string, string>();
  let filename: string | null = null;
  for await (const part of request.parts()) {
    if (part.type === "file") {
      if (part.fieldname === "ops" && !fields.has("ops")) {
        fields.set("ops", await readTextPart(part.file, OPS_MAX_BYTES));
        continue;
      }
      if (filename !== null || part.fieldname !== "file") {
        part.file.resume();
        continue;
      }
      await receiveUpload(part, `pe-${sessionId}`, {
        maxBytes: uploadLimitBytes(),
        uniqueName: () => "source.pdf",
      });
      filename = part.filename || "document.pdf";
    } else if (!fields.has(part.fieldname)) {
      fields.set(part.fieldname, String(part.value));
    }
  }
  return { filename, fields };
}

/** Best effort: a dir left behind is reclaimed by the session sweep. */
async function discardSession(request: FastifyRequest, sessionId: string): Promise<void> {
  await deleteSession(sessionId).catch((err) => {
    request.log.warn({ err, sessionId }, "rejected PDF editor session cleanup failed");
  });
}

function displayName(raw: string | null): string {
  return sanitizeFilename(raw || "document.pdf");
}

type JobOutcome =
  | { kind: "done"; result: ToolJobResult }
  | { kind: "queued" }
  | { kind: "failed"; reply: FastifyReply };

/**
 * Wait out the sync window for a queued job and turn a failure into the
 * status the worker recorded, following sign-pdf: coded input errors 400, a
 * damaged PDF 422, limits 413, cancels 422 with `canceled`.
 */
async function awaitJob(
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

async function readJobRow(request: FastifyRequest, jobId: string) {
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

type JobRow = NonNullable<Awaited<ReturnType<typeof readJobRow>>>;

function failureBody(failure: NonNullable<JobRow["error"]>): {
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

async function replyJobFailure(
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
async function takeJsonOutput(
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

function jsonJob(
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
async function runJsonJob(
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

function firstInspectRange(pageCount: number): [number, number] {
  return [0, Math.min(FIRST_INSPECT_PAGES, pageCount) - 1];
}

async function liveSession(
  request: FastifyRequest<{ Params: Params }>,
): Promise<PdfEditorSessionMeta | null> {
  const meta = await getSession(request.params.id, userIdOf(request));
  if (meta) await touchSession(meta.sessionId);
  return meta;
}

function safeExtension(filename: string): string {
  const ext = extname(filename).slice(1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "bin";
}

export function registerEditPdf(app: FastifyInstance) {
  // 1. Open a session.
  app.post(`${BASE}/session`, async (request, reply) => {
    const sessionId = randomUUID();
    let upload: SourceUpload;
    try {
      upload = await readSourceMultipart(request, sessionId);
    } catch (err) {
      await discardSession(request, sessionId);
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }
    let keep = false;
    const scratch = await mkdtemp(join(tmpdir(), "edit-pdf-"));
    try {
      if (upload.filename === null) {
        return reply.status(400).send({ error: "No PDF file provided" });
      }
      const fileId = upload.fields.get("fileId") ?? null;
      let prepared: { pageCount: number; encrypted: boolean };
      try {
        prepared = await prepareSource(
          sessionId,
          scratch,
          upload.fields.get("password") ?? null,
          request,
        );
      } catch (err) {
        if (err instanceof InputValidationError) return sendInputError(request, reply, err);
        throw err;
      }
      await createSession({
        sessionId,
        userId: userIdOf(request),
        filename: displayName(upload.filename),
        fileId,
        pageCount: prepared.pageCount,
        encrypted: prepared.encrypted,
      });
      const meta = await getSession(sessionId, userIdOf(request));
      if (!meta) throw new Error("PDF editor session vanished right after it was created");
      const data = jsonJob(request, meta, sourceKey(sessionId), {
        mode: "inspect",
        sessionId,
        pages: firstInspectRange(prepared.pageCount),
        includeDocument: true,
      });
      const res = await runJsonJob(request, reply, data, (inspect) => ({ sessionId, inspect }), {
        sessionId,
      });
      keep = reply.statusCode < 400;
      return res;
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
      if (!keep) await discardSession(request, sessionId);
    }
  });

  // 202 follow-up for any JSON job of a session (inspect, signatures, OCR).
  app.get<{ Params: Params & { jobId: string } }>(
    `${BASE}/session/:id/inspect-result/:jobId`,
    async (request, reply) => {
      const meta = await liveSession(request);
      if (!meta || !UUID.test(request.params.jobId)) return notFound(reply);
      const { jobId } = request.params;
      const row = await readJobRow(request, jobId);
      const settings = row?.settings as { sessionId?: unknown; mode?: unknown } | null | undefined;
      if (
        !row ||
        row.toolId !== TOOL_ID ||
        row.userId !== userIdOf(request) ||
        settings?.sessionId !== meta.sessionId ||
        !JSON_MODES.has(String(settings?.mode))
      ) {
        return reply.status(404).send({ error: "Result not found" });
      }
      if (row.status === "queued" || row.status === "processing") {
        return reply.status(202).send(buildAsyncAcceptedPayload(jobId));
      }
      if (row.status === "canceled") {
        return reply.status(422).send({ error: "Canceled", canceled: true });
      }
      if (row.status !== "completed") {
        if (!row.error) return reply.status(422).send({ error: "Processing failed" });
        const { status, body } = failureBody(row.error);
        return reply.status(status).send(body);
      }
      try {
        const json = await takeJsonOutput(request, jobId, row.outputRefs ?? []);
        return reply.send(
          settings?.mode === "inspect" ? { sessionId: meta.sessionId, inspect: json } : json,
        );
      } catch (err) {
        if (isMissingObjectError(err)) {
          return reply.status(404).send({ error: "Result already read or expired" });
        }
        throw err;
      }
    },
  );

  // 2. Inspect a page range.
  app.get<{ Params: Params; Querystring: Record<string, string> }>(
    `${BASE}/session/:id/inspect`,
    async (request, reply) => {
      const meta = await liveSession(request);
      if (!meta) return notFound(reply);
      const parsed = rangeQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid page range",
          code: "INVALID_RANGE",
          details: parsed.error.issues.map((i) => i.message).join("; "),
        });
      }
      if (parsed.data.to >= meta.pageCount) {
        return reply.status(400).send({
          error: `Page range out of bounds (0..${meta.pageCount - 1})`,
          code: "PAGE_OUT_OF_RANGE",
        });
      }
      const data = jsonJob(request, meta, sourceKey(meta.sessionId), {
        mode: "inspect",
        sessionId: meta.sessionId,
        pages: [parsed.data.from, parsed.data.to],
        includeDocument: false,
      });
      return runJsonJob(request, reply, data, (inspect) => ({ inspect }));
    },
  );

  // 3. Upload an asset.
  app.post<{ Params: Params }>(`${BASE}/session/:id/assets`, async (request, reply) => {
    const meta = await liveSession(request);
    if (!meta) return notFound(reply);
    const assetId = randomUUID();
    let key: string | null = null;
    let filename = "asset";
    let size = 0;
    let kindRaw: string | null = null;
    let registered = false;
    try {
      try {
        for await (const part of request.parts()) {
          if (part.type === "file") {
            if (key !== null || part.fieldname !== "file") {
              part.file.resume();
              continue;
            }
            filename = displayName(part.filename || "asset");
            const name = `a-${assetId}.${safeExtension(filename)}`;
            const upload = await receiveUpload(part, `pe-${meta.sessionId}`, {
              maxBytes: assetLimitBytes(),
              uniqueName: () => name,
            });
            key = upload.key;
            size = upload.size;
          } else if (part.fieldname === "kind" && kindRaw === null) {
            kindRaw = String(part.value);
          }
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }
      if (!key) return reply.status(400).send({ error: "No file provided" });
      const kind = z.enum(ASSET_KINDS).safeParse(kindRaw);
      if (!kind.success) {
        return reply.status(400).send({
          error: `kind must be one of ${ASSET_KINDS.join(", ")}`,
          code: "INVALID_ASSET_KIND",
        });
      }
      const expectedKey = assetKey(meta.sessionId, assetId, safeExtension(filename));
      if (key !== expectedKey) throw new Error("asset key does not match the session layout");
      const rejection = await validateAsset(request, kind.data, key, filename, size);
      if (rejection) return reply.status(rejection.status).send(rejection.body);

      const asset: SessionAsset = { assetId, kind: kind.data, filename, key };
      await addAsset(meta.sessionId, asset);
      registered = true;
      if (kind.data !== "pdf") return reply.send({ assetId });

      const data = jsonJob(request, meta, key, {
        mode: "inspect",
        sessionId: meta.sessionId,
        pages: [],
        includeDocument: true,
      });
      const res = await runJsonJob(request, reply, data, (inspect) => ({ assetId, inspect }), {
        assetId,
      });
      if (reply.statusCode >= 400) {
        await removeAsset(meta.sessionId, assetId);
        registered = false;
      }
      return res;
    } finally {
      if (!registered && key) {
        await deleteObject(key).catch((err) => {
          request.log.warn({ err, assetId }, "rejected PDF editor asset cleanup failed");
        });
      }
    }
  });

  // 4. Fonts for the browser preview. Only catalog data builds the path.
  app.get<{ Params: { fontId: string; style: string } }>(
    `${BASE}/fonts/:fontId/:style`,
    async (request, reply) => {
      const path = fontFilePath(request.params.fontId, request.params.style);
      if (!path) return reply.status(404).send({ error: "Font not installed" });
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch {
        return reply.status(404).send({ error: "Font not installed" });
      }
      return reply
        .header("Content-Type", path.toLowerCase().endsWith(".otf") ? "font/otf" : "font/ttf")
        .header("Content-Length", String(size))
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .send(createReadStream(path));
    },
  );

  // The session's current source, after decryption and any OCR.
  app.get<{ Params: Params }>(`${BASE}/session/:id/source`, async (request, reply) => {
    const meta = await liveSession(request);
    if (!meta) return notFound(reply);
    const key = sourceKey(meta.sessionId);
    let size: number;
    try {
      size = await getObjectSize(key);
    } catch (err) {
      if (isMissingObjectError(err)) return notFound(reply);
      if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
      throw err;
    }
    const stream = await getObjectStream(key);
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Length", String(size))
      .header("Cache-Control", "private, no-store")
      .send(stream);
  });

  app.delete<{ Params: Params }>(`${BASE}/session/:id`, async (request, reply) => {
    const meta = await getSession(request.params.id, userIdOf(request));
    if (!meta) return notFound(reply);
    await deleteSession(meta.sessionId);
    return reply.status(204).send();
  });

  // 6. Signatures and OCR.
  app.get<{ Params: Params }>(`${BASE}/session/:id/signatures`, async (request, reply) => {
    const meta = await liveSession(request);
    if (!meta) return notFound(reply);
    const data = jsonJob(request, meta, sourceKey(meta.sessionId), {
      mode: "sigs",
      sessionId: meta.sessionId,
    });
    return runJsonJob(request, reply, data, (json) => json as Record<string, unknown>);
  });

  app.post<{ Params: Params }>(`${BASE}/session/:id/ocr`, async (request, reply) => {
    const meta = await liveSession(request);
    if (!meta) return notFound(reply);
    const body = ocrBodySchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid OCR language", code: "INVALID_SETTINGS" });
    }
    const data = jsonJob(request, meta, sourceKey(meta.sessionId), {
      mode: "ocr",
      sessionId: meta.sessionId,
      language: body.data.language,
      pageCount: meta.pageCount,
    });
    return runJsonJob(request, reply, data, (json) => json as Record<string, unknown>);
  });

  // 5. Save: the tool endpoint and the public API.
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
      const settings: z.infer<typeof applySettingsSchema> = {
        mode: "apply",
        sessionId: meta.sessionId,
        ops,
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
          ops: redactEditDocumentSecrets(ops),
        },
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
      if (!enqueued && aliasStamped) {
        await settleUnenqueuedAlias(jobId, clientJobId, request.log);
      }
    }
  });
}

/**
 * Check an uploaded asset against its kind. Images must be PNG or JPEG (what
 * PyMuPDF embeds as is), inserted PDFs must open without a password and stay
 * inside the page limit, certificates are small PKCS#12 files.
 */
async function validateAsset(
  request: FastifyRequest,
  kind: SessionAssetKind,
  key: string,
  filename: string,
  size: number,
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  if (size === 0)
    return { status: 400, body: { error: "The file is empty", code: "INVALID_ASSET" } };
  if (kind === "cert") {
    if (!CERT_EXTENSIONS.has(safeExtension(filename))) {
      return {
        status: 400,
        body: { error: "A certificate must be a .p12 or .pfx file", code: "INVALID_ASSET" },
      };
    }
    if (size > CERT_MAX_BYTES) {
      return {
        status: 413,
        body: { error: "A certificate file is at most 100 KB", code: "ASSET_TOO_LARGE" },
      };
    }
    return null;
  }
  if (kind === "image") {
    const result = await validateImageBuffer(await readObject(key), filename);
    if (!result.valid) {
      return {
        status: 400,
        body: { error: `Invalid image: ${result.reason}`, code: "INVALID_ASSET" },
      };
    }
    if (!IMAGE_FORMATS.has(result.format)) {
      return { status: 400, body: { error: "Images must be PNG or JPEG", code: "INVALID_ASSET" } };
    }
    return null;
  }
  if (kind === "pdf") {
    const scratch = await mkdtemp(join(tmpdir(), "edit-pdf-asset-"));
    try {
      const path = join(scratch, "asset.pdf");
      await copyObjectToFile(key, path, { maxBytes: Number.MAX_SAFE_INTEGER });
      try {
        await validatePdfPath(path, { rejectPasswordProtected: true, log: request.log });
        const pages = await qpdfPageCount(path);
        if (env.PDF_EDITOR_MAX_PAGES > 0 && pages > env.PDF_EDITOR_MAX_PAGES) {
          return {
            status: 413,
            body: {
              error: `This PDF has ${pages} pages; the editor inserts up to ${env.PDF_EDITOR_MAX_PAGES}.`,
              code: "TOO_MANY_PAGES",
            },
          };
        }
      } catch (err) {
        if (err instanceof InputValidationError) {
          if (err.statusCode >= 500) reportEngineUnavailable(err, TOOL_ID, request.log);
          return inputErrorBody(err);
        }
        if (isEngineCrash(err)) throw err;
        return {
          status: 422,
          body: { error: DAMAGED_HINT, code: "PDF_DAMAGED" },
        };
      }
      return null;
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }
  return null;
}

// ── Worker ───────────────────────────────────────────────────────

function jsonOutput(name: string, value: unknown) {
  return {
    buffer: Buffer.from(JSON.stringify(value), "utf8"),
    filename: name,
    contentType: "application/json",
  };
}

async function fetchAsset(asset: SessionAsset, path: string, signal: AbortSignal): Promise<void> {
  try {
    await copyObjectToFile(asset.key, path, { maxBytes: Number.MAX_SAFE_INTEGER, signal });
  } catch (err) {
    if (isMissingObjectError(err)) {
      throw new ToolInputError(
        `Uploaded file ${asset.filename} is no longer available. Upload it again.`,
        {
          code: "ASSET_MISSING",
        },
      );
    }
    throw err;
  }
}

/** Certificates never outlive the save that used them, whatever its outcome. */
async function dropCertificates(sessionId: string, assets: SessionAsset[]): Promise<void> {
  for (const asset of assets) {
    if (asset.kind !== "cert") continue;
    await removeAsset(sessionId, asset.assetId).catch(() => {});
    await deleteObject(asset.key).catch(() => {});
  }
}

registerAiJobHandler(TOOL_ID, async (input, data, ctx) => {
  const settings = jobSettingsSchema.parse(data.settings);
  const dir = await mkdtemp(join(ctx.scratchDir, "edit-pdf-"));
  const inPath = join(dir, "in.pdf");
  try {
    await writeFile(inPath, input);
    ctx.signal.throwIfAborted();

    if (settings.mode === "inspect") {
      ctx.report(20, "reading");
      const inspect = await pdfEditorInspectPy(
        { input: inPath, pages: settings.pages, includeDocument: settings.includeDocument },
        { signal: ctx.signal },
      );
      return jsonOutput("inspect.json", inspect);
    }

    if (settings.mode === "sigs") {
      ctx.report(20, "validating");
      return jsonOutput(
        "signatures.json",
        await pdfEditorSigsPy({ input: inPath }, { signal: ctx.signal }),
      );
    }

    if (settings.mode === "ocr") {
      const outPath = join(dir, "ocr.pdf");
      ctx.report(10, "recognizing");
      const ocr = await pdfEditorOcrPy(
        { input: inPath, output: outPath, language: settings.language },
        { signal: ctx.signal },
      );
      ctx.signal.throwIfAborted();
      await putObject(sourceKey(settings.sessionId), await readFile(outPath));
      ctx.report(85, "reading");
      const inspect = await pdfEditorInspectPy(
        {
          input: outPath,
          pages: firstInspectRange(settings.pageCount),
          includeDocument: true,
        },
        { signal: ctx.signal },
      );
      return jsonOutput("ocr.json", { ocr, inspect });
    }

    const ops = editDocumentSchema.parse(settings.ops);
    const assets = Object.values(settings.assets);
    try {
      return await runApply(inPath, dir, data, settings, ops, assets, ctx);
    } finally {
      await dropCertificates(settings.sessionId, assets);
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function runApply(
  inPath: string,
  dir: string,
  data: ToolJobData,
  settings: z.infer<typeof applySettingsSchema>,
  ops: EditDocument,
  assets: SessionAsset[],
  ctx: Parameters<Parameters<typeof registerAiJobHandler>[1]>[2],
) {
  const sources: Record<string, string> = {};
  const images: Record<string, string> = {};
  const attachments: Record<string, string> = {};
  let certPath: string | null = null;
  for (const asset of assets) {
    ctx.signal.throwIfAborted();
    const path = join(dir, `a-${asset.assetId}${extname(asset.key)}`);
    await fetchAsset(asset, path, ctx.signal);
    if (asset.kind === "pdf") sources[asset.assetId] = path;
    else if (asset.kind === "image") images[asset.assetId] = path;
    else if (asset.kind === "cert") certPath = path;
    else attachments[asset.assetId] = path;
  }

  ctx.report(10, "applying");
  let current = join(dir, "applied.pdf");
  const applied = await pdfEditorApplyPy(
    {
      input: inPath,
      output: current,
      sources,
      images,
      attachments,
      fonts: resolveFontPaths(),
      ops,
      author: settings.author,
      date: settings.date,
    },
    { signal: ctx.signal },
  );

  const { encrypt, linearize, digitalSignature } = ops.export;
  if (encrypt) {
    ctx.report(75, "encrypting");
    const next = join(dir, "encrypted.pdf");
    await qpdfEncryptWithPermissions(
      current,
      next,
      {
        userPassword: encrypt.userPassword,
        ownerPassword: encrypt.ownerPassword,
        permissions: encryptPermissions(encrypt),
        linearize,
      },
      { signal: ctx.signal },
    );
    current = next;
  } else if (linearize) {
    ctx.report(75, "linearizing");
    const next = join(dir, "linearized.pdf");
    await qpdfLinearize(current, next, { signal: ctx.signal });
    current = next;
  }

  if (digitalSignature) {
    if (!certPath) throw new Error("signing certificate was not downloaded");
    ctx.report(85, "signing");
    const next = join(dir, "signed.pdf");
    await pdfEditorSignPy(
      {
        input: current,
        output: next,
        // The owner password opens the file with full rights, including when
        // the user password is empty.
        password: encrypt ? encrypt.ownerPassword : null,
        cert: certPath,
        certPassword: digitalSignature.certPassword,
        field: signFieldFor(ops, digitalSignature.field),
        reason: digitalSignature.reason,
        location: digitalSignature.location,
        contactInfo: digitalSignature.contactInfo,
      },
      { signal: ctx.signal },
    );
    current = next;
  }

  ctx.report(95, "saving");
  const buffer = await readFile(current);
  if (settings.ephemeral) {
    await deleteSession(settings.sessionId).catch((err) => {
      ctx.log?.warn(
        { err, sessionId: settings.sessionId },
        "throwaway PDF editor session cleanup failed",
      );
    });
  }
  return {
    buffer,
    filename: `${data.filename.replace(/\.[^.]+$/, "")}_edited.pdf`,
    contentType: "application/pdf",
    resultPayload: {
      warnings: applied.warnings,
      replaceSkipped: applied.replaceSkipped,
      readOnlyFilled: applied.readOnlyFilled,
    },
  };
}
