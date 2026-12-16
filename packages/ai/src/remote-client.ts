import { readFile, writeFile } from "node:fs/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { basename, dirname, join, resolve, sep } from "node:path";
import { context, propagation } from "@opentelemetry/api";
import { SafeError } from "@snapotter/shared";
import { type GpuFrameworks, SCRIPT_BUNDLE_MAP } from "./feature-gate.js";
import { aiLog } from "./log.js";

export const BINARY_FRAME_CONTENT_TYPE = "application/x-snapotter-ai-v1";
export const DEFAULT_REMOTE_CONNECT_TIMEOUT_MS = 15_000;

const REMOTE_CAPS_OK_TTL_MS = 15_000;
const REMOTE_CAPS_FAIL_TTL_MS = 3_000;
const REMOTE_RUN_PREFLIGHT_FRESH_MS = 2_000;
const MAX_CAPABILITIES_RESPONSE_BYTES = 1024 * 1024;
const MAX_FRAME_HEADER_BYTES = 1024 * 1024;
const AI_DISPATCHER_BUNDLES = new Set(Object.values(SCRIPT_BUNDLE_MAP));

export type RemoteAiFallbackMode = "local" | "none";

export interface RemoteAiConfig {
  url: string;
  origin: string;
  token: string;
  connectTimeoutMs: number;
  fallback: RemoteAiFallbackMode;
}

export interface RemoteAiCapabilities {
  reachable: boolean;
  probedAt: number;
  url: string;
  bundles: Record<string, { version?: string; models?: string[] }>;
  installedBundles: Set<string>;
  gpu: boolean;
  gpuFrameworks?: GpuFrameworks;
  memory?: {
    totalBytes: number | null;
    availableBytes: number | null;
  };
}

export class RemoteAiUnreachableError extends Error {
  readonly origin: string;

  constructor(origin: string, detail: string, cause?: unknown) {
    super(detail, cause !== undefined ? { cause } : undefined);
    this.name = "RemoteAiUnreachableError";
    this.origin = origin;
  }
}

export class RemoteAiBundleMissingError extends Error {
  readonly bundleId: string;

  constructor(bundleId: string) {
    super(`Remote AI worker does not have feature bundle "${bundleId}" installed`);
    this.name = "RemoteAiBundleMissingError";
    this.bundleId = bundleId;
  }
}

export function isLoopbackHost(hostname: string): boolean {
  let cleaned = hostname.trim().toLowerCase();
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned === "localhost" || cleaned === "::1") return true;
  if (isIP(cleaned) === 4 && cleaned.startsWith("127.")) return true;
  return false;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function normalizeRemoteAiUrl(raw: string): string {
  const trimmed = stripTrailingSlashes(raw.trim());
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SafeError(
      `AI_REMOTE_URL must be a valid http(s) URL such as http://gpu-host.lan:13590`,
      { kind: "operational", code: "ai-remote-invalid-url", statusCode: 500 },
    );
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.host ||
    parsed.username ||
    parsed.password ||
    /[?#]/.test(trimmed)
  ) {
    throw new SafeError(
      "AI_REMOTE_URL must be an http(s) URL with no credentials, query string, or fragment",
      { kind: "operational", code: "ai-remote-invalid-url", statusCode: 500 },
    );
  }
  return stripTrailingSlashes(`${parsed.protocol}//${parsed.host}${parsed.pathname}`);
}

export function resolveRemoteAiConfig(
  rawEnv: NodeJS.ProcessEnv = process.env,
): RemoteAiConfig | null {
  const rawUrl = rawEnv.AI_REMOTE_URL?.trim() ?? "";
  if (!rawUrl) return null;

  const url = normalizeRemoteAiUrl(rawUrl);
  const parsed = new URL(url);
  const token = (rawEnv.AI_REMOTE_TOKEN ?? "").trim();
  if (!isLoopbackHost(parsed.hostname) && !token) {
    throw new SafeError(
      "AI_REMOTE_TOKEN is required when AI_REMOTE_URL points to a non-loopback host",
      { kind: "operational", code: "ai-remote-auth-required", statusCode: 500 },
    );
  }

  let connectTimeoutMs = DEFAULT_REMOTE_CONNECT_TIMEOUT_MS;
  const rawConnect = rawEnv.AI_REMOTE_CONNECT_TIMEOUT_MS?.trim();
  if (rawConnect) {
    const num = Number(rawConnect);
    if (Number.isFinite(num) && num >= 50) {
      connectTimeoutMs = Math.floor(num);
    }
  }

  const rawFallback = rawEnv.AI_REMOTE_FALLBACK?.trim().toLowerCase() ?? "local";
  const fallback: RemoteAiFallbackMode =
    rawFallback === "none" || rawFallback === "error" || rawFallback === "false" ? "none" : "local";

  return {
    url,
    origin: parsed.origin,
    token,
    connectTimeoutMs,
    fallback,
  };
}

export function isRemoteAiConfigured(rawEnv: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(rawEnv.AI_REMOTE_URL?.trim());
}

let cachedCapabilities: RemoteAiCapabilities | null = null;
let inFlightCapabilitiesProbe: Promise<RemoteAiCapabilities | null> | null = null;

export function resetRemoteAiStateForTests(): void {
  cachedCapabilities = null;
  inFlightCapabilitiesProbe = null;
}

export function getRemoteAiCapabilities(): RemoteAiCapabilities | null {
  const rawUrl = process.env.AI_REMOTE_URL?.trim();
  if (!rawUrl || !cachedCapabilities) return null;
  try {
    const canonical = normalizeRemoteAiUrl(rawUrl);
    if (cachedCapabilities.url !== canonical) return null;
  } catch {
    return null;
  }
  return cachedCapabilities;
}

export function getRemoteInstalledBundles(): ReadonlySet<string> {
  const caps = getRemoteAiCapabilities();
  if (!caps?.reachable) return new Set();
  return caps.installedBundles;
}

function markRemoteUnreachable(url: string): RemoteAiCapabilities {
  const unreachable: RemoteAiCapabilities = {
    reachable: false,
    probedAt: Date.now(),
    url,
    bundles: {},
    installedBundles: new Set(),
    gpu: false,
  };
  cachedCapabilities = unreachable;
  return unreachable;
}

function parseGpuFrameworks(raw: unknown): GpuFrameworks | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: GpuFrameworks = {};
  if (typeof obj.torch === "boolean") out.torch = obj.torch;
  if (typeof obj.onnx === "boolean") out.onnx = obj.onnx;
  if (typeof obj.ctranslate2 === "boolean") out.ctranslate2 = obj.ctranslate2;
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildHeaders(
  config: RemoteAiConfig,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (config.token) {
    headers.Authorization = `Bearer ${config.token}`;
  }
  propagation.inject(context.active(), headers);
  return headers;
}

interface RawHttpResponse {
  statusCode: number;
  contentType: string;
  body: Buffer;
}

function performHttpRequest(opts: {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: Buffer;
  connectTimeoutMs: number;
  totalTimeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}): Promise<RawHttpResponse> {
  return new Promise((resolvePromise, rejectPromise) => {
    if (opts.signal?.aborted) {
      const abortErr = new SafeError("Python script canceled", {
        kind: "operational",
        code: "canceled",
      });
      abortErr.name = "AbortError";
      rejectPromise(abortErr);
      return;
    }

    const parsedUrl = new URL(opts.url);
    const reqFn = parsedUrl.protocol === "https:" ? httpsRequest : httpRequest;
    let settled = false;
    let connected = false;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let totalTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (connectTimer) clearTimeout(connectTimer);
      if (totalTimer) clearTimeout(totalTimer);
      if (onAbort) opts.signal?.removeEventListener("abort", onAbort);
    };

    const settleReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    };

    const settleResolve = (res: RawHttpResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise(res);
    };

    const req = reqFn(
      parsedUrl,
      {
        method: opts.method,
        headers: opts.headers,
      },
      (res: IncomingMessage) => {
        connected = true;
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }
        const statusCode = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer) => {
          totalBytes += chunk.byteLength;
          if (opts.maxResponseBytes && totalBytes > opts.maxResponseBytes) {
            req.destroy();
            settleReject(
              new SafeError("Remote AI worker response exceeded size limit", {
                kind: "operational",
                code: "ai-remote-response-too-large",
                statusCode: 502,
              }),
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          settleResolve({
            statusCode,
            contentType,
            body: Buffer.concat(chunks),
          });
        });

        res.on("error", (err) => {
          settleReject(
            new RemoteAiUnreachableError(
              parsedUrl.origin,
              `Remote AI stream interrupted: ${err.message}`,
              err,
            ),
          );
        });
      },
    );

    const onAbort = () => {
      req.destroy();
      const abortErr = new SafeError("Python script canceled", {
        kind: "operational",
        code: "canceled",
      });
      abortErr.name = "AbortError";
      settleReject(abortErr);
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    connectTimer = setTimeout(() => {
      req.destroy();
      settleReject(
        new RemoteAiUnreachableError(
          parsedUrl.origin,
          `Timed out connecting to remote AI worker after ${opts.connectTimeoutMs}ms`,
        ),
      );
    }, opts.connectTimeoutMs);
    connectTimer.unref?.();

    if (opts.totalTimeoutMs !== undefined) {
      totalTimer = setTimeout(() => {
        req.destroy();
        if (!connected) {
          settleReject(
            new RemoteAiUnreachableError(
              parsedUrl.origin,
              `Timed out reaching remote AI worker after ${opts.totalTimeoutMs}ms`,
            ),
          );
        } else {
          settleReject(
            new SafeError("Python script timed out", { kind: "operational", code: "timeout" }),
          );
        }
      }, opts.totalTimeoutMs);
      totalTimer.unref?.();
    }

    req.on("socket", (socket) => {
      const onConnect = () => {
        // For POST /v1/run, inference can run for minutes before response headers
        // arrive, so clear the connect timer once the socket establishes; for GET
        // /v1/capabilities, totalTimeoutMs equals connectTimeoutMs and bounds headers too.
        if (opts.method === "POST") {
          connected = true;
          if (connectTimer) {
            clearTimeout(connectTimer);
            connectTimer = undefined;
          }
        }
      };
      if (parsedUrl.protocol === "https:") {
        socket.once("secureConnect", onConnect);
      } else {
        socket.once("connect", onConnect);
      }
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      settleReject(
        new RemoteAiUnreachableError(
          parsedUrl.origin,
          `Could not reach remote AI worker (${err.code ?? err.message})`,
          err,
        ),
      );
    });

    if (opts.body) {
      req.end(opts.body);
    } else {
      req.end();
    }
  });
}

async function fetchCapabilitiesStrict(
  config: RemoteAiConfig,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<RemoteAiCapabilities> {
  const resp = await performHttpRequest({
    url: `${config.url}/v1/capabilities`,
    method: "GET",
    headers: buildHeaders(config, { Accept: "application/json" }),
    connectTimeoutMs: timeoutMs,
    totalTimeoutMs: timeoutMs,
    maxResponseBytes: MAX_CAPABILITIES_RESPONSE_BYTES,
    signal,
  });

  if (resp.statusCode === 401 || resp.statusCode === 403) {
    throw new SafeError("Remote AI worker rejected authentication (check AI_REMOTE_TOKEN)", {
      kind: "operational",
      code: "ai-remote-unauthorized",
      statusCode: 502,
    });
  }
  if (resp.statusCode === 502 || resp.statusCode === 503 || resp.statusCode === 504) {
    throw new RemoteAiUnreachableError(
      config.origin,
      `Remote AI worker returned HTTP ${resp.statusCode}`,
    );
  }
  if (resp.statusCode !== 200) {
    throw new RemoteAiUnreachableError(
      config.origin,
      `Remote AI worker /v1/capabilities returned HTTP ${resp.statusCode}`,
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(resp.body.toString("utf-8")) as Record<string, unknown>;
  } catch (err) {
    throw new RemoteAiUnreachableError(
      config.origin,
      "Remote AI worker returned invalid capabilities JSON",
      err,
    );
  }

  const bundles: Record<string, { version?: string; models?: string[] }> = {};
  const installedBundles = new Set<string>();

  if (parsed.bundles && typeof parsed.bundles === "object" && !Array.isArray(parsed.bundles)) {
    for (const [id, meta] of Object.entries(parsed.bundles as Record<string, unknown>)) {
      if (!AI_DISPATCHER_BUNDLES.has(id)) continue;
      installedBundles.add(id);
      const entry: { version?: string; models?: string[] } = {};
      if (meta && typeof meta === "object" && !Array.isArray(meta)) {
        const m = meta as Record<string, unknown>;
        if (typeof m.version === "string") entry.version = m.version;
        if (Array.isArray(m.models)) {
          entry.models = m.models.filter((item): item is string => typeof item === "string");
        }
      }
      bundles[id] = entry;
    }
  }
  if (Array.isArray(parsed.installedBundles)) {
    for (const id of parsed.installedBundles) {
      if (typeof id === "string" && AI_DISPATCHER_BUNDLES.has(id)) {
        installedBundles.add(id);
        bundles[id] ??= {};
      }
    }
  }

  const memObj =
    parsed.memory && typeof parsed.memory === "object" && !Array.isArray(parsed.memory)
      ? (parsed.memory as Record<string, unknown>)
      : undefined;

  const caps: RemoteAiCapabilities = {
    reachable: true,
    probedAt: Date.now(),
    url: config.url,
    bundles,
    installedBundles,
    gpu: parsed.gpu === true,
    gpuFrameworks: parseGpuFrameworks(parsed.gpuFrameworks),
    memory: memObj
      ? {
          totalBytes: typeof memObj.totalBytes === "number" ? memObj.totalBytes : null,
          availableBytes: typeof memObj.availableBytes === "number" ? memObj.availableBytes : null,
        }
      : undefined,
  };
  cachedCapabilities = caps;
  return caps;
}

export async function refreshRemoteAiCapabilities(
  options: { timeoutMs?: number; force?: boolean; signal?: AbortSignal } = {},
): Promise<RemoteAiCapabilities | null> {
  let config: RemoteAiConfig | null;
  try {
    config = resolveRemoteAiConfig();
  } catch (err) {
    aiLog.warn(
      `[bridge] Invalid remote AI configuration: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
  if (!config) return null;

  const existing = getRemoteAiCapabilities();
  if (!options.force && existing) {
    const ttl = existing.reachable ? REMOTE_CAPS_OK_TTL_MS : REMOTE_CAPS_FAIL_TTL_MS;
    if (Date.now() - existing.probedAt < ttl) {
      return existing;
    }
  }

  if (inFlightCapabilitiesProbe && !options.force && !options.signal) {
    return inFlightCapabilitiesProbe;
  }

  const timeoutMs = options.timeoutMs ?? config.connectTimeoutMs;
  const runProbe = async (): Promise<RemoteAiCapabilities> => {
    try {
      return await fetchCapabilitiesStrict(config, timeoutMs, options.signal);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      aiLog.warn(
        `[bridge] Remote AI capabilities probe failed (${config.origin}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return markRemoteUnreachable(config.url);
    }
  };

  if (options.signal) {
    return runProbe();
  }
  const promise = runProbe().finally(() => {
    if (inFlightCapabilitiesProbe === promise) {
      inFlightCapabilitiesProbe = null;
    }
  });
  inFlightCapabilitiesProbe = promise;
  return promise;
}

type WireArgDescriptor =
  | { kind: "literal"; value: string }
  | { kind: "input"; slot: string; filename: string }
  | { kind: "output"; slot: string; filename: string }
  | {
      kind: "json_with_inputs";
      object: Record<string, unknown>;
      inputFields: Record<string, string>;
    };

interface WireFileDescriptor {
  slot: string;
  filename: string;
  size: number;
}

function toSafeWireBasename(localPath: string, fallbackName: string): string {
  const rawBase = basename(localPath);
  const cleaned = rawBase.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.length > 200) {
    return fallbackName;
  }
  return cleaned;
}

function validateReturnedBasename(name: unknown): string {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 255 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    basename(name) !== name
  ) {
    throw new SafeError("Remote AI worker returned an invalid output filename", {
      kind: "operational",
      code: "ai-remote-invalid-output",
      statusCode: 502,
    });
  }
  return name;
}

interface MarshaledRemoteRequest {
  frame: Buffer;
  expectedLocalOutputPath: string | null;
}

async function marshalRemoteScriptRequest(
  scriptKey: string,
  args: string[],
): Promise<MarshaledRemoteRequest> {
  const wireArgs: WireArgDescriptor[] = [];
  const wireFiles: WireFileDescriptor[] = [];
  const blobs: Buffer[] = [];
  let expectedLocalOutputPath: string | null = null;

  const stageInput = async (localPath: string, slot: string, fallback: string): Promise<string> => {
    const data = await readFile(localPath);
    const filename = toSafeWireBasename(localPath, fallback);
    wireFiles.push({ slot, filename, size: data.byteLength });
    blobs.push(data);
    return filename;
  };

  if (scriptKey === "alt_text" || scriptKey === "transcribe") {
    const inName = await stageInput(args[0] ?? "", "in_0", "input.bin");
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    for (let i = 1; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  } else if (scriptKey === "inpaint" || scriptKey === "inpaint_hq") {
    const inName = await stageInput(args[0] ?? "", "in_0", "input.png");
    const maskName = await stageInput(args[1] ?? "", "in_1", "mask.png");
    const outLocal = args[2] ?? "";
    expectedLocalOutputPath = outLocal;
    const outName = toSafeWireBasename(outLocal, "output.png");
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    wireArgs.push({ kind: "input", slot: "in_1", filename: maskName });
    wireArgs.push({ kind: "output", slot: "out_0", filename: outName });
    for (let i = 3; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  } else if (scriptKey === "face_landmarks") {
    const inName = await stageInput(args[0] ?? "", "in_0", "input.png");
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    for (let i = 1; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  } else if (scriptKey === "detect_faces") {
    const inName = await stageInput(args[0] ?? "", "in_0", "input.png");
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    const outArg = args[1] ?? "unused";
    let detectOnly = outArg === "unused";
    if (!detectOnly && args[2]) {
      try {
        const parsed = JSON.parse(args[2]) as { detectOnly?: unknown };
        if (parsed?.detectOnly === true) detectOnly = true;
      } catch {
        // Ignore malformed options JSON; let Python report it.
      }
    }
    if (detectOnly) {
      wireArgs.push({ kind: "literal", value: outArg });
    } else {
      expectedLocalOutputPath = outArg;
      wireArgs.push({
        kind: "output",
        slot: "out_0",
        filename: toSafeWireBasename(outArg, "output_faces.png"),
      });
    }
    for (let i = 2; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  } else if (scriptKey === "gif_remove_bg") {
    const inName = await stageInput(args[0] ?? "", "in_0", "input.gif");
    const outLocal = args[1] ?? "";
    expectedLocalOutputPath = outLocal;
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    wireArgs.push({
      kind: "output",
      slot: "out_0",
      filename: toSafeWireBasename(outLocal, "output.webp"),
    });

    const rawSettings = args[2];
    if (rawSettings !== undefined) {
      let handledJson = false;
      try {
        const parsed = JSON.parse(rawSettings) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const cleaned: Record<string, unknown> = { ...parsed };
          delete cleaned.cancelFile;
          if (typeof cleaned.bgImagePath === "string" && cleaned.bgImagePath.trim()) {
            await stageInput(cleaned.bgImagePath, "in_bg", "bg.png");
            delete cleaned.bgImagePath;
            wireArgs.push({
              kind: "json_with_inputs",
              object: cleaned,
              inputFields: { bgImagePath: "in_bg" },
            });
          } else {
            wireArgs.push({ kind: "literal", value: JSON.stringify(cleaned) });
          }
          handledJson = true;
        }
      } catch {
        // Pass through unparseable literal if needed.
      }
      if (!handledJson) {
        wireArgs.push({ kind: "literal", value: rawSettings });
      }
    }
    for (let i = 3; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  } else {
    // Standard [inputPath, outputPath, ...literals] shape used by remove_bg,
    // colorize, enhance_faces, noise_removal, outpaint, red_eye_removal,
    // restore, and upscale.
    const inName = await stageInput(args[0] ?? "", "in_0", "input.png");
    const outLocal = args[1] ?? "";
    expectedLocalOutputPath = outLocal;
    wireArgs.push({ kind: "input", slot: "in_0", filename: inName });
    wireArgs.push({
      kind: "output",
      slot: "out_0",
      filename: toSafeWireBasename(outLocal, "output.png"),
    });
    for (let i = 2; i < args.length; i++) {
      wireArgs.push({ kind: "literal", value: args[i] ?? "" });
    }
  }

  const headerBytes = Buffer.from(
    JSON.stringify({
      script: scriptKey,
      args: wireArgs,
      files: wireFiles,
    }),
    "utf-8",
  );
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(headerBytes.byteLength, 0);
  return {
    frame: Buffer.concat([prefix, headerBytes, ...blobs]),
    expectedLocalOutputPath,
  };
}

function rewriteStdoutOutputPath(stdout: string, localOutputPath: string): string {
  const trimmedEnd = stdout.trimEnd();
  if (!trimmedEnd.endsWith("}")) return stdout;
  const lastNewline = trimmedEnd.lastIndexOf("\n");
  const candidateStart = trimmedEnd.indexOf("{", lastNewline + 1);
  if (candidateStart === -1) return stdout;
  try {
    const parsed = JSON.parse(trimmedEnd.slice(candidateStart)) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "output_path" in parsed) {
      parsed.output_path = localOutputPath;
      return `${trimmedEnd.slice(0, candidateStart)}${JSON.stringify(parsed)}`;
    }
  } catch {
    // Leave stdout untouched if not JSON.
  }
  return stdout;
}

export interface RemoteRunResponse {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function executeRemoteAiScript(
  config: RemoteAiConfig,
  scriptName: string,
  args: string[],
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<RemoteRunResponse> {
  const scriptKey = scriptName.replace(/\.py$/, "");
  if (!(scriptKey in SCRIPT_BUNDLE_MAP)) {
    throw new SafeError(`Script "${scriptKey}" is not supported for remote AI execution`, {
      kind: "bug",
      code: "ai-remote-unsupported-script",
    });
  }

  // Preflight /v1/capabilities when unprobed or older than 2s: this verifies the
  // remote Python server is awake within AI_REMOTE_CONNECT_TIMEOUT_MS (covering
  // Wake-on-LAN and reverse-proxy blackholes), authenticates the token, and checks
  // bundle presence before uploading large media blobs.
  const currentCaps = getRemoteAiCapabilities();
  const needsPreflight =
    !currentCaps?.reachable || Date.now() - currentCaps.probedAt >= REMOTE_RUN_PREFLIGHT_FRESH_MS;

  let caps = currentCaps;
  if (needsPreflight) {
    try {
      caps = await fetchCapabilitiesStrict(config, config.connectTimeoutMs, options.signal);
    } catch (err) {
      if (err instanceof RemoteAiUnreachableError) {
        markRemoteUnreachable(config.url);
      }
      throw err;
    }
  }

  const requiredBundle = SCRIPT_BUNDLE_MAP[scriptKey];
  if (requiredBundle && caps && !caps.installedBundles.has(requiredBundle)) {
    throw new RemoteAiBundleMissingError(requiredBundle);
  }

  const { frame, expectedLocalOutputPath } = await marshalRemoteScriptRequest(scriptKey, args);

  let resp: RawHttpResponse;
  try {
    resp = await performHttpRequest({
      url: `${config.url}/v1/run`,
      method: "POST",
      headers: buildHeaders(config, {
        "Content-Type": BINARY_FRAME_CONTENT_TYPE,
        "Content-Length": String(frame.byteLength),
      }),
      body: frame,
      connectTimeoutMs: config.connectTimeoutMs,
      totalTimeoutMs: options.timeoutMs,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof RemoteAiUnreachableError) {
      markRemoteUnreachable(config.url);
    }
    throw err;
  }

  if (resp.statusCode === 401 || resp.statusCode === 403) {
    throw new SafeError("Remote AI worker rejected authentication (check AI_REMOTE_TOKEN)", {
      kind: "operational",
      code: "ai-remote-unauthorized",
      statusCode: 502,
    });
  }
  if (resp.statusCode === 502 || resp.statusCode === 503 || resp.statusCode === 504) {
    markRemoteUnreachable(config.url);
    throw new RemoteAiUnreachableError(
      config.origin,
      `Remote AI worker returned HTTP ${resp.statusCode}`,
    );
  }
  if (resp.statusCode !== 200) {
    let message = `Remote AI worker returned HTTP ${resp.statusCode}`;
    try {
      const parsed = JSON.parse(resp.body.toString("utf-8")) as {
        message?: unknown;
        error?: unknown;
      };
      if (typeof parsed.message === "string" && parsed.message.trim()) message = parsed.message;
      else if (typeof parsed.error === "string" && parsed.error.trim()) message = parsed.error;
    } catch {
      // keep status message
    }
    throw new SafeError(message, {
      kind: "operational",
      code: `ai-remote-http-${resp.statusCode}`,
      statusCode: resp.statusCode === 413 ? 413 : 502,
    });
  }

  if (resp.body.byteLength < 4) {
    throw new SafeError("Remote AI worker returned a truncated binary frame", {
      kind: "operational",
      code: "ai-remote-malformed-response",
      statusCode: 502,
    });
  }
  const headerLen = resp.body.readUInt32BE(0);
  if (
    headerLen <= 0 ||
    headerLen > MAX_FRAME_HEADER_BYTES ||
    4 + headerLen > resp.body.byteLength
  ) {
    throw new SafeError("Remote AI worker returned an invalid binary frame header", {
      kind: "operational",
      code: "ai-remote-malformed-response",
      statusCode: 502,
    });
  }

  let header: {
    stdout?: unknown;
    stderr?: unknown;
    exitCode?: unknown;
    outputs?: Array<{ slot?: unknown; filename?: unknown; size?: unknown }>;
  };
  try {
    header = JSON.parse(resp.body.subarray(4, 4 + headerLen).toString("utf-8"));
  } catch {
    throw new SafeError("Remote AI worker returned malformed frame JSON", {
      kind: "operational",
      code: "ai-remote-malformed-response",
      statusCode: 502,
    });
  }

  let stdoutStr = typeof header.stdout === "string" ? header.stdout : "";
  const stderrStr = typeof header.stderr === "string" ? header.stderr : "";
  const exitCode = typeof header.exitCode === "number" ? header.exitCode : 1;
  const outputs = Array.isArray(header.outputs) ? header.outputs : [];

  let offset = 4 + headerLen;
  let primaryWrittenPath: string | null = null;
  for (const outMeta of outputs) {
    const safeName = validateReturnedBasename(outMeta?.filename);
    const size = typeof outMeta?.size === "number" && outMeta.size >= 0 ? outMeta.size : -1;
    if (size < 0 || offset + size > resp.body.byteLength) {
      throw new SafeError("Remote AI worker output blob size mismatch", {
        kind: "operational",
        code: "ai-remote-malformed-response",
        statusCode: 502,
      });
    }
    const fileBytes = resp.body.subarray(offset, offset + size);
    offset += size;

    if (expectedLocalOutputPath) {
      const outDir = resolve(dirname(expectedLocalOutputPath));
      // If the remote script kept the same extension, write straight to expectedLocalOutputPath;
      // if it changed extension (e.g. upscale/noise_removal/red_eye_removal .png -> .jpg),
      // place the returned basename inside the same output directory.
      const targetPath =
        safeName === toSafeWireBasename(expectedLocalOutputPath, "")
          ? resolve(expectedLocalOutputPath)
          : resolve(join(outDir, safeName));
      if (targetPath !== outDir && !targetPath.startsWith(`${outDir}${sep}`)) {
        throw new SafeError("Remote AI worker output escaped the local scratch directory", {
          kind: "operational",
          code: "ai-remote-invalid-output",
          statusCode: 502,
        });
      }
      await writeFile(targetPath, fileBytes);
      primaryWrittenPath ??= targetPath;
    }
  }

  if (offset !== resp.body.byteLength) {
    throw new SafeError("Remote AI worker frame contained trailing bytes", {
      kind: "operational",
      code: "ai-remote-malformed-response",
      statusCode: 502,
    });
  }

  if (primaryWrittenPath) {
    stdoutStr = rewriteStdoutOutputPath(stdoutStr, primaryWrittenPath);
  }

  return {
    stdout: stdoutStr,
    stderr: stderrStr,
    exitCode,
  };
}
