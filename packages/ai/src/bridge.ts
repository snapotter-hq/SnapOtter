import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { context, propagation, ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import {
  gpuDisabledByEnv,
  isSafeMessageError,
  isToolInputError,
  nvidiaDeviceVisible,
  pixelLimitImageError,
  SafeError,
  type ToolInputError,
} from "@snapotter/shared";
import {
  type GpuFramework,
  type GpuFrameworks,
  missingBundleForScript,
  type SidecarMemoryOptions,
  sidecarMemoryRefusal,
} from "./feature-gate.js";
import { aiLog, describeUnexpectedExit } from "./log.js";
import {
  BINARY_FRAME_CONTENT_TYPE,
  DEFAULT_REMOTE_CONNECT_TIMEOUT_MS,
  executeRemoteAiScript,
  getRemoteAiCapabilities,
  getRemoteInstalledBundles,
  getRemoteOcrRuntime,
  isLoopbackHost,
  isRemoteAiConfigured,
  normalizeRemoteAiUrl,
  RemoteAiBundleMissingError,
  type RemoteAiCapabilities,
  type RemoteAiConfig,
  type RemoteAiFallbackMode,
  RemoteAiUnreachableError,
  type RemoteOcrRuntimeCapability,
  type RemoteOcrRuntimeUnavailable,
  type RemoteOcrRuntimeUnavailableReason,
  refreshRemoteAiCapabilities,
  resetRemoteAiStateForTests,
  resolveRemoteAiConfig,
} from "./remote-client.js";
import { resolveSidecarIdleTimeoutMs } from "./sidecar-idle.js";
import { acquireVenvRead, tryAcquireVenvRead } from "./venv-lock.js";
import { resolveAiVenvPath } from "./venv-path.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PYTHON_DIR = resolve(__dirname, "../python");
const DEFAULT_PYTHON_TIMEOUT_MS = 600_000;

function appendEnvPath(base: string, suffix: string): string {
  const normalizedBase = base.replace(/\/+$/, "");
  return `${normalizedBase || "/"}${normalizedBase === "" ? "" : "/"}${suffix}`;
}

function resolvePythonTimeout(explicitTimeout?: number): number | undefined {
  const configured = process.env.PROCESSING_TIMEOUT_S?.trim();
  if (configured !== undefined && configured !== "") {
    const seconds = Number(configured);
    if (Number.isFinite(seconds)) {
      if (seconds === 0) return undefined;
      if (seconds > 0) return seconds * 1000;
    }
  }
  return explicitTimeout ?? DEFAULT_PYTHON_TIMEOUT_MS;
}

/**
 * Build a minimal environment for spawned Python processes.
 * Only passes through variables needed for venv, CUDA, model cache,
 * package resolution, and locale -- avoids leaking secrets or
 * application config from the parent process.
 */
export function buildMinimalEnv(): Record<string, string> {
  const env: Record<string, string> = {
    PYTHONUNBUFFERED: "1",
    LANG: process.env.LANG || "C.UTF-8",
  };
  const passthrough = [
    "PATH",
    "HOME",
    "VIRTUAL_ENV",
    "PYTHONPATH",
    "CUDA_VISIBLE_DEVICES",
    "LD_LIBRARY_PATH",
    // Application-specific vars the sidecar scripts depend on
    "DATA_DIR",
    "MODELS_PATH",
    "U2NET_HOME",
    "PROCESSING_TIMEOUT_S",
    "DISPATCHER_MAX_REQUESTS",
    "DISPATCHER_MAX_CONSECUTIVE_FAILURES",
    "AI_SESSION_CACHE_BYTES",
    "AI_SESSION_IDLE_TIMEOUT",
    "PYTHON_VENV_PATH",
    "SNAPOTTER_GPU",
    "AI_REQUIRE_GPU",
    // HQ erase tuning, read by inpaint_hq.py
    "SD15_INPAINT_DIR",
    "SD15_INPAINT_STEPS",
    "SD15_INPAINT_STRENGTH",
    "SD15_INPAINT_GUIDANCE",
    "SD15_INPAINT_PROMPT",
    "SD15_INPAINT_NEGATIVE",
    "SD15_INPAINT_SEED",
    "OTEL_EXPORTER_OTLP_ENDPOINT",
    "OTEL_EXPORTER_OTLP_PROTOCOL",
    "OTEL_EXPORTER_OTLP_HEADERS",
  ];
  for (const key of passthrough) {
    if (process.env[key] !== undefined) {
      env[key] = process.env[key] as string;
    }
  }

  env.DATA_DIR ??= "./data";
  env.MODELS_PATH ??= appendEnvPath(env.DATA_DIR, "ai/models");

  // Hand the sidecar a canonical value. Its own parser trims too, but a
  // canonical "0" keeps every Python reader in agreement even if one is
  // stricter (issue #4501).
  if (env.SNAPOTTER_GPU !== undefined && gpuDisabledByEnv({ SNAPOTTER_GPU: env.SNAPOTTER_GPU })) {
    env.SNAPOTTER_GPU = "0";
  }
  if (env.AI_REQUIRE_GPU !== undefined) {
    const strictGpu = env.AI_REQUIRE_GPU.trim().toLowerCase();
    env.AI_REQUIRE_GPU = ["1", "true", "yes", "on"].includes(strictGpu) ? "1" : "0";
  }

  // Runtime downloads require an explicit opt-in. Feature bundle installs are
  // unaffected: install_feature.py intentionally lifts Hugging Face's offline
  // flags in its own process while it installs the signed bundle.
  const allowModelDownload = process.env.SNAPOTTER_ALLOW_MODEL_DOWNLOAD?.toLowerCase();
  const modelDownloadsEnabled = allowModelDownload === "1" || allowModelDownload === "true";
  env.SNAPOTTER_ALLOW_MODEL_DOWNLOAD = modelDownloadsEnabled ? "1" : "0";
  // A sidecar that may not download has no use for a mirror URL, which can
  // carry credentials.
  if (modelDownloadsEnabled && process.env.HF_ENDPOINT !== undefined) {
    env.HF_ENDPOINT = process.env.HF_ENDPOINT;
  }
  if (!modelDownloadsEnabled) {
    env.HF_HUB_OFFLINE = "1";
    env.TRANSFORMERS_OFFLINE = "1";
  }
  return env;
}

/**
 * Extra variables the bundle installer needs beyond the sidecar allowlist:
 * outbound proxy and CA settings (pip, urllib and huggingface_hub honor them),
 * the Hugging Face endpoint and cache locations, temp dirs, and the install
 * knobs install_feature.py reads. Credentials stay out on purpose, including
 * HF_TOKEN: the feature-bundles repo is public, and the installer runs
 * third-party wheel code that could read anything it is handed.
 */
const INSTALLER_PASSTHROUGH = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE",
  "CURL_CA_BUNDLE",
  "PIP_INDEX_URL",
  "PIP_EXTRA_INDEX_URL",
  "PIP_CERT",
  "PIP_TRUSTED_HOST",
  "PIP_CONFIG_FILE",
  "HF_ENDPOINT",
  "HF_HOME",
  "HF_HUB_CACHE",
  "HF_HUB_DOWNLOAD_TIMEOUT",
  "HF_HUB_ETAG_TIMEOUT",
  "HF_HUB_DISABLE_XET",
  "XDG_CACHE_HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "SNAPOTTER_BUNDLE_LOCAL_PATH",
  "SNAPOTTER_SKIP_INSTALL_SMOKE",
];

/**
 * Environment for the feature-bundle installer child. Starts from the sidecar
 * allowlist so the API's database URLs, auth secrets, and storage keys never
 * reach a process that downloads and runs third-party packages.
 */
export function buildInstallerEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env = buildMinimalEnv();
  // OTLP headers usually carry bearer tokens, and the installer exports no telemetry.
  delete env.OTEL_EXPORTER_OTLP_HEADERS;
  for (const key of INSTALLER_PASSTHROUGH) {
    if (process.env[key] !== undefined) {
      env[key] = process.env[key] as string;
    }
  }
  // Always name the venv: install_feature.py would otherwise pick its own default.
  env.PYTHON_VENV_PATH = resolveAiVenvPath();
  return { ...env, ...extra };
}

/**
 * Installer variables only a network fetch uses. Proxy and private-index URLs
 * often embed user:password, and a PIP_CONFIG_FILE can hold the same.
 */
const NETWORK_ONLY_INSTALLER_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "PIP_INDEX_URL",
  "PIP_EXTRA_INDEX_URL",
  "PIP_TRUSTED_HOST",
  "PIP_CONFIG_FILE",
];

/**
 * Environment for the offline bundle import's venv children. The import runs
 * code from a user-supplied archive and never touches the network, so it gets
 * the installer allowlist minus proxy and pip index settings. CA bundle paths
 * stay: they hold no secrets.
 */
export function buildOfflineInstallerEnv(
  extra: Record<string, string> = {},
): Record<string, string> {
  const env = buildInstallerEnv();
  for (const key of NETWORK_ONLY_INSTALLER_KEYS) delete env[key];
  return { ...env, ...extra };
}

/** Try the given venv first, then system python. */
function getPythonPath(venvPath: string = resolveAiVenvPath()): string {
  const path = process.platform === "win32" ? win32 : posix;
  const venvPython = path.join(
    venvPath,
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python3",
  );
  return existsSync(venvPython) ? venvPython : process.platform === "win32" ? "python" : "python3";
}

/**
 * Document tasks need only base packages (WeasyPrint, PyMuPDF, pikepdf), so
 * they can run from a venv that installs never rewrite, such as the image's
 * baked /opt/venv. Only a venv that is not the install target can skip the
 * venv lock; otherwise a document job would dlopen libraries mid-install.
 */
function docsDispatcherOptions(): { venvPath?: string; takesVenvLock: boolean } {
  const docsVenv = process.env.DOCS_PYTHON_VENV_PATH;
  if (!docsVenv) return { takesVenvLock: true };
  const sharesInstallVenv = resolve(docsVenv) === resolve(resolveAiVenvPath());
  return { venvPath: docsVenv, takesVenvLock: sharesInstallVenv };
}

/**
 * Extract a user-friendly error from a Python process error.
 */
const OOM_EXIT_TEXT =
  /out of memory|not enough memory|can't allocate memory|cannot allocate memory|\[errno 12\]|unable to allocate|failed to allocate|cudaerrormemoryallocation|cublas_status_alloc_failed|bad_alloc|memoryerror/i;

const FS_EXIT_MAP: Array<[RegExp, string]> = [
  [/\[errno 28\]|no space left on device/i, "ENOSPC"],
  [/\[errno 13\]|permission denied/i, "EACCES"],
  [/\[errno 30\]|read-only file system/i, "EROFS"],
  [/\[errno 24\]|too many open files/i, "EMFILE"],
];

function checkFsError(message: string): string | undefined {
  for (const [regex, code] of FS_EXIT_MAP) {
    if (regex.test(message)) return code;
  }
  return undefined;
}

/**
 * A sidecar failure caused by the host or the input rather than our code. Each
 * gets a constant message the user can act on, in place of library text that
 * is either too long for friendlyError (CUDA's OOM dump) or meaningless to them.
 */
export const GPU_OUT_OF_MEMORY_MESSAGE =
  "The GPU ran out of memory on this image. Try a smaller image, or set SNAPOTTER_GPU=false to run AI tools on the CPU.";
export const GPU_REQUIRED_MESSAGE =
  "GPU acceleration is required (AI_REQUIRE_GPU=1), but CUDA isn't available. Fix the GPU driver or CUDA libraries, or unset AI_REQUIRE_GPU, then try again.";
export const CPU_UNSUPPORTED_MESSAGE =
  "This CPU doesn't support instructions the AI libraries need (such as AVX or AES). If SnapOtter runs in a virtual machine, set its CPU type to host; otherwise run it on a newer CPU.";

const GPU_OOM_TEXT = /cuda out of memory|cudaerrormemoryallocation|cublas_status_alloc_failed/i;
// TensorFlow Lite and MediaPipe abort with this before running anything, naming
// whichever instruction set is missing: avx, or aes and pclmul on a VM's
// generic CPU model (NODE-AC). The code stays cpu-no-avx so telemetry keeps
// counting these as one fault.
const CPU_UNSUPPORTED_TEXT = /compiled with \w+ enabled, but this feature is not available/i;
// Pillow's DecompressionBombError: the input has more pixels than Pillow will
// decode, so it is the same input fault as sharp's pixel limit (NODE-AR).
// Pillow prints the same text as a DecompressionBombWarning for smaller
// images, which is not the failure.
const PIL_PIXEL_LIMIT_TEXT = /Image size \(\d+ pixels\) exceeds limit of \d+ pixels/;
const PIL_PIXEL_WARNING_TEXT = /DecompressionBombWarning/;
// remove_bg.py's import failure. The gate already confirmed the bundle is
// recorded as installed, so this is a partial or broken install (NODE-4W). A
// bare "No module named" stays a bug: it can be an import no bundle ships.
const BROKEN_INSTALL_TEXT = /is installed but its libraries did not load/i;
// offline_guard.ensure_download_allowed: a weight the bundle ships is gone.
const MISSING_WEIGHT_TEXT = /is missing and automatic downloads are disabled/i;

/**
 * Turn a sidecar's failure reason into the error to throw. Host and input
 * faults are classified here, in one place, for both the exit path and the
 * `{success: false}` path; everything else is a bug that keeps its reason.
 */
function sidecarFailure(message: string, exitCode: string | undefined): SafeError | ToolInputError {
  if (PIL_PIXEL_LIMIT_TEXT.test(message) && !PIL_PIXEL_WARNING_TEXT.test(message)) {
    return pixelLimitImageError();
  }
  if (CPU_UNSUPPORTED_TEXT.test(message)) {
    return new SafeError(CPU_UNSUPPORTED_MESSAGE, { kind: "operational", code: "cpu-no-avx" });
  }
  if (GPU_OOM_TEXT.test(message)) {
    return new SafeError(GPU_OUT_OF_MEMORY_MESSAGE, { kind: "operational", code: "gpu-oom" });
  }
  if (/\bGPU_REQUIRED\b/.test(message)) {
    return new SafeError(GPU_REQUIRED_MESSAGE, {
      kind: "operational",
      code: "GPU_REQUIRED",
      statusCode: 503,
    });
  }
  const fsCode = checkFsError(message);
  if (fsCode) return new SafeError(message, { kind: "operational", code: fsCode });
  if (OOM_EXIT_TEXT.test(message)) {
    return new SafeError(message, { kind: "operational", code: exitCode });
  }
  if (BROKEN_INSTALL_TEXT.test(message)) {
    return new SafeError(message, { kind: "operational", code: "ai-module-missing" });
  }
  if (MISSING_WEIGHT_TEXT.test(message)) {
    return new SafeError(message, { kind: "operational", code: "model-weight-missing" });
  }
  return new SafeError(message, { kind: "bug", code: exitCode });
}

/**
 * Build the error to reject a non-zero Python exit with. The extracted reason is
 * kept as the message (it is already surfaced to callers) but wrapped in a
 * SafeError so it survives the API's Sentry scrubber, which otherwise reduces a
 * plain Error to "Error: Error" (NODE-24). Classification is deliberate: a kill
 * signal / OS OOM (SIGKILL, exit 137) and a segfault (SIGSEGV, exit 139) are
 * operational, and their constant messages keep the "out of memory" text so
 * memory-aware callers still retry on a lighter model. SIGILL (exit 132) is a
 * CPU missing an instruction set the wheels were built for. Any other non-zero
 * exit goes through sidecarFailure.
 */
function pythonExitError(
  code: number | null,
  signal: string | null,
  extracted: string,
  info?: PythonErrorInfo | null,
): SafeError | ToolInputError {
  if (signal === "SIGSEGV" || code === 139) {
    return new SafeError("Process crashed (segmentation fault)", {
      kind: "operational",
      code: `exit-${code ?? signal ?? "unknown"}`,
    });
  }
  if (signal === "SIGKILL" || code === 137) {
    return new SafeError("Process killed (out of memory) -- try a lighter model or smaller image", {
      kind: "operational",
      code: `exit-${code ?? signal ?? "unknown"}`,
    });
  }
  if (signal === "SIGILL" || code === 132) {
    return new SafeError(CPU_UNSUPPORTED_MESSAGE, { kind: "operational", code: "cpu-no-avx" });
  }
  const message = extracted || `Python script exited with code ${code}`;
  const err = sidecarFailure(message, `exit-${code ?? "unknown"}`);
  if (info && isSafeMessageError(err)) {
    Object.assign(err, { pythonType: info.type, pythonFrames: info.frames });
  }
  return err;
}

/**
 * Wrap a sidecar-reported failure (a `{success: false, error}` payload or a
 * thrown reason) in a SafeError so its message survives the API's Sentry
 * scrubber, which reduces a plain Error to "Error: Error" (NODE-24, NODE-2N,
 * NODE-1R). The specific sidecar reason is kept as the message, matching
 * pythonExitError; an empty reason falls back to the tool's constant message.
 * Host and input faults classify through sidecarFailure, everything else as a
 * bug. Errors we already author (the bridge's SafeError timeout/OOM, or an
 * input error) pass through unchanged so their kind is not masked.
 */
export function toSidecarError(reason: unknown, fallback: string): Error {
  if (isSafeMessageError(reason) || isToolInputError(reason)) return reason;
  const message = (reason instanceof Error ? reason.message : String(reason ?? "")).trim();
  if (!message) return new SafeError(fallback, { kind: "bug" });
  return sidecarFailure(message, undefined);
}

function parsePythonJsonCandidates(output: string): Array<Record<string, unknown>> {
  const trimmed = output.trim();
  if (!trimmed) return [];

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return [parsed as Record<string, unknown>];
    }
    return [];
  } catch {
    // Fall back to scanning individual lines in reverse when diagnostic output
    // precedes a JSON error line.
  }

  const results: Array<Record<string, unknown>> = [];
  const lines = trimmed.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (!line?.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        results.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Not a standalone JSON object line.
    }
  }
  return results;
}

function extractStructuredErrorMessage(output: string): string | null {
  for (const parsed of parsePythonJsonCandidates(output)) {
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error;
    }
    const errorInfo = parsed.errorInfo as { type?: unknown } | undefined;
    if (typeof errorInfo?.type === "string" && errorInfo.type.trim()) {
      return errorInfo.type.trim();
    }
  }
  return null;
}

function isJsonObjectString(text: string): boolean {
  if (!text.startsWith("{")) return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

function extractTracebackErrorLine(output: string): string | null {
  const lines = output
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let lastTracebackIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]?.startsWith("Traceback")) {
      lastTracebackIdx = i;
      break;
    }
  }
  if (lastTracebackIdx === -1) return null;
  for (let i = lines.length - 1; i > lastTracebackIdx; i--) {
    const line = lines[i];
    if (!line || line.startsWith("Traceback")) continue;
    if (/^\[[a-zA-Z0-9_.-]+\]\s/.test(line) || isJsonObjectString(line)) continue;
    return line;
  }
  return null;
}

function extractPythonError(error: unknown): string {
  if (error && typeof error === "object") {
    const pErr = error as {
      stderr?: string;
      stdout?: string;
      message?: string;
    };
    const outputs = [pErr.stdout, pErr.stderr];
    for (const output of outputs) {
      if (!output) continue;
      const structured = extractStructuredErrorMessage(output);
      if (structured) return structured;
    }
    for (const output of outputs) {
      if (!output) continue;
      const tbLine = extractTracebackErrorLine(output);
      if (tbLine) return tbLine;
    }
    for (const output of [pErr.stderr, pErr.stdout]) {
      const trimmed = output?.trim();
      if (!trimmed || isJsonObjectString(trimmed)) continue;
      const rawLines = trimmed.split("\n");
      if (rawLines.some((l) => l.trim().startsWith("Traceback"))) continue;
      const nonJsonLines = rawLines.filter((l) => {
        const t = l.trim();
        return Boolean(t) && !isJsonObjectString(t);
      });
      const candidate = nonJsonLines.join("\n").trim();
      if (candidate) return candidate;
    }
    if (pErr.message) return pErr.message;
    // Return empty string for {stdout, stderr} objects with no useful content
    // so the caller's fallback message (e.g. exit code) kicks in.
    return "";
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

export interface PythonErrorInfo {
  type?: string;
  frames: Array<{ file: string; line: number; func: string }>;
}

/** Read the structured {type, frames} envelope from a sidecar failure, or null. */
export function extractPythonErrorInfo(error: unknown): PythonErrorInfo | null {
  if (!error || typeof error !== "object") return null;
  const pErr = error as { stdout?: string; stderr?: string };
  for (const output of [pErr.stdout, pErr.stderr]) {
    if (!output) continue;
    for (const parsed of parsePythonJsonCandidates(output)) {
      const info = parsed.errorInfo as PythonErrorInfo | undefined;
      if (info && Array.isArray(info.frames)) {
        return {
          type: typeof info.type === "string" ? info.type : undefined,
          frames: info.frames
            .filter(
              (f): f is { file: string; line: number; func: string } =>
                !!f &&
                typeof (f as { file?: unknown }).file === "string" &&
                typeof (f as { line?: unknown }).line === "number" &&
                typeof (f as { func?: unknown }).func === "string",
            )
            .slice(0, 20),
        };
      }
    }
  }
  return null;
}

export type ProgressCallback = (percent: number, stage: string) => void;

export interface PythonRunOptions {
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  timeout?: number;
  toolId?: string;
  memoryOptions?: SidecarMemoryOptions;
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

export function isNvidiaDevicePresent(
  deviceExists: (path: string) => boolean = existsSync,
): boolean {
  if (gpuDisabledByEnv(process.env)) return false;
  return nvidiaDeviceVisible(deviceExists);
}

function pythonAbortError(): Error {
  const error = new SafeError("Python script canceled", {
    kind: "operational",
    code: "canceled",
  });
  error.name = "AbortError";
  return error;
}

function pythonTimeoutError(): Error {
  return new SafeError("Python script timed out", { kind: "operational", code: "timeout" });
}

function isTimeoutAbortReason(reason: unknown): boolean {
  if (reason === "timeout") return true;
  return (
    typeof reason === "object" &&
    reason !== null &&
    (reason as { name?: unknown }).name === "TimeoutError"
  );
}

// ── PythonDispatcher class ─────────────────────────────────────────

interface PendingRequest {
  resolve: (result: { stdout: string; stderr: string }) => void;
  reject: (err: Error) => void;
  onProgress?: ProgressCallback;
  stderrLines: string[];
  /** Which child generation this request was written to (see startChild). */
  generation: number;
}

// Crash recovery constants
const CRASH_WINDOW_MS = 60_000;
const MAX_CONSECUTIVE_CRASHES = 5;
const BASE_BACKOFF_MS = 1_000;
// Enough to hold a Python traceback's tail without keeping a whole log per child.
const EXIT_STDERR_TAIL_LINES = 20;
const DEFAULT_MAX_CONSECUTIVE_SCRIPT_FAILURES = 3;
// Long enough for a frame or tile's inference C call to return to Python so
// the cooperative cancel can land, but bounded so a script that ignores the
// interrupt cannot wedge the shared dispatcher forever.
const CANCEL_GRACE_MS = 30_000;

const CUDA_POISON_RE =
  /cuda\s+(?:failure|error|driver)|cudaerror|cudnn_status|cublas_status_(?:not_initialized|internal_error|execution_failed)|device-side\s+assert|illegal\s+memory\s+access|unspecified\s+launch\s+failure/i;

// Every ONNX Runtime error carries one of these wrappers, including an arena
// allocation failure, which leaves the CUDA context usable. So the wrapper alone
// only counts as poison when the error isn't an allocation failure; the specific
// CUDA signatures above count whatever else the output says (#4744). Mirrors
// _is_cuda_poison_error in dispatcher.py.
const ORT_WRAPPER_RE = /ort_runtime_exception|onnxruntimeerror/i;
const ALLOC_FAILURE_RE = /failed to allocate memory|out of memory/i;

function isCudaPoison(text: string): boolean {
  if (CUDA_POISON_RE.test(text)) return true;
  return ORT_WRAPPER_RE.test(text) && !ALLOC_FAILURE_RE.test(text);
}

const PRE_EXEC_GATE_ERRORS = new Set([
  "invalid_script_name",
  "script_not_allowed",
  "feature_not_installed",
]);

function resolveMaxConsecutiveScriptFailures(): number {
  const configured = process.env.DISPATCHER_MAX_CONSECUTIVE_FAILURES?.trim();
  if (configured !== undefined && configured !== "") {
    const parsed = Number(configured);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_MAX_CONSECUTIVE_SCRIPT_FAILURES;
}

function classifyDispatcherResponseFailure(
  exitCode: unknown,
  stdout: string,
  stderr: string,
  extracted: string,
  infoType?: string,
): { status: "succeeded" | "failed" | "ignored"; cudaPoison: boolean } {
  for (const parsed of parsePythonJsonCandidates(stdout)) {
    const errVal = typeof parsed.error === "string" ? parsed.error.trim() : "";
    if (errVal === "canceled" || PRE_EXEC_GATE_ERRORS.has(errVal)) {
      return { status: "ignored", cudaPoison: false };
    }
    const failed =
      exitCode !== 0 || parsed.success === false || (errVal.length > 0 && parsed.success !== true);
    if (!failed) return { status: "succeeded", cudaPoison: false };
    const combined = `${infoType ?? ""}\n${extracted}\n${errVal}\n${stdout}\n${stderr}`;
    return { status: "failed", cudaPoison: isCudaPoison(combined) };
  }
  if (exitCode !== 0) {
    if (extracted === "canceled" || PRE_EXEC_GATE_ERRORS.has(extracted)) {
      return { status: "ignored", cudaPoison: false };
    }
    const combined = `${infoType ?? ""}\n${extracted}\n${stdout}\n${stderr}`;
    return { status: "failed", cudaPoison: isCudaPoison(combined) };
  }
  return { status: "succeeded", cudaPoison: false };
}

export type DispatcherRecycleReason = "cuda_error" | "consecutive_failures" | "max_requests";

export type DispatcherDevice = "cuda" | "cpu";

export interface DispatcherStatus {
  running: boolean;
  ready: boolean;
  failed: boolean;
  gpu: boolean;
  pid: number | null;
  consecutiveCrashes: number;
  consecutiveScriptFailures: number;
  lastRecycleReason: DispatcherRecycleReason | null;
  /** Device of the sidecar's last actual session/job, once one has reported. */
  device: DispatcherDevice | null;
  /** Whether that session ran while a GPU was present or AI_REQUIRE_GPU was on. */
  gpuExpected: boolean;
  /** True when the sidecar actually ran on CPU while a GPU was expected. */
  gpuFallback: boolean;
}

/**
 * Scripts that never go to a remote AI worker. The remote wire carries one
 * output file per run: upscale_video reads and writes a directory of frames and
 * stem_separation writes several stems, so offloading either would marshal the
 * options JSON as the output path.
 */
export const LOCAL_ONLY_SCRIPTS: ReadonlySet<string> = new Set([
  "stem_separation",
  "upscale_video",
]);

function isLocalOnlyScript(scriptName: string): boolean {
  return LOCAL_ONLY_SCRIPTS.has(scriptName.replace(/\.py$/, ""));
}

/**
 * A single Python dispatcher instance parameterized by profile.
 * The "ai" profile loads heavy ML libraries at startup; the "docs"
 * profile starts lean with only document-processing scripts allowed.
 */
export class PythonDispatcher {
  private profile: "ai" | "docs";
  private child: ChildProcess | null = null;
  private childReady = false;
  private childFailed = false;
  private gpuAvail = false;
  private gpuFrameworks: GpuFrameworks | undefined = undefined;
  private gpuProbed = false;
  private runtimeDevice: DispatcherDevice | null = null;
  private runtimeGpuExpected = false;
  private runtimeGpuFallback = false;
  private pending = new Map<string, PendingRequest>();
  /** Cancel sentinels written for cooperative aborts, keyed by request id. */
  private cancelFiles = new Map<
    string,
    { path: string; generation: number; escalation?: ReturnType<typeof setTimeout> }
  >();
  private crashes = 0;
  private lastCrashTs = 0;
  private backoffEnd = 0;
  private consecutiveScriptFailures = 0;
  private childScriptFailures = 0;
  private lastRecycleReason: DispatcherRecycleReason | null = null;
  /**
   * Monotonic child counter. Each spawned child and every request written to
   * it carry the generation current at spawn time, so a stale child's late
   * close/error events (SIGTERM delivery can lag a replacement spawn) only
   * ever touch their own generation's pending requests.
   */
  private generation = 0;
  /**
   * Children we SIGTERMed on purpose (shutdown/reload). Tracked per child
   * rather than as an instance-wide flag: an instance flag reset by the next
   * spawn would let the stale child's close event record a phantom crash and
   * null out the fresh child. The request-timeout kill path deliberately does
   * NOT add to this set, so a genuinely hung script still counts as a crash.
   */
  private stoppedChildren = new WeakSet<ChildProcess>();
  /** Venv root to run from; undefined resolves the AI venv at spawn time. */
  private venvPath: string | undefined;
  /** False for a venv no install writes to, so requests skip the venv lock. */
  private takesVenvLock: boolean;
  /**
   * Lazy lifecycle: the child starts on the first request, requests wait for
   * that start, and the child exits after AI_SIDECAR_IDLE_TIMEOUT idle. Off by
   * default so embedders that start the dispatcher themselves keep the eager
   * behavior; the API server turns it on (enableLazyLifecycle).
   */
  private exitWhenIdle: boolean;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Children whose death is already in the crash counter. A dead child can
   * report itself twice (a broken stdin pipe, then a non-zero "close"); both
   * handlers record the crash, and only the first may count so
   * MAX_CONSECUTIVE_CRASHES means five dead children (#4162).
   */
  private countedCrashes = new WeakSet<ChildProcess>();

  constructor(opts: {
    profile: "ai" | "docs";
    venvPath?: string;
    takesVenvLock?: boolean;
    exitWhenIdle?: boolean;
  }) {
    this.profile = opts.profile;
    this.venvPath = opts.venvPath;
    this.takesVenvLock = opts.takesVenvLock ?? true;
    this.exitWhenIdle = opts.exitWhenIdle ?? false;
  }

  enableLazyLifecycle(): void {
    this.exitWhenIdle = true;
    this.armIdleTimer();
  }

  private recordRuntimeStatus(raw: unknown): void {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const obj = raw as Record<string, unknown>;
    let updated = false;
    if (typeof obj.device === "string" && (obj.device === "cuda" || obj.device === "cpu")) {
      this.runtimeDevice = obj.device;
      updated = true;
    }
    if (typeof obj.gpuExpected === "boolean") {
      this.runtimeGpuExpected = obj.gpuExpected;
      updated = true;
    }
    if (typeof obj.gpuFallback === "boolean") {
      this.runtimeGpuFallback = obj.gpuFallback;
      updated = true;
    } else if (updated && this.runtimeDevice !== null) {
      this.runtimeGpuFallback = this.runtimeDevice === "cpu" && this.runtimeGpuExpected;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /**
   * Start the idle countdown for the current child. Called whenever the child
   * becomes ready or its last in-flight request settles; a new request cancels
   * it. The callback re-checks both conditions, so a stale timer can never
   * stop a child that has since picked up work or been replaced.
   */
  private armIdleTimer(): void {
    this.clearIdleTimer();
    const proc = this.child;
    if (!this.exitWhenIdle || !proc || !this.childReady || this.pending.size > 0) return;
    const idleMs = resolveSidecarIdleTimeoutMs();
    if (idleMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.child !== proc || this.pending.size > 0) return;
      aiLog.info(
        `[bridge] Python dispatcher idle for ${Math.round(idleMs / 1000)}s, exiting to free memory`,
      );
      this.stopChild();
    }, idleMs);
    this.idleTimer.unref();
  }

  /**
   * Retire the current child on purpose (shutdown or idle exit). The child is
   * detached from this instance synchronously, before SIGTERM, so a request
   * arriving a tick later spawns a fresh child instead of being written to a
   * process that is already going away.
   */
  private stopChild(): void {
    this.clearIdleTimer();
    if (!this.child || this.child.killed) return;
    const proc = this.child;
    const gen = this.generation;
    this.stoppedChildren.add(proc);
    this.child = null;
    this.childReady = false;
    this.rejectPendingForGeneration(
      gen,
      new SafeError("Python dispatcher exited unexpectedly", {
        kind: "operational",
        code: "dispatcher-exit",
      }),
    );
    proc.stdin?.end();
    proc.kill("SIGTERM");
  }

  private buildEnv(): Record<string, string> {
    const env = buildMinimalEnv();
    env.DISPATCHER_PROFILE = this.profile;
    return env;
  }

  /**
   * @param exit what the dead child reported (see describeUnexpectedExit), so
   * the log says why it died, not only how many times.
   */
  private recordCrash(exit?: string): void {
    const now = Date.now();
    if (now - this.lastCrashTs > CRASH_WINDOW_MS) {
      this.crashes = 1;
    } else {
      this.crashes++;
    }
    this.lastCrashTs = now;
    const detail = exit ? ` (${exit})` : "";

    if (this.crashes >= MAX_CONSECUTIVE_CRASHES) {
      aiLog.error(
        `[bridge] Dispatcher crashed ${this.crashes} times in ${CRASH_WINDOW_MS / 1000}s, disabling permanently${detail}`,
      );
      this.childFailed = true;
      return;
    }

    const delay = BASE_BACKOFF_MS * 2 ** (this.crashes - 1);
    this.backoffEnd = now + delay;
    aiLog.warn(
      `[bridge] Dispatcher crash #${this.crashes}, backing off ${delay}ms before restart${detail}`,
    );
  }

  private recordChildCrash(proc: ChildProcess, exit?: string): void {
    if (this.countedCrashes.has(proc)) return;
    this.countedCrashes.add(proc);
    this.recordCrash(exit);
  }

  /**
   * Reject and drop the pending requests written to one child generation.
   * Always rejects with a SafeError: these rejections reach tool wrappers and
   * (when the per-request retry cannot save them) Sentry, where a plain Error
   * is scrubbed to "Error: Error". run()'s crash-retry matches on the exact
   * message, so callers must keep the two dispatcher-crash messages verbatim.
   */
  private rejectPendingForGeneration(generation: number, error: Error): void {
    for (const [id, req] of this.pending.entries()) {
      if (req.generation !== generation) continue;
      req.reject(error);
      this.pending.delete(id);
    }
  }

  private cleanupCancelFile(id: string): void {
    const entry = this.cancelFiles.get(id);
    if (!entry) return;
    this.cancelFiles.delete(id);
    if (entry.escalation) clearTimeout(entry.escalation);
    try {
      unlinkSync(entry.path);
    } catch {
      // Python's watcher already removed the sentinel.
    }
  }

  private cleanupCancelFilesForGeneration(generation: number): void {
    for (const [id, entry] of this.cancelFiles) {
      if (entry.generation === generation) this.cleanupCancelFile(id);
    }
  }

  /**
   * Cleanly retire the current dispatcher child without counting it as a crash
   * against MAX_CONSECUTIVE_CRASHES. Used when a script failure indicates a
   * poisoned CUDA/ORT context or reaches the consecutive script failure limit.
   */
  private recycleChild(
    proc: ChildProcess,
    generation: number,
    reason: DispatcherRecycleReason,
  ): void {
    this.lastRecycleReason = reason;
    this.childScriptFailures = 0;
    this.stoppedChildren.add(proc);
    aiLog.warn(`[bridge] Recycling Python dispatcher (${reason})`);
    if (this.child === proc) {
      this.child = null;
      this.childReady = false;
    }
    this.rejectPendingForGeneration(
      generation,
      new SafeError("Python dispatcher exited unexpectedly", {
        kind: "operational",
        code: "dispatcher-exit",
      }),
    );
    proc.stdin?.end();
    if (!proc.killed) {
      proc.kill("SIGTERM");
    }
  }

  private recordScriptOutcome(
    proc: ChildProcess,
    generation: number,
    outcome: { status: "succeeded" | "failed" | "ignored"; cudaPoison: boolean },
  ): void {
    if (outcome.status === "ignored") {
      return;
    }
    if (outcome.status === "succeeded") {
      this.consecutiveScriptFailures = 0;
      this.childScriptFailures = 0;
      return;
    }
    this.consecutiveScriptFailures++;
    this.childScriptFailures++;
    if (outcome.cudaPoison) {
      this.recycleChild(proc, generation, "cuda_error");
      return;
    }
    const maxFailures = resolveMaxConsecutiveScriptFailures();
    if (maxFailures > 0 && this.childScriptFailures >= maxFailures) {
      this.recycleChild(proc, generation, "consecutive_failures");
    }
  }

  private startChild(): ChildProcess | null {
    if (this.childFailed) return null;
    this.generation++;
    const gen = this.generation;
    this.clearIdleTimer();
    this.childReady = false;
    this.childScriptFailures = 0;

    try {
      // Under the root context: the child outlives whichever job started
      // it, and its pipe events inherit the context it was spawned in, so
      // every line it logs would carry that one job's trace id (#1500).
      // Each request's own trace context goes to Python with the request.
      const proc = context.with(ROOT_CONTEXT, () =>
        spawn(getPythonPath(this.venvPath), [resolve(PYTHON_DIR, "dispatcher.py")], {
          stdio: ["pipe", "pipe", "pipe"],
          env: this.buildEnv(),
        }),
      );

      proc.stdin?.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") {
          this.rejectPendingForGeneration(
            gen,
            new SafeError("Python dispatcher stdin closed unexpectedly", {
              kind: "operational",
              code: "dispatcher-stdin-closed",
            }),
          );
          // An intentional shutdown() ends stdin then SIGTERMs the child,
          // which can surface here as an EPIPE/ERR_STREAM_DESTROYED. That is
          // not a crash: counting or logging it would let repeated legitimate
          // restarts (shutdownDispatcher() runs after every AI bundle install)
          // emit spurious errors and trip the crash limit to permanently
          // disable the dispatcher. Guard mirrors the "close" handler below.
          if (!this.stoppedChildren.has(proc)) {
            aiLog.error(
              `[bridge] Dispatcher stdin pipe broken (${err.code}), rejecting pending requests`,
              err,
            );
            this.recordChildCrash(proc);
          }
          if (this.child === proc) {
            this.child = null;
            this.childReady = false;
          }
        }
      });

      let stderrBuf = "";
      let stdoutBuf = "";
      // Kept per child, not per request: a crash with nothing pending still
      // needs the traceback that explains it.
      const stderrTail: string[] = [];

      const handleStderrLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        if (trimmed.startsWith("{")) {
          try {
            const parsed = JSON.parse(trimmed);

            // Readiness signal. Ignore it from a superseded child so a stale
            // process can't mark a not-yet-ready replacement as ready.
            if (parsed?.ready === true) {
              if (this.child === proc) {
                this.childReady = true;
                this.gpuAvail = parsed.gpu === true;
                this.gpuFrameworks = parseGpuFrameworks(parsed.gpuFrameworks);
                this.gpuProbed = true;
                this.crashes = 0;
                this.runtimeDevice = null;
                this.runtimeGpuExpected = false;
                this.runtimeGpuFallback = false;
                aiLog.info(`[bridge] Python dispatcher ready (GPU: ${parsed.gpu === true})`);
                this.armIdleTimer();
              }
              return;
            }

            if (parsed?.runtime !== undefined) {
              this.recordRuntimeStatus(parsed.runtime);
              return;
            }

            // Progress event - route to the currently active request
            if (typeof parsed?.progress === "number" && typeof parsed?.stage === "string") {
              // Progress goes to this child's pending requests (only one
              // should be active at a time since Python processes synchronously)
              for (const req of this.pending.values()) {
                if (req.generation === gen) req.onProgress?.(parsed.progress, parsed.stage);
              }
              return;
            }

            // Diagnostic notices are forwarded so they reach docker logs
            // instead of being silently dropped for matching neither shape.
            if (typeof parsed?.info === "string") {
              aiLog.info(`[python] ${parsed.info}`);
              return;
            }
            // Warnings still join the request buffer: a CUDA or ORT failure
            // reported only as a warning has to reach the poison check.
            if (typeof parsed?.warning === "string") {
              aiLog.warn(`[python] ${parsed.warning}`);
            }
          } catch {
            // Malformed JSON object - collect as regular stderr.
          }
        } else if (trimmed.startsWith("[")) {
          if (trimmed.includes("[dispatcher] Reached max requests")) {
            this.lastRecycleReason = "max_requests";
          } else if (trimmed.includes("[dispatcher] CUDA/ORT runtime failure detected")) {
            this.lastRecycleReason = "cuda_error";
          } else if (trimmed.includes("[dispatcher] Reached consecutive script failure limit")) {
            this.lastRecycleReason = "consecutive_failures";
          }
          // Forward diagnostic messages to Node.js logger and collect as regular stderr.
          aiLog.info(`[python] ${trimmed}`);
        }
        stderrTail.push(trimmed);
        if (stderrTail.length > EXIT_STDERR_TAIL_LINES) stderrTail.shift();
        for (const req of this.pending.values()) {
          if (req.generation === gen) req.stderrLines.push(trimmed);
        }
      };

      proc.stderr?.on("data", (chunk: Buffer) => {
        stderrBuf += chunk.toString();
        const lines = stderrBuf.split("\n");
        stderrBuf = lines.pop() ?? "";

        for (const line of lines) {
          handleStderrLine(line);
        }
      });

      proc.stdout?.on("data", (chunk: Buffer) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split("\n");
        stdoutBuf = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const response = JSON.parse(trimmed);
            const reqId = response.id;
            if (typeof reqId === "string") this.cleanupCancelFile(reqId);
            const req = this.pending.get(reqId);
            if (req) {
              this.pending.delete(reqId);
              const stdoutStr = typeof response.stdout === "string" ? response.stdout : "";
              const stderrStr = req.stderrLines.join("\n");
              const raw = { stdout: stdoutStr, stderr: stderrStr };
              const extracted = response.exitCode !== 0 ? extractPythonError(raw) : "";
              const info = response.exitCode !== 0 ? extractPythonErrorInfo(raw) : null;
              const outcome = classifyDispatcherResponseFailure(
                response.exitCode,
                stdoutStr,
                stderrStr,
                extracted,
                info?.type,
              );
              this.recordScriptOutcome(proc, gen, outcome);
              if (response.exitCode !== 0) {
                req.reject(pythonExitError(response.exitCode, null, extracted, info));
              } else {
                req.resolve({
                  stdout: stdoutStr,
                  stderr: stderrStr,
                });
              }
            }
          } catch {
            // Not a valid response line
          }
        }
      });

      proc.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") {
          aiLog.error(`[bridge] Dispatcher error: ${err.message} (code: ${err.code})`, err);
          this.childFailed = true;
        } else if (!this.stoppedChildren.has(proc)) {
          // Skip error logging and crash accounting when we initiated the
          // teardown (shutdown() marks the child stopped before killing it);
          // mirrors "close".
          aiLog.error(`[bridge] Dispatcher error: ${err.message} (code: ${err.code})`, err);
          this.recordCrash();
        }
        this.rejectPendingForGeneration(
          gen,
          new SafeError(extractPythonError(err) || "Python dispatcher process error", {
            kind: "operational",
            code: err.code ?? "dispatcher-error",
          }),
        );
        if (this.child === proc) {
          this.child = null;
          this.childReady = false;
        }
      });

      proc.on("close", (code, signal) => {
        this.cleanupCancelFilesForGeneration(gen);
        if (this.child === proc) {
          this.child = null;
          this.childReady = false;
        }
        this.rejectPendingForGeneration(
          gen,
          new SafeError("Python dispatcher exited unexpectedly", {
            kind: "operational",
            code: "dispatcher-exit",
          }),
        );
        if (stderrBuf.trim()) {
          handleStderrLine(stderrBuf);
          stderrBuf = "";
        }
        if (code !== 0 && !this.stoppedChildren.has(proc)) {
          this.recordChildCrash(proc, describeUnexpectedExit(code, signal, stderrTail));
        }
      });

      return proc;
    } catch {
      this.childFailed = true;
      return null;
    }
  }

  private getChild(): ChildProcess | null {
    if (this.childFailed) return null;
    if (!this.child || this.child.killed) {
      if (Date.now() < this.backoffEnd) return null;
      this.child = this.startChild();
    }
    return this.child;
  }

  /**
   * Send a request to the persistent Python dispatcher.
   * Returns null if the dispatcher is unavailable (caller should fall back).
   */
  private dispatcherRun(
    scriptName: string,
    args: string[],
    options: PythonRunOptions = {},
    timeoutOverride?: number,
  ): Promise<{ stdout: string; stderr: string }> | null {
    if (options.signal?.aborted) return Promise.reject(pythonAbortError());
    const proc = this.getChild();
    const stdin = proc?.stdin;
    if (!proc || !stdin || !this.childReady) return null;

    const id = randomUUID();
    const timeout = timeoutOverride ?? resolvePythonTimeout(options.timeout);
    const cancelFile = options.signal
      ? join(tmpdir(), `snapotter-ai-cancel-${id}.flag`)
      : undefined;

    return new Promise((resolvePromise, rejectPromise) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (onAbort) options.signal?.removeEventListener("abort", onAbort);
      };

      const wrappedResolve = (result: { stdout: string; stderr: string }) => {
        cleanup();
        resolvePromise(result);
        this.armIdleTimer();
      };

      const wrappedReject = (err: Error) => {
        cleanup();
        rejectPromise(err);
        this.armIdleTimer();
      };

      if (timeout !== undefined) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          // Kill the stuck dispatcher so it restarts on the next request instead of
          // blocking all subsequent operations behind the timed-out script.
          if (this.child === proc) {
            this.child = null;
            this.childReady = false;
          }
          if (!proc.killed) {
            proc.kill("SIGTERM");
          }
          wrappedReject(pythonTimeoutError());
        }, timeout);
      }

      this.clearIdleTimer();
      this.pending.set(id, {
        resolve: wrappedResolve,
        reject: wrappedReject,
        onProgress: options.onProgress,
        stderrLines: [],
        // getChild() above either reused or just spawned the child this
        // request is written to, so the current generation is its generation.
        generation: this.generation,
      });

      onAbort = () => {
        this.pending.delete(id);
        if (isTimeoutAbortReason(options.signal?.reason)) {
          // A deadline abort means the script is probably hung, so stopping the
          // child is the only reliable way out. Leave it out of stoppedChildren
          // so a sibling cancel cannot retroactively mask the timeout crash.
          if (this.child === proc) {
            this.child = null;
            this.childReady = false;
          }
          if (!proc.killed) proc.kill("SIGTERM");
        } else if (cancelFile && this.child === proc) {
          // A user cancel stops only this request: drop a sentinel the
          // dispatcher polls and turns into a KeyboardInterrupt, keeping the
          // shared child (and its loaded models) alive for other AI jobs. If
          // the script ignores the interrupt, fall back to killing it after a
          // grace period rather than wedging every queued request.
          try {
            writeFileSync(cancelFile, "1");
            const escalation = setTimeout(() => {
              this.cleanupCancelFile(id);
              if (this.child === proc && !proc.killed) {
                this.stoppedChildren.add(proc);
                this.child = null;
                this.childReady = false;
                proc.kill("SIGTERM");
              }
            }, CANCEL_GRACE_MS);
            escalation.unref?.();
            this.cancelFiles.set(id, {
              path: cancelFile,
              generation: this.generation,
              escalation,
            });
          } catch {
            try {
              unlinkSync(cancelFile);
            } catch {
              // The sentinel was never created or is already gone.
            }
            if (!proc.killed) {
              this.stoppedChildren.add(proc);
              if (this.child === proc) {
                this.child = null;
                this.childReady = false;
              }
              proc.kill("SIGTERM");
            }
          }
        }
        wrappedReject(pythonAbortError());
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.signal?.aborted) {
        onAbort();
        return;
      }

      const msg: Record<string, unknown> = { id, script: scriptName.replace(".py", ""), args };
      if (cancelFile) msg._cancelFile = cancelFile;
      const otelCarrier: Record<string, string> = {};
      propagation.inject(context.active(), otelCarrier);
      if (otelCarrier.traceparent) {
        msg._otel = {
          traceparent: otelCarrier.traceparent,
          tracestate: otelCarrier.tracestate,
        };
      }
      const request = JSON.stringify(msg);
      try {
        stdin.write(`${request}\n`);
      } catch {
        this.pending.delete(id);
        wrappedReject(
          new SafeError("Python dispatcher stdin closed unexpectedly", {
            kind: "operational",
            code: "dispatcher-stdin-closed",
          }),
        );
      }
    });
  }

  // ── Per-request fallback (original implementation) ──────────────

  private runPerRequest(
    scriptName: string,
    args: string[],
    options: PythonRunOptions = {},
    timeoutOverride?: number,
  ): Promise<{ stdout: string; stderr: string }> {
    if (options.signal?.aborted) return Promise.reject(pythonAbortError());
    // Mirror the dispatcher's feature gate. The persistent dispatcher rejects
    // scripts whose bundle is not installed (in Python); this fallback spawns
    // scripts directly, so without the same check it would run them ungated
    // when the dispatcher is down (e.g. right after a model repair). Reject
    // with the same message the dispatcher path surfaces.
    if (missingBundleForScript(scriptName)) {
      return Promise.reject(
        new SafeError("feature_not_installed", {
          kind: "operational",
          code: "feature_not_installed",
        }),
      );
    }
    const scriptPath = resolve(PYTHON_DIR, scriptName);
    const timeout = timeoutOverride ?? resolvePythonTimeout(options.timeout);

    return new Promise((resolvePromise, rejectPromise) => {
      let activeAttempt = 0;
      let activeProcess: ChildProcess | null = null;
      let activeTimer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;

      const cleanup = () => {
        if (activeTimer) clearTimeout(activeTimer);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const rejectOnce = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectPromise(error);
      };
      const resolveOnce = (result: { stdout: string; stderr: string }) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolvePromise(result);
      };
      const onAbort = () => {
        if (settled) return;
        const processToStop = activeProcess;
        // Invalidate callbacks from the killed attempt before signaling it.
        activeAttempt++;
        if (processToStop && !processToStop.killed) processToStop.kill("SIGTERM");
        rejectOnce(pythonAbortError());
      };

      const trySpawn = (pythonBin: string, isFallback: boolean) => {
        if (settled) return;
        const attempt = ++activeAttempt;
        const proc = spawn(pythonBin, [scriptPath, ...args], {
          stdio: ["ignore", "pipe", "pipe"],
          env: this.buildEnv(),
        });
        activeProcess = proc;

        let stdout = "";
        const stderrLines: string[] = [];
        let stderrBuffer = "";
        let timedOut = false;

        const timer =
          timeout === undefined
            ? undefined
            : setTimeout(() => {
                if (attempt !== activeAttempt) return;
                timedOut = true;
                proc.kill("SIGTERM");
              }, timeout);
        activeTimer = timer;

        proc.stdout.on("data", (chunk: Buffer) => {
          if (attempt !== activeAttempt) return;
          stdout += chunk.toString();
        });

        const handleStderrLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;

          if (trimmed.startsWith("{")) {
            try {
              const parsed = JSON.parse(trimmed);
              if (typeof parsed?.progress === "number" && typeof parsed?.stage === "string") {
                if (!timedOut) options.onProgress?.(parsed.progress, parsed.stage);
                return;
              }
              if (parsed?.runtime !== undefined) {
                this.recordRuntimeStatus(parsed.runtime);
                return;
              }
              if (typeof parsed?.info === "string") {
                aiLog.info(`[python] ${parsed.info}`);
                return;
              }
              if (typeof parsed?.warning === "string") {
                aiLog.warn(`[python] ${parsed.warning}`);
              }
            } catch {
              // Malformed JSON object - collect as regular stderr.
            }
          } else if (trimmed.startsWith("[")) {
            // Forward diagnostic messages to Node.js logger and collect as regular stderr.
            aiLog.info(`[python] ${trimmed}`);
          }
          stderrLines.push(trimmed);
        };

        proc.stderr.on("data", (chunk: Buffer) => {
          if (attempt !== activeAttempt) return;
          stderrBuffer += chunk.toString();
          const lines = stderrBuffer.split("\n");
          stderrBuffer = lines.pop() ?? "";

          for (const line of lines) {
            handleStderrLine(line);
          }
        });

        proc.on("error", (err: NodeJS.ErrnoException) => {
          if (timer) clearTimeout(timer);
          if (attempt !== activeAttempt) return;
          if (err.code === "ENOENT" && !isFallback) {
            trySpawn("python3", true);
          } else {
            rejectOnce(
              new SafeError(extractPythonError(err) || "Failed to start Python process", {
                kind: "operational",
                code: err.code ?? "spawn-error",
              }),
            );
          }
        });

        proc.on("close", (code, signal) => {
          if (timer) clearTimeout(timer);
          if (attempt !== activeAttempt) return;

          if (stderrBuffer.trim()) {
            handleStderrLine(stderrBuffer);
          }

          if (timedOut) {
            rejectOnce(pythonTimeoutError());
            return;
          }

          const stderr = stderrLines.join("\n");

          if (code !== 0) {
            const raw = { stdout: stdout.trim(), stderr };
            rejectOnce(
              pythonExitError(code, signal, extractPythonError(raw), extractPythonErrorInfo(raw)),
            );
            return;
          }

          resolveOnce({ stdout: stdout.trim(), stderr });
        });
      };

      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      trySpawn(getPythonPath(this.venvPath), false);
    });
  }

  // ── Public API ──────────────────────────────────────────────────

  private isLocalGpuAvailable(framework?: GpuFramework): boolean {
    if (framework !== undefined) {
      return this.gpuFrameworks?.[framework] ?? this.gpuAvail;
    }
    return this.gpuAvail;
  }

  /**
   * Whether the Python dispatcher detected a CUDA GPU at startup, optionally
   * scoped to a specific inference framework (`torch`, `onnx`, `ctranslate2`).
   * Falls back to `this.gpuAvail` when `framework` is omitted or when
   * `this.gpuFrameworks` was not populated.
   */
  isGpuAvailable(framework?: GpuFramework): boolean {
    if (this.profile === "ai" && isRemoteAiConfigured()) {
      const remoteCaps = getRemoteAiCapabilities();
      if (remoteCaps?.reachable) {
        return framework !== undefined
          ? (remoteCaps.gpuFrameworks?.[framework] ?? remoteCaps.gpu)
          : remoteCaps.gpu;
      }
    }
    return this.isLocalGpuAvailable(framework);
  }

  /**
   * For CPU-only refusals: whether a GPU could be doing this work. Until the
   * dispatcher reports (boot, or a shutdown after a bundle install, until the
   * next AI request respawns it) the probe fields still hold their defaults, so
   * this answers from the device node, the same fallback the memory gate in
   * run() uses (#4746, #4502). A device node whose framework has no CUDA can
   * pass one request in that window; refusing every GPU host instead was worse.
   */
  gpuMayBeAvailable(
    framework: GpuFramework,
    deviceExists: (path: string) => boolean = existsSync,
  ): boolean {
    if (this.profile === "ai" && isRemoteAiConfigured()) {
      const remoteCaps = getRemoteAiCapabilities();
      if (remoteCaps === null) return true;
      if (remoteCaps.reachable) {
        return remoteCaps.gpuFrameworks?.[framework] ?? remoteCaps.gpu;
      }
    }
    return this.gpuProbed
      ? this.isLocalGpuAvailable(framework)
      : isNvidiaDevicePresent(deviceExists);
  }

  /**
   * gpuMayBeAvailable for work that always runs on this host's own sidecar,
   * whatever remote AI worker is configured (upscale_video, whose frames are
   * too many to ship over the wire).
   */
  localGpuMayBeAvailable(
    framework: GpuFramework,
    deviceExists: (path: string) => boolean = existsSync,
  ): boolean {
    return this.gpuProbed
      ? this.isLocalGpuAvailable(framework)
      : isNvidiaDevicePresent(deviceExists);
  }

  /**
   * Whether this host's own sidecar has CUDA for `framework`, asked of the
   * sidecar itself: starts it if needed and waits for its GPU probe, so a host
   * with a device node but no working CUDA is refused before any work, not
   * after a decode. Always local, whatever remote AI worker is configured.
   */
  async probeLocalGpu(framework: GpuFramework, signal?: AbortSignal): Promise<boolean> {
    if (!this.gpuProbed) await this.waitForReady(signal);
    return this.gpuProbed ? this.isLocalGpuAvailable(framework) : false;
  }

  getStatus(): DispatcherStatus {
    return {
      running: this.child !== null && !this.child.killed,
      ready: this.childReady,
      failed: this.childFailed,
      gpu: this.gpuAvail,
      pid: this.child?.pid ?? null,
      consecutiveCrashes: this.crashes,
      consecutiveScriptFailures: this.consecutiveScriptFailures,
      lastRecycleReason: this.lastRecycleReason,
      device: this.runtimeDevice,
      gpuExpected: this.runtimeGpuExpected,
      gpuFallback: this.runtimeGpuFallback,
    };
  }

  /**
   * Shut down the persistent dispatcher process.
   */
  shutdown(): void {
    // Clear per-framework probe state so a shutdown after installing or
    // resetting AI bundles re-probes on the next spawn instead of refusing
    // newly installed GPU frameworks against pre-install state.
    this.gpuProbed = false;
    this.gpuFrameworks = undefined;
    this.runtimeDevice = null;
    this.runtimeGpuExpected = false;
    this.runtimeGpuFallback = false;
    this.childScriptFailures = 0;
    this.stopChild();
  }

  /**
   * Eagerly start the Python dispatcher and wait for its readiness signal.
   * Returns the GPU status once ready, or {ready: false} on timeout/failure.
   * Safe to call multiple times -- idempotent if the dispatcher is already running.
   */
  init(timeoutMs = 30_000): Promise<{ ready: boolean; gpu: boolean }> {
    if (this.childReady) {
      return Promise.resolve({ ready: true, gpu: this.gpuAvail });
    }
    if (this.childFailed) {
      return Promise.resolve({ ready: false, gpu: false });
    }

    const proc = this.getChild();
    if (!proc) {
      return Promise.resolve({ ready: false, gpu: false });
    }

    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        clearInterval(poll);
        resolvePromise({ ready: false, gpu: false });
      }, timeoutMs);

      const poll = setInterval(() => {
        if (this.childReady) {
          clearTimeout(timer);
          clearInterval(poll);
          resolvePromise({ ready: true, gpu: this.gpuAvail });
        } else if (this.childFailed) {
          clearTimeout(timer);
          clearInterval(poll);
          resolvePromise({ ready: false, gpu: false });
        }
      }, 50);
    });
  }

  /** Whether a child has reported its GPU probe since the last shutdown(). */
  hasProbedGpu(): boolean {
    return this.gpuProbed;
  }

  /** init() that a caller's abort signal can cut short. */
  private waitForReady(signal: AbortSignal | undefined): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(pythonAbortError());
    const started = this.init();
    if (!signal) return started;
    return new Promise((resolvePromise, rejectPromise) => {
      const onAbort = () => rejectPromise(pythonAbortError());
      signal.addEventListener("abort", onAbort, { once: true });
      started.then(resolvePromise, rejectPromise).finally(() => {
        signal.removeEventListener("abort", onAbort);
      });
    });
  }

  /**
   * Run a Python script with real-time progress streaming via stderr.
   *
   * Tries the persistent dispatcher first for warm-start performance.
   * Falls back to per-request spawning if the dispatcher is unavailable.
   */
  run(
    scriptName: string,
    args: string[],
    options: PythonRunOptions = {},
  ): Promise<{ stdout: string; stderr: string }> {
    const tracer = trace.getTracer("snapotter-sidecar");
    const span = trace.getActiveSpan()
      ? tracer.startSpan("sidecar.execute", {
          attributes: {
            "sidecar.script": scriptName.replace(".py", ""),
            "sidecar.profile": this.profile,
          },
        })
      : null;

    // timeoutOverride is what is left of the call's budget after a venv lock
    // wait; undefined means the full budget from resolvePythonTimeout.
    const doRun = (timeoutOverride?: number): Promise<{ stdout: string; stderr: string }> => {
      if (this.profile === "ai") {
        const gpuAvailable =
          options.memoryOptions?.gpuAvailable ??
          (this.gpuProbed
            ? this.gpuAvail
            : isNvidiaDevicePresent(options.memoryOptions?.deviceExists));
        const gpuFrameworks =
          options.memoryOptions?.gpuFrameworks ??
          (options.memoryOptions?.gpuAvailable === undefined && this.gpuProbed
            ? this.gpuFrameworks
            : undefined);
        const toolId = options.toolId ?? options.memoryOptions?.toolId;
        const refusal = sidecarMemoryRefusal(scriptName, {
          ...options.memoryOptions,
          ...(toolId !== undefined ? { toolId } : {}),
          gpuAvailable,
          ...(gpuFrameworks !== undefined ? { gpuFrameworks } : {}),
        });
        if (refusal) {
          return Promise.reject(
            new SafeError(refusal, {
              kind: "operational",
              code: "insufficient-memory",
            }),
          );
        }
      }

      const viaDispatcher = (
        budgetMs: number | undefined,
      ): Promise<{ stdout: string; stderr: string }> => {
        // Try persistent dispatcher first
        const dispatcherPromise = this.dispatcherRun(scriptName, args, options, budgetMs);
        if (dispatcherPromise) {
          return dispatcherPromise.catch((err: Error) => {
            if (
              err.message === "Python dispatcher exited unexpectedly" ||
              err.message === "Python dispatcher stdin closed unexpectedly"
            ) {
              aiLog.warn(
                `[bridge] Dispatcher crashed during ${scriptName}, retrying with per-request process`,
              );
              return this.runPerRequest(scriptName, args, options, budgetMs).then((result) => ({
                ...result,
                stderr: `${result.stderr}\n[bridge] retried after dispatcher crash`,
              }));
            }
            throw err;
          });
        }

        // Fall back to per-request spawning
        return this.runPerRequest(scriptName, args, options, budgetMs);
      };

      // A lazy dispatcher starts on first use and exits when idle, so a request
      // usually finds no ready child. Wait for the shared start instead of
      // spawning a one-shot interpreter that would load the same libraries
      // again. A failed or backing-off child still falls through to per-request.
      if (
        this.exitWhenIdle &&
        !this.childReady &&
        !this.childFailed &&
        Date.now() >= this.backoffEnd
      ) {
        const budget = timeoutOverride ?? resolvePythonTimeout(options.timeout);
        const waitStartedAt = Date.now();
        return this.waitForReady(options.signal).then(() =>
          viaDispatcher(
            budget === undefined ? undefined : Math.max(1, budget - (Date.now() - waitStartedAt)),
          ),
        );
      }
      return viaDispatcher(timeoutOverride);
    };

    // Wraps the call's final promise, so a call rejected while it waits for
    // the venv lock ends its span too, not only one that reached the script.
    const endSpan = (
      call: Promise<{ stdout: string; stderr: string }>,
    ): Promise<{ stdout: string; stderr: string }> => {
      if (!span) return call;
      return call.then(
        (result) => {
          span.end();
          return result;
        },
        (err) => {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: err instanceof Error ? err.message : String(err),
          });
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.end();
          throw err;
        },
      );
    };

    // Serialize against bundle installs that mutate the shared venv: a job that
    // dlopens native libs (torch / onnxruntime CUDA) while pip rewrites them
    // segfaults the sidecar. In the common case the lock is free, so acquire it
    // synchronously and run inline (no microtask deferral, preserving the prior
    // call timing); only when an install holds it do we await.
    const runLocal = (): Promise<{ stdout: string; stderr: string }> => {
      if (!this.takesVenvLock) return doRun();
      const release = tryAcquireVenvRead();
      if (release) return doRun().finally(release);
      return this.waitForVenvThenRun(options, doRun);
    };

    if (this.profile === "ai" && isRemoteAiConfigured() && !isLocalOnlyScript(scriptName)) {
      return endSpan(this.runWithRemoteOffload(scriptName, args, options, runLocal));
    }

    return endSpan(runLocal());
  }

  private forwardRemoteStderr(stderr: string, onProgress?: ProgressCallback): void {
    if (!stderr) return;
    for (const line of stderr.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("{")) {
        try {
          const parsed = JSON.parse(trimmed) as {
            progress?: unknown;
            stage?: unknown;
            runtime?: unknown;
            info?: unknown;
            warning?: unknown;
          };
          if (typeof parsed?.progress === "number" && typeof parsed?.stage === "string") {
            onProgress?.(parsed.progress, parsed.stage);
            continue;
          }
          if (parsed?.runtime !== undefined) {
            this.recordRuntimeStatus(parsed.runtime);
            continue;
          }
          if (typeof parsed?.info === "string") {
            aiLog.info(`[python] ${parsed.info}`);
            continue;
          }
          if (typeof parsed?.warning === "string") {
            aiLog.warn(`[python] ${parsed.warning}`);
          }
        } catch {
          // Non-JSON diagnostic stderr line.
        }
      } else if (trimmed.startsWith("[")) {
        aiLog.info(`[python] ${trimmed}`);
      }
    }
  }

  private async runWithRemoteOffload(
    scriptName: string,
    args: string[],
    options: PythonRunOptions,
    runLocal: () => Promise<{ stdout: string; stderr: string }>,
  ): Promise<{ stdout: string; stderr: string }> {
    const config = resolveRemoteAiConfig();
    if (!config) return runLocal();
    if (options.signal?.aborted) throw pythonAbortError();

    const timeoutMs = resolvePythonTimeout(options.timeout);
    try {
      const response = await executeRemoteAiScript(config, scriptName, args, {
        timeoutMs,
        signal: options.signal,
      });
      this.forwardRemoteStderr(response.stderr, options.onProgress);
      if (response.exitCode !== 0) {
        const raw = { stdout: response.stdout, stderr: response.stderr };
        throw pythonExitError(
          response.exitCode,
          null,
          extractPythonError(raw),
          extractPythonErrorInfo(raw),
        );
      }
      return { stdout: response.stdout, stderr: response.stderr };
    } catch (err) {
      if (err instanceof RemoteAiUnreachableError) {
        if (config.fallback === "none") {
          throw new SafeError(
            `Remote AI worker at ${config.origin} is unreachable and local fallback is disabled (AI_REMOTE_FALLBACK=none).`,
            { kind: "operational", code: "ai-remote-unreachable", statusCode: 503, cause: err },
          );
        }
        const missingLocalBundle = missingBundleForScript(scriptName);
        if (missingLocalBundle) {
          throw new SafeError(
            `Remote AI worker at ${config.origin} is unreachable, and feature bundle "${missingLocalBundle}" is not installed locally.`,
            { kind: "operational", code: "ai-remote-unreachable", statusCode: 503, cause: err },
          );
        }
        aiLog.warn(
          `[bridge] Remote AI worker at ${config.origin} unreachable for ${scriptName} (${err.message}); falling back to local execution`,
        );
        return runLocal();
      }
      if (err instanceof RemoteAiBundleMissingError) {
        if (config.fallback === "local" && !missingBundleForScript(scriptName)) {
          aiLog.warn(
            `[bridge] Remote AI worker at ${config.origin} lacks bundle "${err.bundleId}" for ${scriptName}; falling back to local execution`,
          );
          return runLocal();
        }
        throw new SafeError("feature_not_installed", {
          kind: "operational",
          code: "feature_not_installed",
        });
      }
      throw err;
    }
  }

  /**
   * Slow path of run(): an install holds or awaits the venv lock. The call's
   * timeout covers the wait too, so a call never waits out an install and
   * then gets its whole budget again (#4601). An unlimited budget
   * (PROCESSING_TIMEOUT_S=0) never times the wait out.
   */
  private waitForVenvThenRun(
    options: PythonRunOptions,
    doRun: (timeoutOverride?: number) => Promise<{ stdout: string; stderr: string }>,
  ): Promise<{ stdout: string; stderr: string }> {
    if (options.signal?.aborted) return Promise.reject(pythonAbortError());
    const budget = resolvePythonTimeout(options.timeout);
    const waitStartedAt = Date.now();
    const wait = new AbortController();
    let timedOut = false;
    const timer =
      budget === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            wait.abort();
          }, budget);
    const forwardAbort = () => wait.abort();
    options.signal?.addEventListener("abort", forwardAbort, { once: true });
    const stopWaiting = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", forwardAbort);
    };
    return acquireVenvRead(wait.signal).then(
      (r) => {
        stopWaiting();
        const remaining =
          budget === undefined ? undefined : Math.max(1, budget - (Date.now() - waitStartedAt));
        return doRun(remaining).finally(r);
      },
      () => {
        stopWaiting();
        return Promise.reject(timedOut ? pythonTimeoutError() : pythonAbortError());
      },
    );
  }
}

// ── Singleton AI dispatcher (preserves existing module-level API) ──

let aiDispatcher: PythonDispatcher | null = null;

function getAiDispatcher(): PythonDispatcher {
  if (!aiDispatcher) aiDispatcher = new PythonDispatcher({ profile: "ai" });
  return aiDispatcher;
}

/**
 * Whether the Python dispatcher detected a CUDA GPU at startup, optionally
 * scoped to a specific inference framework (`torch`, `onnx`, `ctranslate2`).
 */
export function isGpuAvailable(framework?: GpuFramework): boolean {
  return getAiDispatcher().isGpuAvailable(framework);
}

/**
 * Whether a GPU could run work for `framework`. Use this, not isGpuAvailable,
 * to decide a CPU-only refusal: before the dispatcher's first probe it answers
 * from the device node instead of "no GPU".
 */
export function gpuMayBeAvailable(
  framework: GpuFramework,
  deviceExists?: (path: string) => boolean,
): boolean {
  return getAiDispatcher().gpuMayBeAvailable(framework, deviceExists);
}

/** Probed counterpart of localGpuMayBeAvailable; see PythonDispatcher.probeLocalGpu. */
export function probeLocalGpu(framework: GpuFramework, signal?: AbortSignal): Promise<boolean> {
  return getAiDispatcher().probeLocalGpu(framework, signal);
}

/** Local-only counterpart of gpuMayBeAvailable; see PythonDispatcher.localGpuMayBeAvailable. */
export function localGpuMayBeAvailable(
  framework: GpuFramework,
  deviceExists?: (path: string) => boolean,
): boolean {
  return getAiDispatcher().localGpuMayBeAvailable(framework, deviceExists);
}

/**
 * Switch the AI dispatcher to start on first use and exit when idle (see
 * AI_SIDECAR_IDLE_TIMEOUT). The API server calls this instead of starting the
 * dispatcher at boot.
 */
export function enableLazyAiDispatcher(): void {
  getAiDispatcher().enableLazyLifecycle();
}

export function getDispatcherStatus(): DispatcherStatus {
  return getAiDispatcher().getStatus();
}

/**
 * Shut down the persistent dispatcher process.
 */
export function shutdownDispatcher(): void {
  getAiDispatcher().shutdown();
}

/**
 * Eagerly start the Python dispatcher and wait for its readiness signal.
 * Returns the GPU status once ready, or {ready: false} on timeout/failure.
 * Safe to call multiple times -- idempotent if the dispatcher is already running.
 */
export function initDispatcher(timeoutMs = 30_000): Promise<{ ready: boolean; gpu: boolean }> {
  return getAiDispatcher().init(timeoutMs);
}

/**
 * Run a Python script with real-time progress streaming via stderr.
 *
 * Tries the persistent dispatcher first for warm-start performance.
 * Falls back to per-request spawning if the dispatcher is unavailable.
 */
export function runPythonWithProgress(
  scriptName: string,
  args: string[],
  options: PythonRunOptions = {},
): Promise<{ stdout: string; stderr: string }> {
  return getAiDispatcher().run(scriptName, args, options);
}

// biome-ignore lint/suspicious/noExplicitAny: matches JSON.parse return type
export function parseStdoutJson(stdout: string): any {
  const matched = stdout.match(/\{[\s\S]*\}$/);
  if (!matched) {
    // SafeError so the broken-contract reason reaches Sentry instead of the
    // scrubber's type-only "Error: Error" fallback.
    throw new SafeError("No JSON response from Python script", { kind: "bug", code: "no-json" });
  }
  return JSON.parse(matched[0]);
}

// ── Docs-profile dispatcher ──────────────────────────────────────

let docsDispatcher: PythonDispatcher | null = null;

/** Lazy docs-profile dispatcher instance (same protocol, no new IPC). */
export function getDocsDispatcher(): PythonDispatcher {
  if (!docsDispatcher)
    docsDispatcher = new PythonDispatcher({ profile: "docs", ...docsDispatcherOptions() });
  return docsDispatcher;
}

/**
 * Switch the docs dispatcher to start on first use and exit when idle (see
 * AI_SIDECAR_IDLE_TIMEOUT), the same lifecycle as enableLazyAiDispatcher.
 */
export function enableLazyDocsDispatcher(): void {
  getDocsDispatcher().enableLazyLifecycle();
}

/**
 * Diagnostic notices a docs script forwarded as `{"warning": ...}` lines on
 * stderr during one request, in arrival order. The sidecar that emits them
 * already dedupes and caps its notice (#1203), so this keeps one entry per
 * line and never splits a notice into its URLs. Every other stderr line
 * (progress, `[python]` diagnostics, tracebacks) is ignored.
 */
export function extractSidecarWarnings(stderr: string): string[] {
  const warnings: string[] = [];
  for (const line of stderr.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const warning = (parsed as { warning?: unknown }).warning;
      if (typeof warning === "string" && warning.trim()) warnings.push(warning);
    } catch {
      // Not a standalone JSON object line.
    }
  }
  return warnings;
}

async function runDocsScriptRaw(
  script: string,
  args: Record<string, unknown>,
  opts?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<{ stdout: string; stderr: string }> {
  // Ensure .py extension: the dispatcher protocol strips it for the
  // in-process path, while the per-request fallback needs it for the
  // file path on disk.
  const scriptFile = script.endsWith(".py") ? script : `${script}.py`;
  const runOpts: PythonRunOptions = {};
  if (opts?.timeoutMs !== undefined) runOpts.timeout = opts.timeoutMs;
  if (opts?.signal !== undefined) runOpts.signal = opts.signal;
  return getDocsDispatcher().run(
    scriptFile,
    [JSON.stringify(args)],
    Object.keys(runOpts).length > 0 ? runOpts : undefined,
  );
}

export async function runDocsScript(
  script: string,
  args: Record<string, unknown>,
  opts?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<string> {
  const result = await runDocsScriptRaw(script, args, opts);
  return result.stdout;
}

/**
 * What a docs script produced for one run: its JSON stdout line plus any
 * warnings the sidecar forwarded on stderr. Callers that have somewhere to
 * show a notice (a job result, a tool route) use this instead of
 * runDocsScript, which drops stderr.
 */
export interface DocsScriptOutput {
  stdout: string;
  warnings: string[];
}

export async function runDocsScriptWithWarnings(
  script: string,
  args: Record<string, unknown>,
  opts?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<DocsScriptOutput> {
  const result = await runDocsScriptRaw(script, args, opts);
  return { stdout: result.stdout, warnings: extractSidecarWarnings(result.stderr) };
}

export {
  BINARY_FRAME_CONTENT_TYPE,
  DEFAULT_REMOTE_CONNECT_TIMEOUT_MS,
  getRemoteAiCapabilities,
  getRemoteInstalledBundles,
  getRemoteOcrRuntime,
  isLoopbackHost,
  isRemoteAiConfigured,
  normalizeRemoteAiUrl,
  type RemoteAiCapabilities,
  type RemoteAiConfig,
  type RemoteAiFallbackMode,
  type RemoteOcrRuntimeCapability,
  type RemoteOcrRuntimeUnavailable,
  type RemoteOcrRuntimeUnavailableReason,
  refreshRemoteAiCapabilities,
  resetRemoteAiStateForTests,
  resolveRemoteAiConfig,
};

export async function shutdownDocsDispatcher(): Promise<void> {
  docsDispatcher?.shutdown();
  docsDispatcher = null;
}
