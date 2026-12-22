import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  qpdfAvailable,
  qpdfDecryptPrivate,
  qpdfInputFault,
  qpdfIsEncrypted,
  qpdfPageCount,
  qpdfRequiresPassword,
} from "@snapotter/doc-engine";
import { isEngineCrash } from "@snapotter/shared/server";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../../../config.js";
import { sanitizeFilename } from "../../../lib/filename.js";
import { multipartFailure } from "../../../lib/multipart-parts.js";
import {
  copyObjectToFile,
  getObjectSize,
  getObjectStream,
  isMissingObjectError,
  isStorageServiceFault,
  normalizeS3ReadFault,
  putObjectStream,
} from "../../../lib/object-storage.js";
import {
  countUserSessions,
  createSession,
  deleteSession,
  getSession,
  sourceKey,
} from "../../../lib/pdf-editor/session-store.js";
import { receiveUpload } from "../../../lib/upload-stream.js";
import { InputValidationError } from "../../../modality/contract.js";
import { validatePdfPath } from "../../../modality/document-input.js";
import { buildAsyncAcceptedPayload } from "../../async-response.js";
import {
  BASE,
  failureBody,
  firstInspectRange,
  JSON_MODES,
  jsonJob,
  liveSession,
  notFound,
  ocrBodySchema,
  opsLimitBytes,
  type Params,
  rangeQuerySchema,
  readJobRow,
  runJsonJob,
  sendInputError,
  TOOL_ID,
  takeJsonOutput,
  UUID,
  uploadLimitBytes,
  userIdOf,
} from "./shared.js";

/**
 * Bring a session's uploaded source.pdf to the shape every later step
 * expects: a readable, unencrypted PDF inside the page limit. An encrypted file is
 * decrypted with the given password and the plain copy replaces the stored
 * upload, so the password is used once and never stored. Returns the page
 * count and whether the upload was encrypted.
 */
export async function prepareSource(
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

export interface SourceUpload {
  filename: string | null;
  fields: Map<string, string>;
  /** The ops part or field was over PDF_EDITOR_MAX_OPS_MB; its text was dropped. */
  opsTooLarge: boolean;
}

/**
 * A part's bytes as text, or null once they pass `maxBytes`. The rest of the
 * part is still drained so the parts after it arrive.
 */
export async function readTextPart(
  stream: AsyncIterable<Buffer>,
  maxBytes: number,
): Promise<string | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total <= maxBytes) chunks.push(chunk);
  }
  return total > maxBytes ? null : Buffer.concat(chunks).toString("utf8");
}

/**
 * Read a multipart request whose `file` part is a session source. The file
 * streams straight to that session's source.pdf; other files are drained.
 * `ops` may come as a file part as well as a field: a text field stops at
 * 1 MB, which a large edit (ink, many objects) outgrows. A failed read
 * discards the session, sends multipartFailure()'s reply, and returns null (a 5xx throws).
 */
export async function readSourceMultipart(
  request: FastifyRequest,
  reply: FastifyReply,
  sessionId: string,
): Promise<SourceUpload | null> {
  const fields = new Map<string, string>();
  let filename: string | null = null;
  let opsTooLarge = false;
  try {
    for await (const part of request.parts()) {
      if (part.type === "file") {
        if (part.fieldname === "ops" && !fields.has("ops") && !opsTooLarge) {
          const text = await readTextPart(part.file, opsLimitBytes());
          if (text === null) opsTooLarge = true;
          else fields.set("ops", text);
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
      } else if (
        part.fieldname === "ops" &&
        Buffer.byteLength(String(part.value)) > opsLimitBytes()
      ) {
        opsTooLarge = true;
      } else if (!fields.has(part.fieldname)) {
        fields.set(part.fieldname, String(part.value));
      }
    }
  } catch (err) {
    await discardSession(request, sessionId);
    const failure = multipartFailure(err);
    reply.status(failure.status).send(failure.body);
    return null;
  }
  return { filename, fields, opsTooLarge };
}

/** Best effort: a dir left behind is reclaimed by the session sweep. */
export async function discardSession(request: FastifyRequest, sessionId: string): Promise<void> {
  await deleteSession(sessionId).catch((err) => {
    request.log.warn({ err, sessionId }, "rejected PDF editor session cleanup failed");
  });
}

export function displayName(raw: string | null): string {
  return sanitizeFilename(raw || "document.pdf");
}

export function registerSessionRoutes(app: FastifyInstance) {
  app.post(`${BASE}/session`, async (request, reply) => {
    const sessionId = randomUUID();
    const upload = await readSourceMultipart(request, reply, sessionId);
    if (!upload) return reply;
    let keep = false;
    const cap = env.PDF_EDITOR_MAX_SESSIONS_PER_USER;
    // Checked after the body is read: answering before it is drained would
    // leave the client's upload hanging. Oldest sessions are never evicted.
    if (cap > 0 && (await countUserSessions(userIdOf(request))) >= cap) {
      await discardSession(request, sessionId);
      return reply.status(429).send({
        error: `You already have ${cap} PDF editor sessions open. Close one and try again.`,
        code: "SESSION_LIMIT",
      });
    }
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
      const settings = row?.settings as
        | { sessionId?: unknown; mode?: unknown; assetId?: unknown }
        | null
        | undefined;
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
        if (settings?.mode !== "inspect") return reply.send(json);
        return reply.send(
          typeof settings.assetId === "string"
            ? { assetId: settings.assetId, inspect: json }
            : { sessionId: meta.sessionId, inspect: json },
        );
      } catch (err) {
        if (isMissingObjectError(err)) {
          return reply.status(404).send({ error: "Result already read or expired" });
        }
        throw err;
      }
    },
  );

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
      .header("Content-Disposition", 'attachment; filename="source.pdf"')
      .send(stream);
  });

  app.delete<{ Params: Params }>(`${BASE}/session/:id`, async (request, reply) => {
    const meta = await getSession(request.params.id, userIdOf(request));
    if (!meta) return notFound(reply);
    await deleteSession(meta.sessionId);
    return reply.status(204).send();
  });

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
}
