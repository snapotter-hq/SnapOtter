import { spawn } from "node:child_process";
import { ToolInputError } from "@snapotter/shared";
import { engineCrashError, engineCrashSignal, wrapWithMemoryLimit } from "@snapotter/shared/server";
import { resolveQpdf } from "./binaries.js";

/**
 * A qpdf invocation outlived its time budget and was killed. Distinct from a
 * structural failure: the file may be perfectly healthy, just slow to process
 * on this host.
 */
export class QpdfTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QpdfTimeoutError";
  }
}

const QPDF_CRASHED_MESSAGE = "The document engine (qpdf) crashed while processing this file.";

function qpdfSpawnFailure(
  bin: string,
  code: null | 126 | 127,
  signal: NodeJS.Signals | null,
  output: string,
): NodeJS.ErrnoException {
  const errno = code === 127 ? "ENOENT" : code === 126 ? "ENOEXEC" : "ENOMEM";
  const detail = output.slice(-1000).trim();
  const msg = detail ? `qpdf exited ${code ?? signal}: ${detail}` : `spawn ${bin} ${errno}`;
  return Object.assign(new Error(msg), {
    code: errno,
    syscall: "spawn",
    path: bin,
    ...(signal ? { signal } : {}),
  });
}

/**
 * qpdf failures caused by what the user asked for rather than by the file or
 * by us: a page range that doesn't fit the document ("error at * in numeric
 * range *13: number 13 out of range", or "invalid range syntax") and a wrong
 * decrypt password. Both exit 2, the same code as real damage, so stderr is
 * the only tell.
 */
export type QpdfInputFault = "page-range" | "invalid-password";

interface QpdfInputFaultRule {
  pattern: RegExp;
  fault: QpdfInputFault;
  message: string;
  /** The code the web app translates the failure from (#4679). */
  code: string;
}

// First match wins: a page past the end, then any other range qpdf rejects
// (bad syntax), so each gets the code that says which.
const QPDF_INPUT_FAULTS: ReadonlyArray<QpdfInputFaultRule> = [
  {
    pattern: /\bin numeric range\b.*\bout of range\b/,
    fault: "page-range",
    message: "The page range doesn't match this PDF's pages.",
    code: "PAGE_OUT_OF_RANGE",
  },
  {
    pattern: /\bin numeric range\b/,
    fault: "page-range",
    message: "The page range doesn't match this PDF's pages.",
    code: "INVALID_PAGE_RANGE",
  },
  // Neutral wording: most callers never take a password, so "wrong password"
  // would blame the user for one they didn't give. unlock-pdf says it itself.
  {
    pattern: /: invalid password\s*$/m,
    fault: "invalid-password",
    message: "This PDF is password-protected.",
    code: "PDF_PASSWORD_PROTECTED",
  },
];

function qpdfInputError(code: number, detail: string): ToolInputError | undefined {
  if (code !== 2) return undefined;
  const rule = QPDF_INPUT_FAULTS.find(({ pattern }) => pattern.test(detail));
  if (!rule) return undefined;
  return Object.assign(
    new ToolInputError(rule.message, {
      cause: new Error(`qpdf exited ${code}: ${detail}`),
      code: rule.code,
    }),
    { qpdfFault: rule.fault },
  );
}

/** The input fault a runQpdf rejection was classified as, if any. */
export function qpdfInputFault(err: unknown): QpdfInputFault | undefined {
  const fault = (err as { qpdfFault?: unknown } | null)?.qpdfFault;
  return fault === "page-range" || fault === "invalid-password" ? fault : undefined;
}

export interface QpdfOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** @internal Shared qpdf CLI runner for doc-engine modules; not part of the public package API. */
export function runQpdf(
  args: string[],
  timeoutOrOpts: number | QpdfOptions = 30_000,
  opts?: QpdfOptions,
): Promise<string> {
  const resolvedOpts: QpdfOptions =
    typeof timeoutOrOpts === "number"
      ? { ...opts, timeoutMs: opts?.timeoutMs ?? timeoutOrOpts }
      : timeoutOrOpts;
  if (resolvedOpts.signal?.aborted) {
    return Promise.reject(new Error("Canceled"));
  }
  const bin = resolveQpdf();
  if (!bin)
    return Promise.reject(new Error("qpdf binary not found (set QPDF_PATH or install qpdf)"));
  const timeoutMs = resolvedOpts.timeoutMs ?? 30_000;
  const abortSignal = resolvedOpts.signal;
  return new Promise<string>((resolvePromise, reject) => {
    const [limBin, limArgs] = wrapWithMemoryLimit(bin, args);
    const child = spawn(limBin, limArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abortSignal?.removeEventListener("abort", onAbort);
      child.kill("SIGKILL");
      reject(new Error("Canceled"));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      abortSignal?.removeEventListener("abort", onAbort);
      child.kill("SIGKILL");
      reject(new QpdfTimeoutError(`qpdf timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString("utf8");
    });
    child.stderr.on("data", (c: Buffer) => {
      err = (err + c.toString("utf8")).slice(-4096);
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abortSignal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abortSignal?.removeEventListener("abort", onAbort);
      // qpdf exit codes: 0 = success, 2 = errors (real failure),
      // 3 = warnings only (file processed successfully despite minor
      // structural quirks common in web-generated and scanned PDFs).
      if (code === 0 || code === 3) {
        resolvePromise(out);
        return;
      }
      const detail = err.slice(-1000).trim() ? err.slice(-1000) : out.slice(-1000);
      const crashSignal = engineCrashSignal(code, signal);
      if (crashSignal) {
        reject(engineCrashError(QPDF_CRASHED_MESSAGE, "qpdf", crashSignal, detail));
        return;
      }
      if (code === null || code === 126 || code === 127) {
        reject(qpdfSpawnFailure(bin, code, signal, detail));
        return;
      }
      reject(qpdfInputError(code, detail) ?? new Error(`qpdf exited ${code}: ${detail}`));
    });
    abortSignal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Structural check; throws with qpdf's diagnostics on damage. */
export async function qpdfCheck(filePath: string, opts?: QpdfOptions): Promise<void> {
  await runQpdf(["--check", filePath], opts);
}

/**
 * True when the PDF requires a password to open. qpdf --requires-password
 * exits 0 when a password is required (2 = not encrypted, 3 = encrypted but
 * the correct password was supplied), so this cannot be a throw-on-nonzero
 * call.
 *
 * Verified against qpdf 12.1.0:
 *   encrypted fixture (no pw)  -> exit 0
 *   plain fixture              -> exit 2
 *   encrypted + correct pw     -> exit 3
 *   encrypted + wrong pw       -> exit 0
 */
export async function qpdfRequiresPassword(
  filePath: string,
  opts: QpdfOptions = {},
): Promise<boolean> {
  return qpdfExitProbe(["--requires-password", filePath], opts);
}

/**
 * True when the PDF is encrypted at all, including an owner-password-only
 * file that opens without a password. qpdf --is-encrypted exits 0 when it is
 * and 2 when it is not.
 */
export async function qpdfIsEncrypted(filePath: string, opts: QpdfOptions = {}): Promise<boolean> {
  return qpdfExitProbe(["--is-encrypted", filePath], opts);
}

/** A qpdf call that answers with its exit code: 0 is yes, 2 or 3 is no. */
async function qpdfExitProbe(args: string[], opts: QpdfOptions): Promise<boolean> {
  if (opts.signal?.aborted) {
    throw new Error("Canceled");
  }
  const bin = resolveQpdf();
  if (!bin) throw new Error("qpdf binary not found (set QPDF_PATH or install qpdf)");
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return new Promise<boolean>((resolvePromise, reject) => {
    const [limBin, limArgs] = wrapWithMemoryLimit(bin, args);
    const child = spawn(limBin, limArgs, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let err = "";
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      child.kill("SIGKILL");
      reject(new Error("Canceled"));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", onAbort);
      child.kill("SIGKILL");
      reject(new QpdfTimeoutError(`qpdf timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stderr.on("data", (c: Buffer) => {
      err = (err + c.toString("utf8")).slice(-4096);
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (code === 0) {
        resolvePromise(true);
        return;
      }
      if (code === 2 || code === 3) {
        resolvePromise(false);
        return;
      }
      const crashSignal = engineCrashSignal(code, signal);
      if (crashSignal) {
        reject(engineCrashError(QPDF_CRASHED_MESSAGE, "qpdf", crashSignal, err));
        return;
      }
      if (code === null || code === 126 || code === 127) {
        reject(qpdfSpawnFailure(bin, code, signal, err));
        return;
      }
      reject(new Error(`qpdf exited ${code}: ${err.slice(-1000)}`));
    });
    opts.signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function qpdfPageCount(filePath: string, opts?: QpdfOptions): Promise<number> {
  const out = await runQpdf(["--show-npages", filePath], opts);
  const n = Number(out.trim());
  if (!Number.isFinite(n)) throw new Error(`qpdf returned a non-numeric page count: ${out.trim()}`);
  return n;
}
