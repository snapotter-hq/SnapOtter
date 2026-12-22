import {
  type ApplyWarning,
  apiToolPath,
  type EditDocument,
  type InspectResult,
  type LibrarySaveMode,
  type TranslationKeys,
} from "@snapotter/shared";
import { ApiError, formatHeaders, translatedCodeMessage } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import { cancelAbandonedJob } from "@/lib/cancel-abandoned-job";
import { currentTranslations } from "@/lib/current-translations";
import { acceptedJobId, followQueuedJob, QueuedJobFailed } from "@/lib/follow-queued-job";
import { progressUrlFromPayload } from "@/lib/job-progress-url";
import { safeRandomUUID } from "@/lib/uuid";
import { useConnectionStore } from "@/stores/connection-store";

const TOOL_ID = "edit-pdf";

/** Past this many bytes the ops JSON travels as a file part: a multipart text field stops at 1 MB. */
export const OPS_FIELD_MAX_BYTES = 900_000;

/** UTF-16 length bounds the UTF-8 size to 3x, so the Blob is only built for the in-between sizes. */
function opsExceedField(json: string): boolean {
  if (json.length > OPS_FIELD_MAX_BYTES) return true;
  if (json.length * 3 <= OPS_FIELD_MAX_BYTES) return false;
  return new Blob([json]).size > OPS_FIELD_MAX_BYTES;
}

export type AssetKind = "image" | "pdf" | "cert" | "attachment";

/**
 * A failed edit-pdf call. `code` is the server's machine code (PASSWORD_REQUIRED,
 * WRONG_PASSWORD, SESSION_NOT_FOUND, SESSION_LIMIT, ...) or one the client
 * mints: NETWORK (no answer), SESSION_NOT_FOUND (a 404 on a session route),
 * JOB_FAILED (a queued job failed without a code), JOB_STALLED. `message` is
 * translated, never the server's English text.
 */
/**
 * Translated copy for an editor error code. The password codes read from the
 * editor's own strings (the shared PASSWORD_REQUIRED text is about Office
 * files), NETWORK from the shared offline copy, the rest from errors.codes.
 */
export function pdfEditorCodeMessage(t: TranslationKeys, code: string, status: number): string {
  if (code === "WRONG_PASSWORD") return t.pdfEditor.password.wrong;
  if (code === "PASSWORD_REQUIRED") return t.pdfEditor.password.title;
  if (code === "NETWORK") return t.errors.network;
  return translatedCodeMessage(t, code, status) ?? t.errors.generic;
}

/**
 * A failed edit-pdf call. `code` is the server's machine code (PASSWORD_REQUIRED,
 * WRONG_PASSWORD, SESSION_NOT_FOUND, SESSION_LIMIT, ...) or one the client
 * mints: NETWORK (no answer), SESSION_NOT_FOUND (a 404 on a session route),
 * RESULT_GONE (a 404 on a job result), JOB_FAILED (a queued job failed without
 * a code), JOB_STALLED, INVALID_RESPONSE. `message` is translated, never the
 * server's English text.
 */
export class PdfEditorError extends ApiError {
  constructor(code: string, status: number, body: Record<string, unknown> = {}, message?: string) {
    super(message ?? pdfEditorCodeMessage(currentTranslations(), code, status), status, code, body);
    this.name = "PdfEditorError";
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function base(): string {
  return appUrl(apiToolPath(TOOL_ID));
}

function sessionUrl(sessionId: string, suffix = ""): string {
  return `${base()}/session/${encodeURIComponent(sessionId)}${suffix}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * `notFound` names what a bare 404 means on the route that answered: the
 * session routes pass SESSION_NOT_FOUND, the one-shot result route RESULT_GONE.
 * Any other 404 stays HTTP_404.
 */
function errorFromAnswer(status: number, body: unknown, notFound?: string): PdfEditorError {
  const record = asRecord(body);
  let code = typeof record.code === "string" ? record.code : undefined;
  if (!code && status === 404) code = notFound;
  return new PdfEditorError(code ?? `HTTP_${status}`, status, record);
}

function errorFromFrame(err: QueuedJobFailed): PdfEditorError {
  const code = typeof err.frame.code === "string" ? err.frame.code : "JOB_FAILED";
  return new PdfEditorError(code, 422, { error: err.frame.error, code });
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      headers: formatHeaders(init.headers),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw abortError();
    if (err instanceof TypeError) useConnectionStore.getState().setDisconnected();
    throw new PdfEditorError("NETWORK", 0);
  }
}

/** A JSON answer, or a typed error for any non-2xx. A 202 returns its body with status 202. */
async function sendJson(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  notFound = "SESSION_NOT_FOUND",
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await send(url, init, signal);
  const body = await readJson(res);
  if (!res.ok) throw errorFromAnswer(res.status, body, notFound);
  return { status: res.status, body: asRecord(body) };
}

/**
 * Follow a queued job to its end. Failures become PdfEditorError; an abort stays an AbortError.
 */
async function followJob(
  accepted: Record<string, unknown>,
  signal: AbortSignal | undefined,
  onProgress: (percent: number) => void = () => {},
  cancelOnAbort = false,
): Promise<unknown> {
  const jobId = acceptedJobId(accepted);
  if (!jobId) throw new PdfEditorError("JOB_FAILED", 202, accepted);
  try {
    return await followQueuedJob(
      jobId,
      signal ?? new AbortController().signal,
      onProgress,
      progressUrlFromPayload(accepted),
    );
  } catch (err) {
    if (err instanceof QueuedJobFailed) throw errorFromFrame(err);
    // A read job nobody waits for still holds one of the user's job slots.
    if (cancelOnAbort && isAbortError(err)) void cancelAbandonedJob(jobId, TOOL_ID);
    if (err instanceof Error && err.name === "QueuedJobStalled") {
      throw new PdfEditorError("JOB_STALLED", 504);
    }
    throw err;
  }
}

/** A 202 read job: follow it, then take its one-shot result from the session. */
async function settleReadJob(
  sessionId: string,
  accepted: Record<string, unknown>,
  signal: AbortSignal | undefined,
  onProgress?: (percent: number) => void,
): Promise<Record<string, unknown>> {
  await followJob(accepted, signal, onProgress, true);
  const jobId = acceptedJobId(accepted);
  const { body } = await sendJson(
    sessionUrl(sessionId, `/inspect-result/${encodeURIComponent(String(jobId))}`),
    { method: "GET" },
    signal,
    "RESULT_GONE",
  );
  return body;
}

/**
 * Read jobs (inspect, signatures, OCR, inserted-PDF inspect) count toward the
 * user's MAX_AI_JOBS_PER_USER, so one session never has two in flight.
 */
const readQueues = new Map<string, Promise<unknown>>();

function serial<T>(sessionId: string, signal: AbortSignal | undefined, task: () => Promise<T>) {
  const previous = (readQueues.get(sessionId) ?? Promise.resolve()).catch(() => {});
  const run = (async () => {
    // An aborted waiter leaves at once; it still holds its place in the
    // chain (below), so a later task never overtakes the one running.
    await Promise.race([
      previous,
      new Promise<never>((_, reject) => {
        if (signal?.aborted) reject(abortError());
        signal?.addEventListener("abort", () => reject(abortError()), { once: true });
      }),
    ]);
    if (signal?.aborted) throw abortError();
    return task();
  })();
  const tail = Promise.all([previous, run.catch(() => {})]).then(() => {});
  readQueues.set(sessionId, tail);
  void tail.then(() => {
    if (readQueues.get(sessionId) === tail) readQueues.delete(sessionId);
  });
  return run;
}

interface XhrAnswer {
  status: number;
  body: unknown;
}

/** multipart POST over XHR, the only way the browser reports upload progress. */
function postFormXhr(
  url: string,
  form: FormData,
  signal: AbortSignal | undefined,
  onUploadProgress: ((fraction: number) => void) | undefined,
): Promise<XhrAnswer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", onAbort);
    xhr.open("POST", url);
    formatHeaders().forEach((value, key) => {
      xhr.setRequestHeader(key, value);
    });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onUploadProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      cleanup();
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = null;
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => {
      cleanup();
      useConnectionStore.getState().setDisconnected();
      reject(new PdfEditorError("NETWORK", 0));
    };
    xhr.onabort = () => {
      cleanup();
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort);
    xhr.send(form);
  });
}

export interface CreateSessionOptions {
  password?: string;
  fileId?: string;
  signal?: AbortSignal;
  /** Fraction 0..1 of the upload sent. */
  onUploadProgress?: (fraction: number) => void;
  /** Percent 0..100 of a queued first inspect. */
  onProgress?: (percent: number) => void;
}

export interface CreatedSession {
  sessionId: string;
  inspect: InspectResult;
}

export async function createSession(
  file: File | Blob,
  options: CreateSessionOptions = {},
): Promise<CreatedSession> {
  const { password, fileId, signal, onUploadProgress, onProgress } = options;
  const form = new FormData();
  if (password) form.append("password", password);
  if (fileId) form.append("fileId", fileId);
  form.append("file", file, file instanceof File ? file.name : "document.pdf");
  const answer = await postFormXhr(`${base()}/session`, form, signal, onUploadProgress);
  if (answer.status >= 400 || answer.status === 0)
    throw errorFromAnswer(answer.status, answer.body);
  const body = asRecord(answer.body);
  const sessionId = String(body.sessionId);
  if (answer.status !== 202) return { sessionId, inspect: body.inspect as InspectResult };
  try {
    const result = await settleReadJob(sessionId, body, signal, onProgress);
    return { sessionId, inspect: result.inspect as InspectResult };
  } catch (err) {
    // The route keeps a 202's session; one nobody will use is dead weight against the cap.
    void deleteSession(sessionId).catch(() => {});
    throw err;
  }
}

/** Inspect pages `from..to` (inclusive, at most 20). */
export function inspectPages(
  sessionId: string,
  from: number,
  to: number,
  signal?: AbortSignal,
): Promise<InspectResult> {
  return serial(sessionId, signal, async () => {
    const { status, body } = await sendJson(
      sessionUrl(sessionId, `/inspect?from=${from}&to=${to}`),
      { method: "GET" },
      signal,
    );
    const result = status === 202 ? await settleReadJob(sessionId, body, signal) : body;
    return result.inspect as InspectResult;
  });
}

/** Inspect pages `from..to` (inclusive, at most 20) of an inserted PDF asset. */
export function inspectAssetPages(
  sessionId: string,
  assetId: string,
  from: number,
  to: number,
  signal?: AbortSignal,
): Promise<InspectResult> {
  return serial(sessionId, signal, async () => {
    const { status, body } = await sendJson(
      sessionUrl(sessionId, `/assets/${encodeURIComponent(assetId)}/inspect?from=${from}&to=${to}`),
      { method: "GET" },
      signal,
    );
    const result = status === 202 ? await settleReadJob(sessionId, body, signal) : body;
    return result.inspect as InspectResult;
  });
}

export interface UploadedAsset {
  assetId: string;
  /** Present for kind "pdf". */
  inspect?: InspectResult;
}

/** The kind field goes before the file: the server picks the size cap from it. */
export async function uploadAsset(
  sessionId: string,
  file: File | Blob,
  kind: AssetKind,
  signal?: AbortSignal,
): Promise<UploadedAsset> {
  const form = new FormData();
  form.append("kind", kind);
  form.append("file", file, file instanceof File ? file.name : "asset");
  const post = async (): Promise<UploadedAsset> => {
    const { status, body } = await sendJson(
      sessionUrl(sessionId, "/assets"),
      { method: "POST", body: form },
      signal,
    );
    const result = status === 202 ? await settleReadJob(sessionId, body, signal) : body;
    return {
      assetId: String(result.assetId ?? body.assetId),
      ...(result.inspect ? { inspect: result.inspect as InspectResult } : {}),
    };
  };
  // An inserted PDF runs an inspect job; the other kinds do not.
  return kind === "pdf" ? serial(sessionId, signal, post) : post();
}

/** The session's current source PDF (decrypted, and OCR'd after runOcr). */
export async function getSource(sessionId: string, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await send(sessionUrl(sessionId, "/source"), { method: "GET" }, signal);
  if (!res.ok) throw errorFromAnswer(res.status, await readJson(res), "SESSION_NOT_FOUND");
  return new Uint8Array(await res.arrayBuffer());
}

export async function deleteSession(sessionId: string): Promise<void> {
  const res = await send(sessionUrl(sessionId), { method: "DELETE" });
  // Already gone is the goal.
  if (!res.ok && res.status !== 404) {
    throw errorFromAnswer(res.status, await readJson(res), "SESSION_NOT_FOUND");
  }
}

/**
 * End a session as the page goes away (tab closed, reload, navigation off the
 * app). React cleanup never runs then, and each user may hold only a few
 * sessions, so an orphan would block the next open until the sweep. A
 * keepalive request survives the unload; failure has nobody to tell.
 */
export function deleteSessionOnUnload(sessionId: string): void {
  try {
    void fetch(sessionUrl(sessionId), {
      method: "DELETE",
      keepalive: true,
      headers: formatHeaders(),
    }).catch(() => {});
  } catch {
    // A browser refusing the request mid-unload is the same as it failing.
  }
}

export interface SignatureInfo {
  field: string;
  signer: string | null;
  signedAt: string | null;
  intact: boolean;
  coversWholeDocument: boolean;
  modifiedAfter: boolean;
  modificationLevel: number | null;
  trusted: boolean;
}

export function listSignatures(
  sessionId: string,
  signal?: AbortSignal,
): Promise<{ signatures: SignatureInfo[] }> {
  return serial(sessionId, signal, async () => {
    const { status, body } = await sendJson(
      sessionUrl(sessionId, "/signatures"),
      { method: "GET" },
      signal,
    );
    const result = status === 202 ? await settleReadJob(sessionId, body, signal) : body;
    return result as { signatures: SignatureInfo[] };
  });
}

export interface OcrResult {
  ocr: Record<string, unknown>;
  inspect: InspectResult;
}

/** OCR replaces the session's source with a text-layer copy; pages must be inspected again. */
export function runOcr(
  sessionId: string,
  language: string,
  options: { signal?: AbortSignal; onProgress?: (percent: number) => void } = {},
): Promise<OcrResult> {
  const { signal, onProgress } = options;
  return serial(sessionId, signal, async () => {
    const { status, body } = await sendJson(
      sessionUrl(sessionId, "/ocr"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language }),
      },
      signal,
    );
    const result = status === 202 ? await settleReadJob(sessionId, body, signal, onProgress) : body;
    return result as unknown as OcrResult;
  });
}

export interface ApplyOptions {
  fileId?: string;
  saveMode?: LibrarySaveMode;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

export interface ApplyResult {
  downloadUrl: string;
  savedFileId: string | null;
  warnings: ApplyWarning[];
  replaceSkipped: number;
  readOnlyFilled: string[];
  /** Set when the library save failed after a good render. */
  autoSaveError?: string;
}

function toApplyResult(raw: unknown): ApplyResult {
  const data = resolveServerUrls(asRecord(raw));
  if (typeof data.downloadUrl !== "string") throw new PdfEditorError("INVALID_RESPONSE", 502);
  return {
    downloadUrl: data.downloadUrl,
    savedFileId: typeof data.savedFileId === "string" ? data.savedFileId : null,
    warnings: Array.isArray(data.warnings) ? (data.warnings as ApplyWarning[]) : [],
    replaceSkipped: typeof data.replaceSkipped === "number" ? data.replaceSkipped : 0,
    readOnlyFilled: Array.isArray(data.readOnlyFilled) ? (data.readOnlyFilled as string[]) : [],
    ...(typeof data.autoSaveError === "string" ? { autoSaveError: data.autoSaveError } : {}),
  };
}

export async function applyEdits(
  sessionId: string,
  doc: EditDocument,
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  const { fileId, saveMode, signal, onProgress } = options;
  const json = JSON.stringify(doc);
  const form = new FormData();
  form.append("sessionId", sessionId);
  form.append("clientJobId", safeRandomUUID());
  if (fileId) {
    form.append("fileId", fileId);
    form.append("saveMode", saveMode ?? "new");
  }
  if (opsExceedField(json)) {
    form.append("ops", new Blob([json], { type: "application/json" }), "ops.json");
  } else {
    form.append("ops", json);
  }
  const { status, body } = await sendJson(base(), { method: "POST", body: form }, signal);
  if (status !== 202) return toApplyResult(body);
  return toApplyResult(await followJob(body, signal, onProgress));
}

/** URL of a catalog font file, for @font-face in the browser preview. */
export function fontUrl(fontId: string, style: string): string {
  return `${base()}/fonts/${encodeURIComponent(fontId)}/${encodeURIComponent(style)}`;
}

/** A catalog font file's bytes, or null when the server does not have it installed (404). */
export async function fetchFontData(
  fontId: string,
  style: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer | null> {
  const res = await send(fontUrl(fontId, style), { method: "GET" }, signal);
  if (res.status === 404) return null;
  if (!res.ok) throw errorFromAnswer(res.status, await readJson(res));
  return res.arrayBuffer();
}
