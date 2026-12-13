import { randomUUID } from "node:crypto";
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { type CatalogTool, toolApiPath } from "./catalog.js";
import { authError, CliError, EXIT, usageError } from "./errors.js";
import type { Reporter } from "./reporter.js";

export interface JobProgress {
  percent: number;
  stage?: string;
}

export interface JobStatusPayload {
  jobId: string;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  createdAt?: string;
  progress?: JobProgress;
  result?: Record<string, unknown> & { downloadUrl?: string };
  error?: { message: string; code?: string };
}

export interface ExecuteResult {
  jobId: string;
  status: "completed";
  /** Final server payload: the 200 body, or the job record's result on the 202 path. */
  payload: Record<string, unknown>;
  downloadUrl?: string;
}

export interface DownloadResult {
  path: string;
  bytes: number;
}

/** One file of the user library, as the API serializes it. */
export interface LibraryFile {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  version: number;
  parentId: string | null;
  toolChain: string[];
  createdAt: string;
}

export interface LibraryPage {
  files: LibraryFile[];
  total: number;
  limit: number;
  offset: number;
}

/** A batch answer: the ZIP is in memory on the sync path, a job URL on the queued one. */
export interface BatchResult {
  jobId: string;
  zip?: { bytes: Buffer; filename: string };
  downloadUrl?: string;
  /** Upload filenames in the order the server indexes them. */
  filenames: string[];
  fileResults: Record<string, string>;
  fileNotes: Record<string, unknown>;
  fileErrors: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/** A file part prepared for upload, before its bytes are read. */
interface UploadFile {
  filename: string;
  read: () => Promise<Buffer>;
}

interface ErrorBody {
  error?: string;
  details?: unknown;
  code?: string;
}

const POLL_INITIAL_MS = 250;
const POLL_MAX_MS = 2000;

export interface ClientOptions {
  baseUrl: string;
  apiKey: string;
  requestTimeoutMs: number;
  fetchImpl?: typeof fetch;
}

export interface ExecuteOptions {
  inputs: string[];
  reporter: Reporter;
  settings?: unknown;
  saveMode?: string;
  /** How long to follow a 202 job before giving up. */
  timeoutMs: number;
}

export interface BatchOptions {
  inputs: string[];
  reporter: Reporter;
  settings?: unknown;
  /** Library file ids to send alongside the local inputs. */
  libraryIds?: string[];
  /** How long to follow a 202 job before giving up. */
  timeoutMs: number;
}

export class SnapotterClient {
  private readonly baseUrl: URL;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: ClientOptions) {
    this.baseUrl = new URL(options.baseUrl);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /**
   * The API answers with root-relative "/api/..." paths whatever the
   * deployment path is, so a server behind /snapotter needs that prefix put
   * back. Absolute URLs pass through untouched.
   */
  private url(pathOrUrl: string): URL {
    if (/^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl)) return new URL(pathOrUrl);
    const prefix = this.baseUrl.pathname === "/" ? "" : this.baseUrl.pathname.replace(/\/+$/, "");
    const path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
    const already = prefix.length > 0 && path.startsWith(`${prefix}/`);
    return new URL(`${already ? "" : prefix}${path}`, this.baseUrl.origin);
  }

  private async request(
    pathOrUrl: string,
    init: RequestInit = {},
    timeoutMs: number = this.options.requestTimeoutMs,
  ): Promise<Response> {
    const url = this.url(pathOrUrl);
    const headers = new Headers(init.headers);
    // Only send the key to the configured server. A tool result can carry an
    // absolute URL (object storage), and forwarding Authorization there would
    // hand the credential to another origin.
    if (url.origin === this.baseUrl.origin) {
      headers.set("authorization", `Bearer ${this.options.apiKey}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, headers, signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new CliError(
          `Request to ${this.options.baseUrl} timed out after ${Math.round(timeoutMs / 1000)}s.`,
          EXIT.timeout,
          { hint: "Raise --request-timeout for slow uploads or slow networks." },
        );
      }
      const cause = err instanceof Error ? err.message : String(err);
      throw new CliError(`Could not reach ${this.options.baseUrl}: ${cause}`, EXIT.server, {
        hint: "Check the URL with `snapotter config show` and that the server is running.",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async readError(res: Response): Promise<CliError> {
    let body: ErrorBody = {};
    try {
      body = (await res.json()) as ErrorBody;
    } catch {
      // A proxy or a crash can answer HTML; the status still tells the story.
    }
    const base = body.error ?? `Request failed with HTTP ${res.status}`;
    const detail =
      typeof body.details === "string"
        ? ` ${body.details}`
        : body.details && typeof body.details === "object"
          ? ` ${JSON.stringify(body.details)}`
          : "";
    const message = `${base}${detail}`;
    if (res.status === 401) {
      // The auth middleware words a bad key as a session problem; name the
      // thing the caller actually configured.
      const rejection = this.options.apiKey.startsWith("si_")
        ? `The API key was rejected (HTTP 401). ${message}`
        : message;
      return authError(rejection);
    }
    if (res.status === 403) return authError(message);
    const hint =
      res.status === 429
        ? "The server rate limit rejected the request. Retry after the period in Retry-After."
        : res.status === 413
          ? "The file is larger than the server's MAX_UPLOAD_SIZE_MB."
          : undefined;
    return new CliError(message, EXIT.server, {
      hint,
      details: { status: res.status, code: body.code },
    });
  }

  private async readJson<T>(res: Response): Promise<T> {
    if (!res.ok) throw await this.readError(res);
    try {
      return (await res.json()) as T;
    } catch {
      throw new CliError(
        `The server answered ${res.status} with a body that is not JSON.`,
        EXIT.server,
      );
    }
  }

  private async postMultipart(
    path: string,
    fields: Array<{ name: string; value: string }>,
    fileField: string,
    files: UploadFile[],
    onUpload: (filename: string) => void,
  ): Promise<Response> {
    const form = new FormData();
    for (const field of fields) form.append(field.name, field.value);
    for (const file of files) {
      onUpload(file.filename);
      const buffer = await file.read();
      form.append(fileField, new Blob([new Uint8Array(buffer)]), file.filename);
    }
    return this.request(path, { method: "POST", body: form });
  }

  async executeTool(tool: CatalogTool, options: ExecuteOptions): Promise<ExecuteResult> {
    return this.execute(
      toolApiPath(tool),
      { name: "settings", value: JSON.stringify(options.settings ?? {}) },
      "file",
      options,
    );
  }

  async executePipeline(pipeline: unknown, options: ExecuteOptions): Promise<ExecuteResult> {
    return this.execute(
      "/api/v1/pipeline/execute",
      { name: "pipeline", value: JSON.stringify(pipeline) },
      "file",
      options,
    );
  }

  async executePath(path: string, options: ExecuteOptions): Promise<ExecuteResult> {
    return this.execute(
      path,
      { name: "settings", value: JSON.stringify(options.settings ?? {}) },
      "file",
      options,
    );
  }

  private async execute(
    path: string,
    field: { name: string; value: string },
    fileField: string,
    options: ExecuteOptions,
  ): Promise<ExecuteResult> {
    if (options.inputs.length === 0) {
      throw usageError("No input file given.", "Pass one or more files after the tool name.");
    }
    const fields = [field];
    if (options.saveMode) fields.push({ name: "saveMode", value: options.saveMode });
    const res = await this.postMultipart(
      path,
      fields,
      fileField,
      options.inputs.map(localUpload),
      (filename) => options.reporter.info(`Uploading ${filename}`),
    );
    const body = await this.readJson<Record<string, unknown>>(res);

    if (res.status === 200) {
      const downloadUrl = typeof body.downloadUrl === "string" ? body.downloadUrl : undefined;
      return { jobId: String(body.jobId ?? ""), status: "completed", payload: body, downloadUrl };
    }

    // Long tools and expired sync windows answer 202 with the job to follow.
    const jobId = typeof body.jobId === "string" ? body.jobId : "";
    if (!jobId) {
      throw new CliError("The server accepted the upload but returned no job id.", EXIT.server);
    }
    options.reporter.info(`Queued job ${jobId}`);
    return this.waitForJob(jobId, options.reporter, options.timeoutMs);
  }

  /**
   * POST /api/v1/tools/:section/:toolId/batch. The sync answer is the ZIP
   * itself (`application/zip`, per-file outcome in `X-File-*` headers); the
   * queued answer is the same 202 job contract the single-file route uses.
   */
  async executeBatch(tool: CatalogTool, options: BatchOptions): Promise<BatchResult> {
    const files = [...options.inputs.map(localUpload)];
    for (const id of options.libraryIds ?? []) files.push(await this.libraryUpload(id));
    if (files.length === 0) {
      throw usageError(
        "No input file given.",
        "Pass one or more files, or --library <id> for a file already in the library.",
      );
    }
    const filenames = files.map((file) => file.filename);

    const fields = [{ name: "settings", value: JSON.stringify(options.settings ?? {}) }];
    const res = await this.postMultipart(
      `${toolApiPath(tool)}/batch`,
      fields,
      "files",
      files,
      (filename) => options.reporter.info(`Uploading ${filename}`),
    );

    const contentType = res.headers.get("content-type") ?? "";
    if (res.status === 200 && !contentType.includes("application/json")) {
      const bytes = Buffer.from(await res.arrayBuffer());
      const jobId = res.headers.get("x-job-id") ?? "";
      const fileResults = stringMap(decodeHeaderMap(res.headers.get("x-file-results")));
      const fileNotes = recordMap(decodeHeaderMap(res.headers.get("x-file-notes")));
      const fileErrors = recordMap(decodeHeaderMap(res.headers.get("x-file-errors")));
      const filename =
        filenameFromDisposition(res.headers.get("content-disposition")) ||
        (jobId ? `batch-${jobId}.zip` : "snapotter-batch.zip");
      return {
        jobId,
        zip: { bytes, filename },
        filenames,
        fileResults,
        fileNotes,
        fileErrors,
        payload: { fileResults, fileNotes, fileErrors, processedSize: bytes.length },
      };
    }

    const body = await this.readJson<Record<string, unknown>>(res);
    const jobId = typeof body.jobId === "string" ? body.jobId : "";
    if (!jobId) {
      throw new CliError("The server accepted the batch but returned no job id.", EXIT.server);
    }
    options.reporter.info(`Queued batch job ${jobId}`);
    const settled = await this.waitForJob(jobId, options.reporter, options.timeoutMs);
    return {
      jobId,
      downloadUrl: settled.downloadUrl,
      filenames,
      fileResults: stringMap(settled.payload.fileResults),
      fileNotes: recordMap(settled.payload.fileNotes),
      fileErrors: recordMap(settled.payload.fileErrors),
      payload: settled.payload,
    };
  }

  async getJob(jobId: string): Promise<JobStatusPayload> {
    const res = await this.request(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
    return this.readJson<JobStatusPayload>(res);
  }

  /** Poll the status endpoint until the job settles, the deadline passes, or it fails. */
  async waitForJob(
    jobId: string,
    reporter: Reporter,
    timeoutMs: number,
    initial?: JobStatusPayload,
  ): Promise<ExecuteResult> {
    const deadline = Date.now() + timeoutMs;
    let delay = POLL_INITIAL_MS;
    let job = initial ?? (await this.getJob(jobId));

    for (;;) {
      const status = job.status;
      if (status === "completed") {
        const payload = job.result ?? {};
        const downloadUrl =
          typeof payload.downloadUrl === "string" ? payload.downloadUrl : undefined;
        return { jobId, status: "completed", payload, downloadUrl };
      }
      if (status === "failed" || status === "canceled") {
        const message = job.error?.message ?? `Job ${jobId} ${status}.`;
        throw new CliError(message, EXIT.jobFailed, {
          details: { code: job.error?.code, jobId },
          hint: `Inspect the job with \`snapotter job ${jobId} --json\`.`,
        });
      }

      reporter.progress(job.progress?.percent ?? 0, job.progress?.stage);
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new CliError(
          `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for job ${jobId}.`,
          EXIT.timeout,
          {
            details: { jobId },
            hint: `The job may still be running. Wait for it with \`snapotter job ${jobId} --wait --output <file>\`.`,
          },
        );
      }
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, POLL_MAX_MS);
      job = await this.getJob(jobId);
    }
  }

  async download(
    downloadUrl: string,
    options: { output?: string; force: boolean; cwd: string; filename?: string },
  ): Promise<DownloadResult> {
    const bytes = await this.fetchBytes(downloadUrl);
    const filename = options.filename ?? filenameFromUrl(this.url(downloadUrl));
    return this.saveBytes(bytes, {
      output: options.output,
      force: options.force,
      cwd: options.cwd,
      filename,
    });
  }

  /**
   * Writes bytes already in hand (a sync batch ZIP) through the same
   * exists-check and atomic rename a download uses.
   */
  async saveBytes(
    bytes: Buffer,
    options: { output?: string; force: boolean; cwd: string; filename: string },
  ): Promise<DownloadResult> {
    const target = await resolveTarget(options.output, options.filename, options.cwd);
    if (!options.force) {
      const existing = await stat(target).catch(() => null);
      if (existing) {
        throw usageError(`${target} already exists.`, "Pass --force to overwrite it.");
      }
    }

    const temp = `${target}.part-${randomUUID()}`;
    try {
      await writeFile(temp, bytes);
      await rename(temp, target);
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw new CliError(`Could not write ${target}: ${(err as Error).message}`, EXIT.unexpected);
    }
    return { path: target, bytes: bytes.length };
  }

  /** GET /api/v1/files, the library's latest version of each file chain. */
  async listFiles(
    options: { search?: string; limit?: number; offset?: number } = {},
  ): Promise<LibraryPage> {
    const params = new URLSearchParams();
    if (options.search !== undefined) params.set("search", options.search);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.offset !== undefined) params.set("offset", String(options.offset));
    const query = params.toString();
    const res = await this.request(`/api/v1/files${query ? `?${query}` : ""}`);
    return this.readJson<LibraryPage>(res);
  }

  async getFile(id: string): Promise<{ file: LibraryFile; versions: LibraryFile[] }> {
    const res = await this.request(`/api/v1/files/${encodeURIComponent(id)}`);
    return this.readJson<{ file: LibraryFile; versions: LibraryFile[] }>(res);
  }

  async uploadFiles(
    inputs: string[],
    options: { toolId?: string; reporter: Reporter },
  ): Promise<{ files: LibraryFile[] }> {
    if (inputs.length === 0) {
      throw usageError("No files given.", "Usage: snapotter files upload <file>...");
    }
    const fields = options.toolId ? [{ name: "toolId", value: options.toolId }] : [];
    const res = await this.postMultipart(
      "/api/v1/files/upload",
      fields,
      "file",
      inputs.map(localUpload),
      (filename) => options.reporter.info(`Uploading ${filename}`),
    );
    return this.readJson<{ files: LibraryFile[] }>(res);
  }

  /**
   * Library files have no public "download by name" route, so the metadata is
   * read first: it carries the stored filename, and a download can then land
   * under it instead of the id's last path segment.
   */
  async downloadFile(
    id: string,
    options: { output?: string; force: boolean; cwd: string },
  ): Promise<DownloadResult & { file: LibraryFile }> {
    const { file } = await this.getFile(id);
    const bytes = await this.fetchBytes(`/api/v1/files/${encodeURIComponent(id)}/download`);
    const saved = await this.saveBytes(bytes, {
      output: options.output,
      force: options.force,
      cwd: options.cwd,
      // The server sanitizes upload names; basename here keeps a hostile or
      // older row from naming a path outside the output directory.
      filename: basename(file.originalName),
    });
    return { ...saved, file };
  }

  async deleteFiles(ids: string[]): Promise<{ deleted: number }> {
    const res = await this.request("/api/v1/files", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    return this.readJson<{ deleted: number }>(res);
  }

  /** A library id as a batch input: the stored name, read from storage on send. */
  private async libraryUpload(id: string): Promise<UploadFile> {
    const { file } = await this.getFile(id);
    return {
      filename: file.originalName,
      read: () => this.fetchBytes(`/api/v1/files/${encodeURIComponent(id)}/download`),
    };
  }

  private async fetchBytes(pathOrUrl: string): Promise<Buffer> {
    // Downloads get a floor above the per-request default: a large ZIP or video
    // can legitimately take longer than an API call.
    const res = await this.request(pathOrUrl, {}, Math.max(this.options.requestTimeoutMs, 60_000));
    if (!res.ok) throw await this.readError(res);
    return Buffer.from(await res.arrayBuffer());
  }
}

function localUpload(input: string): UploadFile {
  return {
    filename: basename(input),
    read: () =>
      readFile(input).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") throw usageError(`No such file: ${input}`);
        throw new CliError(`Could not read ${input}: ${err.message}`, EXIT.unexpected);
      }),
  };
}

/** `X-File-Results` and friends are percent-encoded JSON objects. */
function decodeHeaderMap(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function filenameFromDisposition(raw: string | null): string | undefined {
  const match = raw ? /filename="([^"]+)"/.exec(raw) : null;
  if (!match) return undefined;
  try {
    return basename(decodeURIComponent(match[1]));
  } catch {
    return basename(match[1]);
  }
}

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, string>;
}

function recordMap(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function resolveTarget(
  output: string | undefined,
  filename: string,
  cwd: string,
): Promise<string> {
  if (!output) return resolve(cwd, filename);
  const target = resolve(cwd, output);
  const existing = await stat(target).catch(() => null);
  return existing?.isDirectory() ? resolve(target, filename) : target;
}

/** The last path segment, decoded, kept to a bare filename. */
export function filenameFromUrl(url: URL): string {
  const segment = url.pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep the raw segment when it is not valid percent-encoding.
  }
  const safe = Array.from(basename(decoded))
    .filter((char) => char.charCodeAt(0) >= 32)
    .join("");
  return safe.length > 0 && safe !== "." && safe !== ".." ? safe : "snapotter-output";
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}
