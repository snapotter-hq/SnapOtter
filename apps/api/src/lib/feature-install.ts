/**
 * Feature bundle install machinery: the FIFO queue, the installer child, and
 * the OCR runtime path.
 *
 * It lives outside `routes/features.ts` so a boot-time preload or the
 * `features:preload` CLI can queue an install with no HTTP request, API key, or
 * admin session. The routes call `pump` and `queueBundleInstallIfNeeded` here;
 * nothing below is HTTP-aware.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import {
  acquireVenvLock,
  buildInstallerEnv,
  getOcrRuntimeEffectiveMemoryBytes,
  handoffOcrDispatcher,
  probeOcrDispatcher,
  resolveAiVenvPath,
  rotateOcrDispatcher,
  selectOcrRuntimeTarget,
  shutdownDispatcher,
} from "@snapotter/ai";
import {
  type AiBundleActionProperties,
  type AiInstallErrorKind,
  ANALYTICS_EVENTS,
  APP_VERSION,
} from "@snapotter/shared";
import { env } from "../config.js";
import {
  cancelSingleJobGuarded,
  refreshFeatureInstallStream,
  releaseFeatureInstallStream,
  reserveFeatureInstallStream,
  updateSingleFileProgress,
} from "../routes/progress.js";
import { aiInstallFailureError, classifyAiInstallFailure } from "./ai-install-failure.js";
import { trackEvent } from "./analytics.js";
import { reportError } from "./error-report.js";
import {
  clearActive,
  dequeue,
  enqueue,
  getActiveBundleId,
  peekQueue,
  removeQueued,
  setActive,
} from "./feature-install-queue.js";
import {
  acquireInstallLock,
  getAiDir,
  getAiMutationEpoch,
  getInstallLockFdForChild,
  getInstallScriptPath,
  getManifestPath,
  getModelsDir,
  invalidateCache,
  isFeatureInstalled,
  markUninstalled,
  readManifest,
  releaseInstallLock,
  setInstallProgress,
  verifyBundleModels,
} from "./feature-status.js";
import { evaluateInstallWatchdog } from "./install-watchdog.js";
import { logErrorWithCauses } from "./log-error-with-causes.js";
import { logger } from "./logger.js";
import {
  downloadVerifiedRuntimeRelease,
  loadOcrRuntimeTrustKeys,
  purgeOcrRuntimeDownloads,
  remainingInstallerTimeoutMs,
  runOcrRuntimeInstaller,
  runOcrRuntimeMaintenance,
  waitWithOcrRuntimeHeartbeat,
} from "./ocr-runtime-install.js";

const pythonPath = `${resolveAiVenvPath()}/bin/python3`;

export async function handoffInstalledOcrRuntime(
  installResult: Record<string, unknown>,
  installLockFd: number,
): Promise<void> {
  const generation = installResult.generation;
  if (typeof generation !== "string" || !generation) {
    throw new Error("OCR runtime installer did not return its activated generation");
  }
  const runtimeOptions = { aiDataDir: getAiDir() };
  try {
    await handoffOcrDispatcher(runtimeOptions);
    const commitOptions = {
      aiDataDir: getAiDir(),
      expectedGeneration: generation,
      installLockFd,
    };
    try {
      await runOcrRuntimeMaintenance("commit", commitOptions);
    } catch (commitError) {
      try {
        await runOcrRuntimeMaintenance("commit", commitOptions);
      } catch (retryError) {
        throw new AggregateError(
          [commitError, retryError],
          "OCR runtime activation commit failed twice",
        );
      }
    }
    return;
  } catch (activationError) {
    let rollback: Record<string, unknown>;
    try {
      rollback = await runOcrRuntimeMaintenance("rollback", {
        aiDataDir: getAiDir(),
        expectedGeneration: generation,
        installLockFd,
      });
    } catch (rollbackError) {
      throw new Error("OCR runtime handoff failed and activation rollback also failed", {
        cause: new AggregateError([activationError, rollbackError]),
      });
    }

    if (rollback.committed === true) {
      if (rollback.committedGeneration !== generation) {
        throw new Error("OCR runtime rollback returned a mismatched committed generation", {
          cause: activationError,
        });
      }
      // Both commit subprocesses may have atomically committed and then lost
      // their output. Exact committed state is the successful terminal state.
      logErrorWithCauses(
        logger,
        { err: activationError },
        "[ocr-runtime] OCR runtime handoff recovered from a double commit failure",
        "warn",
      );
      return;
    }

    if (typeof rollback.restoredGeneration === "string") {
      try {
        await probeOcrDispatcher(runtimeOptions);
      } catch (probeError) {
        try {
          await rotateOcrDispatcher(runtimeOptions);
        } catch (recoveryError) {
          throw new Error(
            "OCR runtime handoff failed; the prior descriptor was restored but its local dispatcher could not be recovered",
            { cause: new AggregateError([activationError, probeError, recoveryError]) },
          );
        }
      }
    }
    throw new Error("OCR runtime readiness handoff failed; activation was rolled back", {
      cause: activationError,
    });
  }
}

// Typed so an action missing from AI_BUNDLE_ACTIONS fails tsc instead of being
// dropped by the allowlist at runtime.
export function trackBundleAction(properties: AiBundleActionProperties): void {
  trackEvent(ANALYTICS_EVENTS.AI_BUNDLE_ACTION, { ...properties });
}

function trackInstallFailed(
  bundleId: string,
  installStartTime: number,
  errorKind: AiInstallErrorKind,
): void {
  trackBundleAction({
    bundle_id: bundleId,
    action: "install_failed",
    duration_ms: Date.now() - installStartTime,
    error_kind: errorKind,
  });
}

/**
 * Analytics plus Sentry for a failed venv bundle install. The OCR runtime path
 * reports its own (structured) error to Sentry, so it only tracks the event.
 */
function reportInstallFailure(
  bundleId: string,
  installStartTime: number,
  errorKind: AiInstallErrorKind,
): void {
  trackInstallFailed(bundleId, installStartTime, errorKind);
  // The install can start from pump() after an earlier bundle's install, so
  // the event inherits that request's transaction; the subsystem names the
  // bundle that actually failed.
  void reportError(aiInstallFailureError(errorKind), {
    source: "ai-install",
    subsystem: bundleId,
  });
}

function startOcrInstall(bundleId: string, jobId: string, installLockFd: number): void {
  const installStartTime = Date.now();
  const installDeadline =
    env.INSTALL_MAX_MS > 0 ? performance.now() + env.INSTALL_MAX_MS : undefined;
  const cancelRequest = new AbortController();
  // Activation extracts, tests, and hands the new runtime generation over; a
  // stop mid-handoff is what the rollback machinery recovers from, so that
  // phase has to finish.
  let activating = false;
  activeInstallCancels.set(jobId, {
    cancel: () => {
      if (activating) return { canceled: false, reason: "ocr-activating" };
      cancelRequest.abort();
      return { canceled: true };
    },
  });
  void (async () => {
    setInstallProgress(bundleId, { percent: 0, stage: "Preparing OCR runtime" }, null);
    let finalized = false;
    const finalize = () => {
      if (finalized) return false;
      finalized = true;
      activeInstallCancels.delete(jobId);
      releaseInstallLock();
      clearActive();
      return true;
    };
    try {
      const target = resolveOcrInstallTarget();
      const manifest = readManifest();
      const bundleRepo = manifest?.bundleRepo;
      if (!bundleRepo) throw new Error("OCR runtime bundle repository is not configured");
      const trustKeys = loadOcrRuntimeTrustKeys(
        process.env.SNAPOTTER_OCR_RUNTIME_TRUST_STORE || undefined,
      );
      const release = await downloadVerifiedRuntimeRelease({
        aiDataDir: getAiDir(),
        installLockFd,
        bundleRepo,
        version: APP_VERSION,
        target,
        trustKeys,
        timeoutMs: env.INSTALL_MAX_MS,
        stallTimeoutMs: env.INSTALL_STALL_MS,
        signal: cancelRequest.signal,
        onProgress: (percent, stage) => {
          setInstallProgress(bundleId, { percent, stage }, null);
          void updateSingleFileProgress({ jobId, phase: "processing", percent, stage });
        },
      });
      // A cancel accepted while the finished download was settling still wins.
      cancelRequest.signal.throwIfAborted();
      activating = true;
      const activationStage = "Activating OCR runtime: extracting, verifying, and testing";
      const reportActivation = () => {
        setInstallProgress(bundleId, { percent: 92, stage: activationStage }, null);
        void updateSingleFileProgress({
          jobId,
          phase: "processing",
          percent: 92,
          stage: activationStage,
        });
      };
      reportActivation();
      const installResult = await waitWithOcrRuntimeHeartbeat(
        runOcrRuntimeInstaller({
          release,
          aiDataDir: getAiDir(),
          installLockFd,
          timeoutMs: remainingInstallerTimeoutMs(installDeadline, performance.now()),
        }),
        reportActivation,
      );
      await handoffInstalledOcrRuntime(installResult, installLockFd);
      scheduleOcrRuntimeGc();
      try {
        await purgeOcrRuntimeDownloads(getAiDir(), installLockFd);
      } catch (error) {
        logger.warn(
          { err: error, bundleId, jobId },
          "[ocr-runtime] Unable to purge verified download cache",
        );
      }
      if (!finalize()) return;
      invalidateCache();
      setInstallProgress(bundleId, null, null);
      await updateSingleFileProgress({
        jobId,
        phase: "complete",
        percent: 100,
        stage: "Complete",
        result: { bundleId },
      });
      trackBundleAction({
        bundle_id: bundleId,
        action: "installed",
        duration_ms: Date.now() - installStartTime,
      });
    } catch (error) {
      if (cancelRequest.signal.aborted && !finalized) {
        await settleCanceledOcrInstall(bundleId, jobId, installLockFd, finalize);
        return;
      }
      if (!finalize()) {
        // Only the success path finalizes first, so the runtime is installed
        // and active; what failed is the bookkeeping after it.
        logErrorWithCauses(
          logger,
          { err: error, bundleId, jobId },
          "[ocr-runtime] OCR runtime installed, but finishing the install job failed",
        );
        return;
      }
      // The UI gets the top-level message only; the log keeps the cause chain,
      // which for a failed handoff and rollback holds both errors (#1504).
      logErrorWithCauses(
        logger,
        { err: error, bundleId, jobId },
        "[ocr-runtime] OCR install failed",
      );
      // This install often starts from pump() after an earlier bundle's install
      // finishes, so the event inherits that earlier request's transaction (a
      // background-removal install, say). The subsystem tag names the real one.
      void reportError(error, { source: "ai-install", subsystem: "ocr-runtime" });
      const errorMessage = error instanceof Error ? error.message : String(error);
      trackInstallFailed(
        bundleId,
        installStartTime,
        classifyAiInstallFailure({ message: errorMessage, error }),
      );
      setInstallProgress(bundleId, null, errorMessage);
      try {
        await updateSingleFileProgress({
          jobId,
          phase: "failed",
          percent: 0,
          error: errorMessage,
        });
      } catch (recordError) {
        // Nothing awaits this block, so a rejection escaping it would be
        // unhandled, and that ends the process when no handler is installed.
        logErrorWithCauses(
          logger,
          { err: recordError, bundleId, jobId },
          "[ocr-runtime] Recording the failed OCR install failed",
        );
      }
    } finally {
      pump();
    }
  })();
}

/**
 * A canceled OCR install stopped before activation, so nothing was installed;
 * drop the partial download while the install lease is still held, then free
 * the queue. It settles as canceled, not failed, so a user's cancel never
 * reaches the failure analytics or Sentry.
 */
async function settleCanceledOcrInstall(
  bundleId: string,
  jobId: string,
  installLockFd: number,
  finalize: () => boolean,
): Promise<void> {
  try {
    await purgeOcrRuntimeDownloads(getAiDir(), installLockFd);
  } catch (error) {
    logger.warn(
      { err: error, bundleId, jobId },
      "[ocr-runtime] Unable to purge the canceled OCR runtime download",
    );
  }
  finalize();
  setInstallProgress(bundleId, null, null);
  try {
    await cancelSingleJobGuarded({ jobId });
  } catch (error) {
    // Nothing awaits the install, so a rejection here would go unhandled.
    logErrorWithCauses(
      logger,
      { err: error, bundleId, jobId },
      "[ocr-runtime] Recording the canceled OCR install failed",
    );
  }
}

/**
 * Why a cancel left an install running. "venv-write": the installer holds the
 * venv writer lock, and a kill mid-write tears the shared venv every AI tool
 * loads from, so that phase has to finish. "ocr-activating": the OCR runtime
 * is being extracted and handed over, which has to finish for the same reason.
 */
export type InstallCancelRefusal = "venv-write" | "ocr-activating" | "not-found";
export type InstallCancelResult =
  | { canceled: true }
  | { canceled: false; reason: InstallCancelRefusal };

// Cancel hooks for running installs, keyed by job id. startInstall registers
// one per venv child and startOcrInstall one per OCR install; each removes its
// own when it finalizes.
const activeInstallCancels = new Map<string, { cancel: () => InstallCancelResult }>();

/**
 * Cancel a feature install by its job id. A queued install leaves the queue
 * and its job settles as canceled now; a running one is signalled, and its
 * close handler settles the job and frees the locks the same way any other
 * exit does, so the next queued bundle still starts.
 */
export async function cancelFeatureInstall(jobId: string): Promise<InstallCancelResult> {
  if (removeQueued(jobId)) {
    await cancelSingleJobGuarded({ jobId });
    return { canceled: true };
  }
  const activeInstall = activeInstallCancels.get(jobId);
  if (activeInstall) return activeInstall.cancel();
  return { canceled: false, reason: "not-found" };
}

/**
 * Spawn the installer child for a bundle and wire up progress / analytics /
 * error reporting. The child is detached from any HTTP request, so it finalizes
 * via its own close/error handlers regardless of the connection. On exit it
 * releases the venv + file locks, clears the active slot, and pumps the queue
 * so the next waiting bundle starts automatically.
 *
 * Precondition: the file install lock is already held for `bundleId` and the
 * queue's active slot is already set to it (pump() does both before calling).
 */
function startInstall(bundleId: string, jobId: string, installLockFd: number): void {
  void refreshReservedInstall(jobId);
  trackBundleAction({
    bundle_id: bundleId,
    action: "install_started",
    duration_ms: 0,
  });
  if (bundleId === "ocr") {
    startOcrInstall(bundleId, jobId, installLockFd);
    return;
  }
  const scriptPath = getInstallScriptPath();
  const manifestPath = getManifestPath();
  const modelsDir = getModelsDir();
  const installStartTime = Date.now();

  void (async () => {
    // Mark the install as started right away: a zero-percent frame claims the
    // progress slot and clears any stale error left by a previous failed
    // attempt of this bundle, so a retry never shows the old failure.
    setInstallProgress(bundleId, { percent: 0, stage: "" }, null);

    // The installer asks for the venv writer lock on stderr when it reaches
    // its first venv write and waits for "granted" on stdin. Taking it then,
    // not before spawning, lets AI jobs keep running through the download and
    // extract, which can take minutes; only the phase that rewrites the native
    // libs they load has to exclude them (that overlap segfaults the sidecar).
    // Once granted, the lock is held until the installer sends "release" or
    // exits (#4201).
    let releaseVenv: (() => void) | null = null;
    // Aborted on teardown so a dead installer's queued request leaves the
    // lock queue instead of holding new AI jobs off (#4608).
    const venvLockRequest = new AbortController();
    let venvLockRequested = false;
    let waitingForVenvLock = false;
    const releaseVenvOnce = () => {
      const release = releaseVenv;
      releaseVenv = null;
      release?.();
    };

    // A failed spawn fires BOTH "error" and "close", so both handlers funnel
    // their teardown through this once-guard. Without it the second event
    // would release the file lock and active slot that pump() just handed to
    // the next queued bundle, letting two installers run into the same venv
    // at once (the corruption the lock exists to prevent).
    // Install watchdog: a wedged installer (dead download socket, hung pip)
    // otherwise holds the venv writer lock forever and blocks every other
    // install with no way out but a server restart. Track the last progress
    // frame; if the child goes silent past the stall budget, or blows the
    // absolute ceiling, kill it so its close handler frees the locks and the
    // user sees a retryable failure.
    let lastProgressAt = Date.now();
    let watchdog: ReturnType<typeof setInterval> | null = null;
    let killGrace: ReturnType<typeof setTimeout> | null = null;
    let watchdogError: string | null = null;
    const clearWatchdog = () => {
      if (watchdog) {
        clearInterval(watchdog);
        watchdog = null;
      }
      if (killGrace) {
        clearTimeout(killGrace);
        killGrace = null;
      }
    };

    let canceled = false;
    let finalized = false;
    const finalizeOnce = (): boolean => {
      if (finalized) return false;
      finalized = true;
      activeInstallCancels.delete(jobId);
      clearWatchdog();
      venvLockRequest.abort();
      releaseVenvOnce();
      releaseInstallLock();
      clearActive();
      return true;
    };

    const child = spawn(pythonPath, [scriptPath, bundleId, manifestPath, modelsDir], {
      stdio: ["pipe", "pipe", "pipe", installLockFd],
      env: buildInstallerEnv({
        BUNDLE_ID: bundleId,
        PIP_CACHE_DIR: join(getAiDir(), "pip-cache"),
        SNAPOTTER_VENV_LOCK_HANDSHAKE: "1",
      }),
    });
    // A write to an installer that already exited fails with EPIPE; its close
    // handler does the teardown, so the stream error has nothing left to do.
    child.stdin?.on("error", () => {});

    // The signal tells the installer why it is being stopped: SIGINT is a
    // user cancel, which deletes the partial download, while the watchdog's
    // SIGTERM keeps it so the retry resumes instead of starting over.
    const terminateChild = (signal: "SIGINT" | "SIGTERM") => {
      if (watchdog) {
        clearInterval(watchdog);
        watchdog = null;
      }
      try {
        child.kill(signal);
      } catch {
        // child already gone
      }
      // Escalate to SIGKILL if the signal does not land (e.g. a C extension
      // ignoring the signal); the close handler clears this grace timer.
      killGrace ??= setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // already gone
        }
      }, 10_000);
    };

    activeInstallCancels.set(jobId, {
      cancel: () => {
        // Once granted, the installer may be mid-write into the shared venv.
        if (releaseVenv) return { canceled: false, reason: "venv-write" };
        // A second signal could land inside the installer's cleanup and cut it short.
        if (canceled) return { canceled: true };
        canceled = true;
        terminateChild("SIGINT");
        return { canceled: true };
      },
    });

    const grantVenvLock = () => {
      if (venvLockRequested) return;
      venvLockRequested = true;
      waitingForVenvLock = true;
      acquireVenvLock(venvLockRequest.signal).then(
        (release) => {
          waitingForVenvLock = false;
          lastProgressAt = Date.now();
          // The installer died or is being canceled while it waited; nothing
          // will write the venv.
          if (finalized || canceled) {
            release();
            return;
          }
          releaseVenv = release;
          child.stdin?.write("granted\n");
        },
        () => {
          // Only finalizeOnce aborts the request, so the installer is gone.
          waitingForVenvLock = false;
        },
      );
    };

    const stallMs = env.INSTALL_STALL_MS;
    const maxMs = env.INSTALL_MAX_MS;
    if (stallMs > 0 || maxMs > 0) {
      watchdog = setInterval(() => {
        // Waiting on running AI jobs is not a stall: the installer is idle by design.
        if (waitingForVenvLock) lastProgressAt = Date.now();
        const verdict = evaluateInstallWatchdog(
          Date.now(),
          lastProgressAt,
          installStartTime,
          stallMs,
          maxMs,
        );
        if (!verdict.kill) return;
        watchdogError = verdict.reason;
        setInstallProgress(bundleId, null, watchdogError);
        terminateChild("SIGTERM");
      }, 30_000);
      watchdog.unref?.();
    }

    let stderrBuffer = "";
    let stdoutBuffer = "";
    const lastStderrLines: string[] = [];

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString();
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString();

      const lines = stderrBuffer.split("\n");
      stderrBuffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        lastStderrLines.push(trimmed);
        if (lastStderrLines.length > 20) lastStderrLines.shift();

        try {
          const parsed = JSON.parse(trimmed) as {
            progress?: number;
            stage?: string;
            bytes?: number;
            total?: number;
            venvLock?: string;
          };
          if (parsed.venvLock === "acquire") {
            grantVenvLock();
            continue;
          }
          if (parsed.venvLock === "release") {
            // The installer blocks until granted, so a release mid-wait is not
            // a real one; honouring it would let a second acquire leak the lock.
            if (!waitingForVenvLock) {
              releaseVenvOnce();
              venvLockRequested = false;
            }
            continue;
          }
          if (typeof parsed.progress === "number") {
            // Byte counts ride only on download frames; dropping them on the
            // verify/extract/install frames is what lets the client stop
            // extrapolating time from a parked stage percent (#1050).
            const hasBytes =
              typeof parsed.bytes === "number" &&
              typeof parsed.total === "number" &&
              parsed.total > 0;
            const frame = {
              percent: parsed.progress,
              stage: parsed.stage ?? "",
              ...(hasBytes ? { bytes: parsed.bytes, total: parsed.total } : {}),
            };
            lastProgressAt = Date.now();
            setInstallProgress(bundleId, frame, null);
            void updateSingleFileProgress({
              jobId,
              phase: "processing",
              ...frame,
            });
          }
        } catch {
          // Not JSON progress - rembg/pip output noise, keep in lastStderrLines for error reporting
        }
      }
    });

    child.on("close", (code, signal) => {
      if (!finalizeOnce()) return;

      // An installer that finished before the signal landed did install the
      // bundle, so only a non-zero exit counts as canceled.
      if (canceled && code !== 0) {
        setInstallProgress(bundleId, null, null);
        void cancelSingleJobGuarded({ jobId });
        pump();
        return;
      }

      if (code === 0) {
        invalidateCache();
        shutdownDispatcher();
        setInstallProgress(bundleId, null, null);
        void updateSingleFileProgress({
          jobId,
          phase: "complete",
          percent: 100,
          stage: "Complete",
          result: { bundleId },
        });
        trackBundleAction({
          bundle_id: bundleId,
          action: "installed",
          duration_ms: Date.now() - installStartTime,
        });
      } else {
        // A watchdog kill wins: the child's exit code/stderr would otherwise
        // read as a generic signal death and bury why it was stopped.
        let errorMsg: string | undefined = watchdogError ?? undefined;
        // Extract the structured error from Python's fail() function first.
        // fail() writes {"error": "..."} to stderr - prefer this over raw lines.
        for (let i = lastStderrLines.length - 1; !errorMsg && i >= 0; i--) {
          const line = lastStderrLines[i];
          if (line.startsWith("{")) {
            try {
              const parsed = JSON.parse(line) as Record<string, unknown>;
              if (typeof parsed.error === "string") {
                errorMsg = parsed.error;
                break;
              }
            } catch {
              // Not valid JSON
            }
          }
        }
        if (!errorMsg) {
          // Node spawns the installer directly, so an OOM kill arrives as
          // signal SIGKILL with a null code; 137 is the shell-wrapped form.
          // The watchdog's own SIGKILL already set errorMsg above.
          if (code === 137 || signal === "SIGKILL") {
            errorMsg =
              "Installation was killed due to insufficient memory. " +
              "Try increasing the container's memory limit (e.g. mem_limit: 6g in docker-compose.yml) and retry.";
          } else {
            const meaningful = lastStderrLines.filter(
              (l) =>
                !l.startsWith("{") &&
                !l.includes("pthread_setaffinity_np") &&
                !l.includes("\x1b[") &&
                !l.includes("━") &&
                !/^\s*\d+%\|/.test(l),
            );
            errorMsg =
              meaningful.join("\n") ||
              stdoutBuffer.trim() ||
              (signal
                ? `Install was stopped by signal ${signal}`
                : `Install failed with exit code ${code}`);
          }
        }
        logErrorWithCauses(
          logger,
          { err: new Error(errorMsg), bundleId, jobId },
          "[feature-install] Bundle installation failed",
        );
        reportInstallFailure(
          bundleId,
          installStartTime,
          classifyAiInstallFailure({
            exitCode: code,
            signal,
            watchdogKilled: watchdogError !== null,
            message: errorMsg,
          }),
        );
        setInstallProgress(bundleId, null, errorMsg);
        void updateSingleFileProgress({ jobId, phase: "failed", percent: 0, error: errorMsg });
      }

      // Record the outcome BEFORE starting the next install, so the next
      // bundle's first progress frame cannot race with (or be wiped by) this
      // install's completion/failure bookkeeping.
      pump();
    });

    child.on("error", (err) => {
      if (!finalizeOnce()) return;
      const errorMsg = `Failed to spawn install process: ${err.message}`;
      reportInstallFailure(
        bundleId,
        installStartTime,
        classifyAiInstallFailure({ message: errorMsg, error: err }),
      );
      setInstallProgress(bundleId, null, errorMsg);
      void updateSingleFileProgress({ jobId, phase: "failed", percent: 0, error: errorMsg });
      pump();
    });
  })();
}

/**
 * Start the next queued install if nothing is running and the file lock is
 * free. If the lock is held (an offline import is in progress) the head stays
 * queued and gets pumped again when the import releases the lock.
 */
const INSTALL_QUEUE_RETRY_MS = 1_000;
const OCR_RUNTIME_GC_DELAY_MS = 6 * 60_000;
let pumpRetryTimer: NodeJS.Timeout | undefined;
let ocrRuntimeGcTimer: NodeJS.Timeout | undefined;

function schedulePumpRetry(): void {
  if (pumpRetryTimer) return;
  pumpRetryTimer = setTimeout(() => {
    pumpRetryTimer = undefined;
    pump();
  }, INSTALL_QUEUE_RETRY_MS);
  pumpRetryTimer.unref();
}

function clearPumpRetry(): void {
  if (pumpRetryTimer) clearTimeout(pumpRetryTimer);
  pumpRetryTimer = undefined;
}

export function scheduleOcrRuntimeGc(delayMs = OCR_RUNTIME_GC_DELAY_MS): void {
  if (ocrRuntimeGcTimer) return;
  ocrRuntimeGcTimer = setTimeout(() => {
    ocrRuntimeGcTimer = undefined;
    let acquired: boolean;
    try {
      acquired = acquireInstallLock("__ocr_gc__");
    } catch (error) {
      logger.warn(
        { err: error },
        "[ocr-runtime] Deferred generation cleanup could not acquire its lease",
      );
      scheduleOcrRuntimeGc(OCR_RUNTIME_GC_DELAY_MS);
      return;
    }
    if (!acquired) {
      scheduleOcrRuntimeGc(INSTALL_QUEUE_RETRY_MS);
      return;
    }
    const installLockFd = getInstallLockFdForChild();
    void runOcrRuntimeMaintenance("gc", { aiDataDir: getAiDir(), installLockFd })
      .catch((error) => {
        logger.warn({ err: error }, "[ocr-runtime] Deferred generation cleanup failed");
        scheduleOcrRuntimeGc(OCR_RUNTIME_GC_DELAY_MS);
      })
      .finally(() => {
        releaseInstallLock();
        pump();
      });
  }, delayMs);
  ocrRuntimeGcTimer.unref();
}

function failQueuedInstall(head: NonNullable<ReturnType<typeof peekQueue>>, error: unknown): Error {
  const failure = error instanceof Error ? error : new Error(String(error));
  dequeue();
  logErrorWithCauses(
    logger,
    { err: failure, bundleId: head.bundleId, jobId: head.jobId },
    "[feature-install-queue] Install lease acquisition failed",
  );
  setInstallProgress(head.bundleId, null, failure.message);
  void updateSingleFileProgress({
    jobId: head.jobId,
    phase: "failed",
    percent: 0,
    error: failure.message,
  });
  queueMicrotask(() => {
    pump();
  });
  return failure;
}

export function pump(): Error | null {
  if (getActiveBundleId()) return null;
  const head = peekQueue();
  if (!head) {
    clearPumpRetry();
    return null;
  }
  let acquired: boolean;
  try {
    acquired = acquireInstallLock(head.bundleId);
  } catch (error) {
    clearPumpRetry();
    return failQueuedInstall(head, error);
  }
  if (!acquired) {
    schedulePumpRetry();
    return null;
  }
  clearPumpRetry();
  let currentMutationEpoch: string;
  try {
    currentMutationEpoch = getAiMutationEpoch();
  } catch (error) {
    releaseInstallLock();
    return failQueuedInstall(head, error);
  }
  if (head.mutationEpoch !== currentMutationEpoch) {
    dequeue();
    releaseInstallLock();
    const message = "Install cancelled because the AI environment was reset or uninstalled";
    setInstallProgress(head.bundleId, null, message);
    void updateSingleFileProgress({
      jobId: head.jobId,
      phase: "failed",
      percent: 0,
      error: message,
    });
    queueMicrotask(pump);
    return null;
  }
  invalidateCache();
  if (isFeatureInstalled(head.bundleId, { includeRemote: false })) {
    dequeue();
    releaseInstallLock();
    setInstallProgress(head.bundleId, null, null);
    void updateSingleFileProgress({
      jobId: head.jobId,
      phase: "complete",
      percent: 100,
      stage: "Already installed by another server",
      result: { bundleId: head.bundleId },
    });
    queueMicrotask(pump);
    return null;
  }
  dequeue();
  setActive(head);
  startInstall(head.bundleId, head.jobId, getInstallLockFdForChild());
  return null;
}

const INSTALL_QUEUE_IDLE_POLL_MS = 500;

/**
 * Resolve once nothing is installing and nothing is waiting. Used by the
 * `features:preload` CLI, which has to stay alive while the installer children
 * it started finish. The timer is not unref'd: waiting is the CLI's only work,
 * and an unref'd poll would let the process exit between queueing and the
 * first child's spawn.
 */
export function waitForInstallQueueIdle(pollMs = INSTALL_QUEUE_IDLE_POLL_MS): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!getActiveBundleId() && !peekQueue()) {
        resolve();
        return;
      }
      setTimeout(check, pollMs);
    };
    check();
  });
}

export interface EnqueuedBundleInstall {
  bundleId: string;
  jobId: string;
  queued: boolean;
}

export type SupportedOcrRuntimeTarget = Exclude<ReturnType<typeof selectOcrRuntimeTarget>, null>;

export function resolveOcrInstallTarget(): SupportedOcrRuntimeTarget {
  const target = selectOcrRuntimeTarget();
  if (!target) throw new Error("Accurate OCR is not supported on this host");
  const minimumMemoryBytes = readManifest()?.bundles.ocr?.targets?.[target]?.minimumMemoryBytes;
  if (minimumMemoryBytes && minimumMemoryBytes > 0) {
    const effectiveMemoryBytes = getOcrRuntimeEffectiveMemoryBytes();
    if (effectiveMemoryBytes < minimumMemoryBytes) {
      throw new Error(
        `Accurate OCR requires ${minimumMemoryBytes / 1024 ** 3} GiB configured memory, but this container has ${effectiveMemoryBytes / 1024 ** 3} GiB; Fast OCR remains available`,
      );
    }
  }
  return target;
}

export function getOcrInstallPreflightError(): { statusCode: 409 | 503; error: string } | null {
  try {
    resolveOcrInstallTarget();
  } catch (error) {
    return {
      statusCode: 409,
      error: error instanceof Error ? error.message : "Accurate OCR is not supported",
    };
  }
  try {
    loadOcrRuntimeTrustKeys(process.env.SNAPOTTER_OCR_RUNTIME_TRUST_STORE || undefined);
  } catch (error) {
    return {
      statusCode: 503,
      error: error instanceof Error ? error.message : "OCR runtime trust is not configured",
    };
  }
  return null;
}

/**
 * Drop an install reservation nothing will use. A failure here leaves a stray
 * queued row until the startup sweep, which is no reason to fail the request.
 */
async function releaseReservedInstall(jobId: string): Promise<void> {
  try {
    await releaseFeatureInstallStream(jobId);
  } catch (err) {
    logger.warn({ err, jobId }, "could not release an unused feature install reservation");
  }
}

/**
 * Reset `created_at` on the reserved install row when a queued install begins
 * executing (#2819). Best-effort so a transient DB error never aborts spawning
 * the installer child, while still logging the failure.
 */
async function refreshReservedInstall(jobId: string): Promise<void> {
  try {
    await refreshFeatureInstallStream(jobId);
  } catch (err) {
    logger.warn({ err, jobId }, "could not refresh feature install reservation timestamp");
  }
}

export async function queueBundleInstallIfNeeded(
  bundleId: string,
  userId: string | null,
): Promise<EnqueuedBundleInstall | null> {
  if (isFeatureInstalled(bundleId, { includeRemote: false })) {
    if (bundleId === "ocr") return null;
    const modelError = verifyBundleModels(bundleId);
    if (!modelError) return null;
    markUninstalled(bundleId);
  }

  // Queue the install on the server so the POST is durable: enqueue()
  // dedups an already-active/queued bundle and returns the effective jobId,
  // then pump() starts it immediately if nothing else is installing. A bundle
  // that lands behind another install stays queued server-side and starts
  // automatically when the running install finishes.
  const jobId = crypto.randomUUID();
  const mutationEpoch = getAiMutationEpoch();
  // The progress stream decides who may watch by this row, so it has to exist
  // before pump() can publish the first frame.
  await reserveFeatureInstallStream({ jobId, bundleId, userId });
  let effectiveJobId: string;
  try {
    effectiveJobId = enqueue({ bundleId, jobId, mutationEpoch });
  } catch (err) {
    await releaseReservedInstall(jobId);
    throw err;
  }
  if (effectiveJobId !== jobId) {
    // Joined an install that was already queued or running; its own row stands.
    await releaseReservedInstall(jobId);
  }
  const pumpError = pump();
  if (pumpError) throw pumpError;

  // queued === true means it did NOT start right now (another install is
  // active, or an offline import holds the lock). The client polls queued
  // bundles and opens SSE only for the active install.
  return {
    bundleId,
    jobId: effectiveJobId,
    queued: getActiveBundleId() !== bundleId,
  };
}
