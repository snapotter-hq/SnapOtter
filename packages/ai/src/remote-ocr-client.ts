import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SafeError, sanitizeFeatureVersion } from "@snapotter/shared";
import { aiLog } from "./log.js";
import {
  assertRemoteResponseOk,
  malformedRemoteResponse,
  parseRemoteOcrProviders,
  postRemoteFrame,
  preflightRemoteCapabilities,
  type RawHttpResponse,
  RemoteAiBundleMissingError,
  type RemoteAiConfig,
  type RemoteFrameBody,
  splitRemoteFrame,
} from "./remote-client.js";
import type { OcrRuntimeTarget } from "./runtime-state.js";

export interface RemoteOcrRunResult {
  result: unknown;
  runtime: {
    generation: string;
    artifactVersion: string;
    target: OcrRuntimeTarget;
    providers: readonly string[];
    models: Readonly<Record<string, string>>;
  };
}

export type RemoteOcrLimitCode = "ocr_too_many_pages" | "ocr_input_too_large" | "payload_too_large";

function isRemoteOcrLimitCode(code: string | undefined): code is RemoteOcrLimitCode {
  return (
    code === "ocr_too_many_pages" || code === "ocr_input_too_large" || code === "payload_too_large"
  );
}

/**
 * The worker refused an Accurate OCR request because of one of its own hard
 * limits. Callers decide whether that should fall back to the local runtime.
 */
export class RemoteOcrLimitExceededError extends Error {
  readonly workerCode: RemoteOcrLimitCode;

  constructor(workerCode: RemoteOcrLimitCode) {
    super(`Remote AI worker refused the Accurate OCR request (${workerCode})`);
    this.name = "RemoteOcrLimitExceededError";
    this.workerCode = workerCode;
  }
}

/**
 * The worker's Accurate OCR queue is full (503 ocr_busy). Callers decide
 * whether that should fall back to the local runtime.
 */
export class RemoteOcrBusyError extends Error {
  constructor() {
    super("Remote AI worker refused the Accurate OCR request (ocr_busy)");
    this.name = "RemoteOcrBusyError";
  }
}

interface RemoteOcrRequest {
  header: Record<string, unknown>;
  inputPaths: string[];
  /** Local directory the caller wants searchable-PDF pages written to. */
  pdfOutputDir?: string;
  pages: ReadonlySet<number>;
}

// The worker bounds its own child's stdout at 8 MiB and the text layers at
// 64 MiB in total, so a larger response is not one it built.
const MAX_OCR_RESPONSE_BYTES = (8 + 64 + 1) * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidRequest(message: string): Error {
  return new Error(`Accurate OCR remote request is invalid: ${message}`);
}

function parseJsonArg(raw: string | undefined, label: string): unknown {
  try {
    return JSON.parse(raw ?? "");
  } catch {
    throw invalidRequest(`${label} is not JSON`);
  }
}

/**
 * Turns the local runtime's argv (paths on this host) into a request the worker
 * can run: the PNGs travel as blobs and are named by slot, and the caller's
 * output directory stays here, replaced by a flag asking for the text layers.
 */
function planRequest(script: "ocr" | "ocr_pdf", args: readonly string[]): RemoteOcrRequest {
  const rawSettings = parseJsonArg(args[1], "settings");
  if (!isRecord(rawSettings)) throw invalidRequest("settings must be an object");
  const { pdfOutputDir, ...settings } = rawSettings;

  if (script === "ocr") {
    if (!args[0]) throw invalidRequest("input path is missing");
    return {
      header: { script, settings, input: "in_0" },
      inputPaths: [args[0]],
      pages: new Set(),
    };
  }

  const rawPages = parseJsonArg(args[0], "pages");
  if (!Array.isArray(rawPages) || rawPages.length === 0) {
    throw invalidRequest("pages must be a non-empty list");
  }
  const inputPaths: string[] = [];
  const pages = new Set<number>();
  const wirePages = rawPages.map((entry, index) => {
    if (!isRecord(entry) || typeof entry.path !== "string" || !Number.isInteger(entry.page)) {
      throw invalidRequest("every page needs a number and a path");
    }
    inputPaths.push(entry.path);
    pages.add(entry.page as number);
    return {
      page: entry.page,
      slot: `in_${index}`,
      ...(entry.dpi !== undefined && { dpi: entry.dpi }),
    };
  });
  const wantsPdf = typeof pdfOutputDir === "string" && pdfOutputDir !== "";
  return {
    header: { script, settings, pages: wirePages, ...(wantsPdf && { pdfOutput: true }) },
    inputPaths,
    pdfOutputDir: wantsPdf ? pdfOutputDir : undefined,
    pages,
  };
}

async function buildFrame(request: RemoteOcrRequest, timeoutMs: number): Promise<RemoteFrameBody> {
  const stats = await Promise.all(request.inputPaths.map((path) => stat(path)));
  const headerBytes = Buffer.from(
    JSON.stringify({
      ...request.header,
      timeoutMs,
      files: stats.map((info, index) => ({
        slot: `in_${index}`,
        filename: `input_${index}.png`,
        size: info.size,
      })),
    }),
    "utf-8",
  );
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(headerBytes.byteLength, 0);
  const fileParts = stats.map((info, index) => ({
    path: request.inputPaths[index] ?? "",
    size: info.size,
  }));
  return {
    parts: [prefix, headerBytes, ...fileParts],
  };
}

function workerError(resp: RawHttpResponse): { code?: string; reason?: string } {
  try {
    const parsed: unknown = JSON.parse(resp.body.toString("utf-8"));
    if (!isRecord(parsed)) return {};
    return {
      code: typeof parsed.error === "string" ? parsed.error : undefined,
      // One of the worker's reason tokens; anything else is not worth logging.
      reason:
        typeof parsed.reason === "string" && /^[a-z-]{1,40}$/.test(parsed.reason)
          ? parsed.reason
          : undefined,
    };
  } catch {
    return {};
  }
}

function parseRuntime(raw: unknown): RemoteOcrRunResult["runtime"] {
  if (!isRecord(raw)) {
    throw malformedRemoteResponse("Remote AI worker returned an invalid OCR runtime summary");
  }
  const generation = sanitizeFeatureVersion(raw.generation);
  const artifactVersion = sanitizeFeatureVersion(raw.artifactVersion);
  const providers = parseRemoteOcrProviders(raw.providers);
  if (
    generation === undefined ||
    artifactVersion === undefined ||
    providers === undefined ||
    (raw.target !== "linux-amd64-cpu-py312" && raw.target !== "linux-arm64-cpu-py312") ||
    !isRecord(raw.models) ||
    !Object.values(raw.models).every((digest) => typeof digest === "string")
  ) {
    throw malformedRemoteResponse("Remote AI worker returned an invalid OCR runtime summary");
  }
  return {
    generation,
    artifactVersion,
    target: raw.target,
    providers,
    models: raw.models as Record<string, string>,
  };
}

/**
 * Runs one Accurate OCR request on the remote worker's runtime and resolves
 * with what the local runtime would have returned for the same argv, with
 * any searchable-PDF pages written under the caller's own output directory.
 *
 * Throws RemoteAiUnreachableError when the worker cannot be reached,
 * RemoteAiBundleMissingError("ocr") when it has no usable runtime,
 * RemoteOcrLimitExceededError when one of the worker's own OCR limits refused
 * the request, and RemoteOcrBusyError when its OCR queue is full. All four are
 * signals callers use to decide on local fallback.
 */
export async function executeRemoteOcr(
  config: RemoteAiConfig,
  script: "ocr" | "ocr_pdf",
  args: readonly string[],
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<RemoteOcrRunResult> {
  const caps = await preflightRemoteCapabilities(config, options.signal);
  if (!caps.ocrRuntime) throw new RemoteAiBundleMissingError("ocr");

  const request = planRequest(script, args);
  const frame = await buildFrame(request, options.timeoutMs);
  const resp = await postRemoteFrame(config, "/v1/ocr", frame, {
    timeoutMs: options.timeoutMs,
    maxResponseBytes: MAX_OCR_RESPONSE_BYTES,
    signal: options.signal,
  });

  const refusal =
    resp.statusCode === 409 ||
    resp.statusCode === 413 ||
    resp.statusCode === 503 ||
    resp.statusCode === 504
      ? workerError(resp)
      : {};
  // The runtime can be removed, replaced or found broken between the probe and
  // the run. The caller reports that as "not installed", so the worker's own
  // reason is logged here, where an operator can find it.
  if (resp.statusCode === 409 && refusal.code === "ocr_runtime_unavailable") {
    aiLog.warn(
      `[bridge] Remote AI worker at ${config.origin} advertised an Accurate OCR runtime and then refused to run it (${refusal.reason ?? "no reason given"}); the worker's log has the detail`,
    );
    throw new RemoteAiBundleMissingError("ocr");
  }
  // A 504 the worker wrote itself is its child running out of time. One from a
  // proxy in front of it carries no such code and means the worker is down.
  if (resp.statusCode === 504 && refusal.code === "ocr_runtime_timeout") {
    throw new SafeError("Python script timed out", { kind: "operational", code: "timeout" });
  }
  // A 503 the worker wrote itself is its OCR queue being full, not an outage.
  if (resp.statusCode === 503 && refusal.code === "ocr_busy") {
    throw new RemoteOcrBusyError();
  }
  if (resp.statusCode === 413 && isRemoteOcrLimitCode(refusal.code)) {
    throw new RemoteOcrLimitExceededError(refusal.code);
  }
  assertRemoteResponseOk(config, resp);

  const { header, payload } = splitRemoteFrame(resp.body);
  if (!isRecord(header) || typeof header.ok !== "boolean") {
    throw malformedRemoteResponse("Remote AI worker returned an invalid OCR frame header");
  }
  // The child's own error comes first: a summary that fails to parse must
  // not hide what actually went wrong.
  if (!header.ok) {
    const error = isRecord(header.error) ? header.error : {};
    const code = typeof error.code === "string" ? error.code : "unknown";
    const message = typeof error.message === "string" ? error.message : "";
    throw new Error(`Accurate OCR runtime failed (${code}): ${message}`);
  }
  const runtime = parseRuntime(header.runtime);

  const resultSize = header.resultSize;
  if (
    typeof resultSize !== "number" ||
    !Number.isInteger(resultSize) ||
    resultSize < 0 ||
    resultSize > payload.byteLength
  ) {
    throw malformedRemoteResponse("Remote AI worker OCR result size mismatch");
  }
  let result: unknown;
  try {
    result = JSON.parse(payload.subarray(0, resultSize).toString("utf-8"));
  } catch {
    throw malformedRemoteResponse("Remote AI worker returned malformed OCR result JSON");
  }

  const pdfPages = Array.isArray(header.pdfPages) ? header.pdfPages : [];
  const written: Array<{ page: number; path: string }> = [];
  let offset = resultSize;
  for (const entry of pdfPages) {
    const page = isRecord(entry) ? entry.page : undefined;
    const size = isRecord(entry) ? entry.size : undefined;
    if (
      typeof page !== "number" ||
      !request.pages.has(page) ||
      written.some((done) => done.page === page) ||
      typeof size !== "number" ||
      !Number.isInteger(size) ||
      size < 0 ||
      offset + size > payload.byteLength ||
      !request.pdfOutputDir
    ) {
      throw malformedRemoteResponse("Remote AI worker returned unexpected searchable PDF pages");
    }
    // `page` is one of the integers this request asked for, so the name
    // cannot leave the output directory.
    const path = join(request.pdfOutputDir, `ocr-page-${page}.pdf`);
    await writeFile(path, payload.subarray(offset, offset + size));
    written.push({ page, path });
    offset += size;
  }
  if (offset !== payload.byteLength) {
    throw malformedRemoteResponse("Remote AI worker frame contained trailing bytes");
  }
  if (written.length > 0) {
    if (!isRecord(result)) {
      throw malformedRemoteResponse("Remote AI worker returned malformed OCR result JSON");
    }
    result.pdfPages = written;
  }

  return { result, runtime };
}
