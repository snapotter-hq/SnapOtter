/**
 * Feature bundle management routes.
 *
 * GET  /api/v1/features                           - List feature bundles and their statuses
 * POST /api/v1/admin/features/:bundleId/install       - Install a feature bundle (async)
 * POST /api/v1/admin/tools/:toolId/features/install   - Install every bundle a tool requires
 * POST /api/v1/admin/features/:bundleId/install/cancel - Cancel a queued or running install
 * POST /api/v1/admin/features/:bundleId/uninstall     - Uninstall a feature bundle
 * POST /api/v1/admin/features/reset                   - Wipe the AI venv/models, reset all bundles
 * GET  /api/v1/admin/features/disk-usage              - Get AI model disk usage
 * POST /api/v1/admin/features/import                  - Import an offline bundle archive
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  createReadStream,
  type Dirent,
  existsSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { chmod, mkdir, mkdtemp, open, rm as rmAsync } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import {
  acquireVenvLock,
  buildInstallerEnv,
  drainOcrDispatcher,
  getOcrRuntimeEffectiveMemoryBytes,
  gpuMayBeAvailable,
  handoffOcrDispatcher,
  probeOcrDispatcher,
  resolveAiVenvPath,
  resolveMaxCpuUpscaleMp,
  rotateOcrDispatcher,
  selectOcrRuntimeTarget,
  shutdownDispatcher,
} from "@snapotter/ai";
import {
  type AiBundleActionProperties,
  type AiInstallErrorKind,
  ANALYTICS_EVENTS,
  APP_VERSION,
  FEATURE_BUNDLES,
  getOptionalBundleForTool,
  getRequiredBundlesForTool,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config.js";
import { aiInstallFailureError, classifyAiInstallFailure } from "../lib/ai-install-failure.js";
import { trackEvent } from "../lib/analytics.js";
import { reportError } from "../lib/error-report.js";
import {
  clearActive,
  dequeue,
  enqueue,
  getActiveAndQueuedInstalls,
  getActiveBundleId,
  peekQueue,
  removeQueued,
  setActive,
} from "../lib/feature-install-queue.js";
import {
  acquireInstallLock,
  advanceAiMutationEpoch,
  CPU_NO_AVX_INSTALL_MESSAGE,
  canReseedFromBakedBase,
  cleanupInterruptedFeatureImports,
  getAiDir,
  getAiMutationEpoch,
  getBundleHostUnsupportedReason,
  getFeatureStates,
  getInstallingBundle,
  getInstallLockFdForChild,
  getInstallScriptPath,
  getManifestPath,
  getModelsDir,
  ImportHostUnsupportedError,
  ImportLockError,
  ImportValidationError,
  importBundleArchive,
  invalidateCache,
  isFeatureInstalled,
  markUninstalled,
  readManifest,
  releaseInstallLock,
  resetAiEnvironment,
  setInstallProgress,
  verifyBundleModels,
} from "../lib/feature-status.js";
import { evaluateInstallWatchdog } from "../lib/install-watchdog.js";
import { logErrorWithCauses } from "../lib/log-error-with-causes.js";
import { logger } from "../lib/logger.js";
import { multipartFailure, multipartParts } from "../lib/multipart-parts.js";
import {
  assertOcrRuntimeInstallDiskSpace,
  downloadVerifiedRuntimeRelease,
  loadOcrRuntimeTrustKeys,
  OcrRuntimeDiskSpaceError,
  OcrRuntimeImportValidationError,
  prepareOfflineRuntimeIndex,
  prepareOfflineRuntimeRelease,
  purgeOcrRuntimeDownloads,
  remainingInstallerTimeoutMs,
  runOcrRuntimeInstaller,
  runOcrRuntimeMaintenance,
  waitWithOcrRuntimeHeartbeat,
  writeBufferFully,
} from "../lib/ocr-runtime-install.js";
import { requirePermission } from "../permissions.js";
import { requireAuth } from "../plugins/auth.js";
import {
  cancelSingleJobGuarded,
  refreshFeatureInstallStream,
  releaseFeatureInstallStream,
  reserveFeatureInstallStream,
  updateSingleFileProgress,
} from "./progress.js";

const pythonPath = `${resolveAiVenvPath()}/bin/python3`;

async function handoffInstalledOcrRuntime(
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
function trackBundleAction(properties: AiBundleActionProperties): void {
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

function scheduleOcrRuntimeGc(delayMs = OCR_RUNTIME_GC_DELAY_MS): void {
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

function pump(): Error | null {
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
  if (isFeatureInstalled(head.bundleId)) {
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

interface BundleIdParams {
  bundleId: string;
}

interface ToolIdParams {
  toolId: string;
}

interface EnqueuedBundleInstall {
  bundleId: string;
  jobId: string;
  queued: boolean;
}

interface ToolBundleInstallResult {
  bundleId: string;
  jobId?: string;
  queued: boolean;
  skipped?: boolean;
}

function withJobUrls(bundle: ToolBundleInstallResult): ToolBundleInstallResult & {
  statusUrl?: string;
  progressUrl?: string;
} {
  if (!bundle.jobId) return bundle;
  return {
    ...bundle,
    statusUrl: `/api/v1/jobs/${bundle.jobId}`,
    progressUrl: `/api/v1/jobs/${bundle.jobId}/progress`,
  };
}

export interface ManifestModel {
  id: string;
  path?: string;
  downloadFn?: string;
  args?: string[];
}

export interface ManifestBundle {
  models: ManifestModel[];
  targets?: Record<string, { minimumMemoryBytes?: number }>;
}

export interface Manifest {
  bundleRepo?: string;
  bundles: Record<string, ManifestBundle>;
}

export { readManifest };

export function collectProtectedBundleTargets(
  manifest: Manifest,
  bundleIdToUninstall: string,
  isInstalled: (bundleId: string) => boolean = isFeatureInstalled,
): { protectedFiles: Set<string>; protectedDirs: Set<string> } {
  const protectedFiles = new Set<string>();
  const protectedDirs = new Set<string>();
  for (const [otherId, otherBundle] of Object.entries(manifest.bundles)) {
    if (otherId === bundleIdToUninstall || !isInstalled(otherId)) continue;
    for (const m of otherBundle.models ?? []) {
      if (m.path) protectedFiles.add(m.path);
      if (m.downloadFn === "rembg_session" && m.args?.[0]) {
        protectedFiles.add(`rembg/${m.args[0]}.onnx`);
      }
      if (m.downloadFn === "hf_snapshot" && m.args?.[1]) {
        protectedDirs.add(m.args[1]);
      }
    }
  }
  return { protectedFiles, protectedDirs };
}

type SupportedOcrRuntimeTarget = Exclude<ReturnType<typeof selectOcrRuntimeTarget>, null>;

function resolveOcrInstallTarget(): SupportedOcrRuntimeTarget {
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

function getOcrInstallPreflightError(): { statusCode: 409 | 503; error: string } | null {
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
 * Refuse to install a bundle this host can't run, before anything is
 * downloaded (#4680).
 * Returns true when it sent the refusal.
 */
function refuseHostUnsupportedBundle(bundleId: string, reply: FastifyReply): boolean {
  // A healthy install from before the gate keeps its usual answer (already
  // installed, or skipped by a tool install): that request downloads nothing.
  // A broken one would be downloaded again, so it is refused like a new one.
  if (isFeatureInstalled(bundleId) && (bundleId === "ocr" || !verifyBundleModels(bundleId))) {
    return false;
  }
  const reason = getBundleHostUnsupportedReason(bundleId);
  if (!reason) return false;
  reply.status(409).send({
    error: CPU_NO_AVX_INSTALL_MESSAGE,
    code: "FEATURE_CPU_UNSUPPORTED",
    feature: bundleId,
    reason,
  });
  return true;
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

async function queueBundleInstallIfNeeded(
  bundleId: string,
  userId: string,
): Promise<EnqueuedBundleInstall | null> {
  if (isFeatureInstalled(bundleId)) {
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

/** Recursively calculate total size of a directory in bytes. */
export function getDirSize(dirPath: string): number {
  if (!existsSync(dirPath)) return 0;

  let total = 0;
  let entries: Dirent[];
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSize(fullPath);
    } else if (entry.isFile()) {
      try {
        total += statSync(fullPath).size;
      } catch {
        // File may have been deleted between readdir and stat
      }
    }
  }
  return total;
}

const OFFLINE_INDEX_MAX_BYTES = 16 * 1024 * 1024;
const OFFLINE_OCR_ARCHIVE_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const OFFLINE_LEGACY_ARCHIVE_MAX_BYTES = 20 * 1024 * 1024 * 1024;

class OfflineImportRecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineImportRecoveryError";
  }
}

function isOfflineImportStorageError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; current instanceof Error && depth < 4; depth++) {
    const code = (current as NodeJS.ErrnoException).code;
    if (code === "ENOSPC" || code === "EDQUOT") return true;
    if (
      /insufficient (disk|storage) space|no space left on device|disk quota/i.test(current.message)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

async function writeBoundedUpload(
  stream: NodeJS.ReadableStream & AsyncIterable<Buffer | Uint8Array | string>,
  path: string,
  maximumBytes: number,
  label: string,
  options: {
    expectedBytes?: number;
    beforeWrite?: (persistedBytes: number) => Promise<void>;
  } = {},
): Promise<void> {
  const file = await open(path, "wx", 0o600);
  let total = 0;
  let writeFailed = false;
  try {
    await options.beforeWrite?.(0);
    for await (const rawChunk of stream) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      const nextTotal = total + chunk.byteLength;
      if (nextTotal > maximumBytes) throw new ImportValidationError(`${label} is too large`);
      await options.beforeWrite?.(total);
      await writeBufferFully(file, chunk);
      total = nextTotal;
    }
    if (options.expectedBytes !== undefined && total !== options.expectedBytes) {
      throw new ImportValidationError(
        `${label} size does not match the signed index: expected ${options.expectedBytes} bytes, received ${total}`,
      );
    }
    await file.sync();
  } catch (error) {
    writeFailed = true;
    throw error;
  } finally {
    await file.close().catch(async (closeErr: unknown) => {
      if (!writeFailed) {
        await rmAsync(path, { force: true }).catch(() => {});
        throw closeErr;
      }
    });
    if (writeFailed) {
      await rmAsync(path, { force: true }).catch(() => {});
    }
  }
}

export async function registerFeatureRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/v1/features - List feature bundles and their statuses
  //
  // No route-level limit: it would replace the global RATE_LIMIT_PER_MIN
  // limiter and pin 300/min regardless of the operator setting (#5630). The
  // web app reads this on load, so the global limiter is the only ceiling.
  // The admin installs below are writes and keep their limits.
  app.get("/api/v1/features", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = requireAuth(request, reply);
    if (!user) return reply;

    // The upscale panel warns before the run that a large photo will be
    // reduced on a CPU host (#5036). Null means a GPU may run it uncapped;
    // the server stays the source of truth at run time.
    const upscaleCpuMaxMp = gpuMayBeAvailable("torch") ? null : resolveMaxCpuUpscaleMp();
    // Lets Settings pick reset copy that matches what this install can do: a
    // native install keeps the shared venv, so it must not promise a full wipe.
    return reply.send({
      bundles: getFeatureStates(),
      upscaleCpuMaxMp,
      canReseedVenv: canReseedFromBakedBase(),
    });
  });

  // POST /api/v1/admin/features/:bundleId/install - Install a feature bundle
  app.post(
    "/api/v1/admin/features/:bundleId/install",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: BundleIdParams }>, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      const { bundleId } = request.params;

      if (!FEATURE_BUNDLES[bundleId]) {
        return reply.status(404).send({ error: `Unknown bundle: ${bundleId}` });
      }

      if (refuseHostUnsupportedBundle(bundleId, reply)) return reply;

      if (bundleId === "ocr") {
        const preflightError = getOcrInstallPreflightError();
        if (preflightError) {
          return reply.status(preflightError.statusCode).send({ error: preflightError.error });
        }
      }

      const result = await queueBundleInstallIfNeeded(bundleId, admin.id);
      if (!result) {
        return reply.status(409).send({ error: `Bundle "${bundleId}" is already installed` });
      }

      return reply.status(202).send({
        jobId: result.jobId,
        queued: result.queued,
        statusUrl: `/api/v1/jobs/${result.jobId}`,
        progressUrl: `/api/v1/jobs/${result.jobId}/progress`,
      });
    },
  );

  // POST /api/v1/admin/tools/:toolId/features/install - Install all bundles a tool needs
  app.post(
    "/api/v1/admin/tools/:toolId/features/install",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: ToolIdParams }>, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      const { toolId } = request.params;
      const requiredBundles = getRequiredBundlesForTool(toolId);
      const optionalBundle = requiredBundles.length === 0 ? getOptionalBundleForTool(toolId) : null;
      const installBundles =
        requiredBundles.length > 0 ? requiredBundles : optionalBundle ? [optionalBundle.id] : [];
      if (installBundles.length === 0) {
        return reply.status(404).send({ error: `No feature bundles required for tool: ${toolId}` });
      }

      // Check every bundle first so a refusal never leaves the others queued.
      for (const bundleId of installBundles) {
        if (refuseHostUnsupportedBundle(bundleId, reply)) return reply;
      }

      const bundles: ToolBundleInstallResult[] = [];
      for (const bundleId of installBundles) {
        if (!FEATURE_BUNDLES[bundleId]) {
          return reply.status(404).send({ error: `Unknown bundle: ${bundleId}` });
        }
        if (bundleId === "ocr") {
          const preflightError = getOcrInstallPreflightError();
          if (preflightError) {
            return reply.status(preflightError.statusCode).send({ error: preflightError.error });
          }
        }

        const result = await queueBundleInstallIfNeeded(bundleId, admin.id);
        bundles.push(result ?? { bundleId, queued: false, skipped: true });
      }

      return reply.status(202).send({ bundles: bundles.map(withJobUrls) });
    },
  );

  // POST /api/v1/admin/features/:bundleId/install/cancel - Cancel a queued or running install
  app.post(
    "/api/v1/admin/features/:bundleId/install/cancel",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: BundleIdParams }>, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      const { bundleId } = request.params;

      if (!FEATURE_BUNDLES[bundleId]) {
        return reply.status(404).send({ error: `Unknown bundle: ${bundleId}` });
      }

      const install = getActiveAndQueuedInstalls().find((entry) => entry.bundleId === bundleId);
      const result = install
        ? await cancelFeatureInstall(install.jobId)
        : ({ canceled: false, reason: "not-found" } as const);
      if (result.canceled) return reply.send({ canceled: true, jobId: install?.jobId });

      if (result.reason === "venv-write" || result.reason === "ocr-activating") {
        return reply.status(409).send({
          error:
            "The install is updating the AI environment and can't be stopped right now. It will finish shortly.",
          code: "FEATURE_INSTALL_BUSY",
        });
      }
      return reply.status(409).send({ error: `Bundle "${bundleId}" is not installing` });
    },
  );

  // POST /api/v1/admin/features/:bundleId/uninstall - Uninstall a feature bundle
  app.post(
    "/api/v1/admin/features/:bundleId/uninstall",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: BundleIdParams }>, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      const { bundleId } = request.params;

      if (!FEATURE_BUNDLES[bundleId]) {
        return reply.status(404).send({ error: `Unknown bundle: ${bundleId}` });
      }

      if (bundleId !== "ocr" && !isFeatureInstalled(bundleId)) {
        return reply.status(409).send({ error: `Bundle "${bundleId}" is not installed` });
      }

      if (bundleId === "ocr") {
        if (!acquireInstallLock("__ocr_uninstall__")) {
          return reply.status(409).send({ error: "Another AI install or import is in progress" });
        }
        const installLockFd = getInstallLockFdForChild();
        try {
          advanceAiMutationEpoch();
          // Remove the shared descriptor first so no replica can acquire a new
          // generation lease while local executions are being drained.
          await runOcrRuntimeMaintenance("deactivate", { aiDataDir: getAiDir(), installLockFd });
          await drainOcrDispatcher();
          await runOcrRuntimeMaintenance("gc", { aiDataDir: getAiDir(), installLockFd });
          await purgeOcrRuntimeDownloads(getAiDir(), installLockFd);
          markUninstalled(bundleId);
          setInstallProgress(bundleId, null, null);
          trackBundleAction({
            bundle_id: bundleId,
            action: "uninstalled",
            duration_ms: 0,
          });
          return reply.send({ ok: true });
        } catch (error) {
          return reply.status(409).send({
            error: error instanceof Error ? error.message : "OCR runtime uninstall failed",
          });
        } finally {
          releaseInstallLock();
          scheduleOcrRuntimeGc();
          pump();
        }
      }

      if (!acquireInstallLock("__uninstall__")) {
        return reply.status(409).send({ error: "Another AI install or import is in progress" });
      }
      try {
        advanceAiMutationEpoch();
        const manifest = readManifest();
        if (manifest) {
          const manifestBundle = manifest.bundles[bundleId];
          if (manifestBundle) {
            const { protectedFiles, protectedDirs } = collectProtectedBundleTargets(
              manifest,
              bundleId,
            );

            const modelsDir = getModelsDir();
            for (const model of manifestBundle.models) {
              try {
                if (model.path && !protectedFiles.has(model.path)) {
                  const modelPath = join(modelsDir, model.path);
                  if (existsSync(modelPath)) unlinkSync(modelPath);
                } else if (model.downloadFn === "rembg_session" && model.args?.[0]) {
                  const relPath = `rembg/${model.args[0]}.onnx`;
                  if (!protectedFiles.has(relPath)) {
                    const filePath = join(modelsDir, relPath);
                    if (existsSync(filePath)) unlinkSync(filePath);
                  }
                } else if (!model.path && model.downloadFn === "hf_snapshot" && model.args?.[1]) {
                  const subdir = model.args[1];
                  if (!protectedDirs.has(subdir)) {
                    const dirPath = join(modelsDir, subdir);
                    if (existsSync(dirPath)) rmSync(dirPath, { recursive: true, force: true });
                  }
                }
              } catch {
                // Best-effort deletion
              }
            }
          }
        }

        markUninstalled(bundleId);
        shutdownDispatcher();

        trackBundleAction({
          bundle_id: bundleId,
          action: "uninstalled",
          duration_ms: 0,
        });

        return reply.send({ ok: true });
      } finally {
        releaseInstallLock();
        pump();
      }
    },
  );

  // POST /api/v1/admin/features/reset - Wipe the AI venv/models/pip-cache and
  // reset every bundle to not-installed. Existing installs can't self-heal a
  // stale/conflicting venv via uninstall+reinstall alone (uninstall only
  // removes model weights), so this is the reliable full reset. Where there is
  // no baked base to rebuild the venv from the venv survives, and the response
  // says so via venvReseeded.
  app.post(
    "/api/v1/admin/features/reset",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (_request: FastifyRequest, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(_request, reply);
      if (!admin) return reply;

      if (!acquireInstallLock("__reset__")) {
        const installing = getInstallingBundle();
        return reply.status(409).send({
          error: `Cannot reset: a bundle install is already in progress (${installing?.bundleId ?? "unknown"})`,
        });
      }
      const installLockFd = getInstallLockFdForChild();
      let venvReseeded = false;
      try {
        advanceAiMutationEpoch();
        // Reset routing first across every replica, then drain local children
        // and run a second GC after their leases have closed.
        await runOcrRuntimeMaintenance("reset", { aiDataDir: getAiDir(), installLockFd });
        await drainOcrDispatcher();
        await runOcrRuntimeMaintenance("gc", { aiDataDir: getAiDir(), installLockFd });
        await purgeOcrRuntimeDownloads(getAiDir(), installLockFd);
        // Running AI jobs load native libs from the venv and weights from the
        // models dir, so the wipe and reseed wait for them to finish, and new
        // jobs wait for the reset, the same as an install's venv write (#4615).
        const releaseVenv = await acquireVenvLock();
        try {
          ({ venvReseeded } = resetAiEnvironment({
            installLockHeld: true,
            mutationEpochAdvanced: true,
          }));
        } finally {
          releaseVenv();
        }
      } catch (err) {
        return reply.status(409).send({
          error: err instanceof Error ? err.message : "Reset failed",
        });
      } finally {
        releaseInstallLock();
        scheduleOcrRuntimeGc();
        pump();
      }
      shutdownDispatcher();

      trackBundleAction({
        bundle_id: "all",
        action: "reset_environment",
        duration_ms: 0,
      });

      // false means the shared venv survived the reset because there was no
      // base to rebuild it from, so the admin UI can say the reset was partial
      // rather than leave it looking like every other successful one.
      return reply.send({ ok: true, venvReseeded });
    },
  );

  // GET /api/v1/admin/features/disk-usage - Get AI model disk usage
  app.get(
    "/api/v1/admin/features/disk-usage",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      const totalBytes = getDirSize(getAiDir());
      return reply.send({ totalBytes });
    },
  );

  // POST /api/v1/admin/features/import - Import an offline bundle archive
  app.post(
    "/api/v1/admin/features/import",
    {
      bodyLimit: OFFLINE_LEGACY_ARCHIVE_MAX_BYTES + 32 * 1024 * 1024,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const admin = await requirePermission("features:manage")(request, reply);
      if (!admin) return reply;

      let uploadDirectory: string | null = null;
      let legacyResult: Awaited<ReturnType<typeof importBundleArchive>> | null = null;
      let hasLegacy = false;
      let hasIndex = false;
      let hasArchive = false;
      let ownsInstallLock = false;
      let target: SupportedOcrRuntimeTarget | null = null;
      let trustKeys: ReturnType<typeof loadOcrRuntimeTrustKeys> | null = null;
      let verifiedIndex: Awaited<ReturnType<typeof prepareOfflineRuntimeIndex>> | null = null;
      try {
        // Creating the shared root does not stage request data and is required
        // before the permanent install-lock inode can be opened after a fresh
        // or previously-unwritable volume is mounted.
        await mkdir(getAiDir(), { recursive: true, mode: 0o2770 });
        // The lease covers staging as well as installation. Otherwise several
        // replicas can consume the shared volume before any of them reaches
        // the install lock, invalidating every capacity preflight.
        if (!acquireInstallLock("__offline_import__")) {
          throw new ImportLockError("Another install or import is already in progress");
        }
        ownsInstallLock = true;
        const installLockFd = getInstallLockFdForChild();
        if (!cleanupInterruptedFeatureImports()) {
          throw new OfflineImportRecoveryError(
            "Interrupted offline import staging could not be cleaned up safely",
          );
        }

        // Runtime archives can be gigabytes. Stage them on the configured AI
        // data volume instead of the container's usually-small root /tmp.
        uploadDirectory = await mkdtemp(join(getAiDir(), ".offline-import-v2-"));
        await chmod(uploadDirectory, 0o2770);
        const indexPath = join(uploadDirectory, "ocr-index.json");
        const archivePath = join(uploadDirectory, "ocr-runtime.tar.gz");
        const legacyPath = join(uploadDirectory, "legacy-bundle.tar.gz");

        for await (const part of multipartParts(request, {
          fileSize: OFFLINE_LEGACY_ARCHIVE_MAX_BYTES,
          files: 2,
        })) {
          if (part.type !== "file") {
            throw new ImportValidationError(`Unexpected multipart field: ${part.fieldname}`);
          }
          if (part.fieldname === "file") {
            if (hasLegacy || hasIndex || hasArchive) {
              throw new ImportValidationError(
                "Provide either one legacy bundle or OCR index/archive files",
              );
            }
            await writeBoundedUpload(
              part.file,
              legacyPath,
              OFFLINE_LEGACY_ARCHIVE_MAX_BYTES,
              "Legacy bundle archive",
            );
            hasLegacy = true;
          } else if (part.fieldname === "index") {
            if (hasLegacy || hasIndex) {
              throw new ImportValidationError("Duplicate or mixed OCR runtime index upload");
            }
            await writeBoundedUpload(
              part.file,
              indexPath,
              OFFLINE_INDEX_MAX_BYTES,
              "OCR runtime index",
            );
            try {
              target = resolveOcrInstallTarget();
            } catch (error) {
              throw new ImportValidationError(
                error instanceof Error
                  ? error.message
                  : "Accurate OCR is not supported on this host",
              );
            }
            trustKeys = loadOcrRuntimeTrustKeys(
              process.env.SNAPOTTER_OCR_RUNTIME_TRUST_STORE || undefined,
            );
            verifiedIndex = await prepareOfflineRuntimeIndex({
              indexPath,
              target,
              trustKeys,
              version: APP_VERSION,
            });
            if (verifiedIndex.archiveSize > OFFLINE_OCR_ARCHIVE_MAX_BYTES) {
              throw new ImportValidationError(
                `Signed OCR runtime archive exceeds the ${OFFLINE_OCR_ARCHIVE_MAX_BYTES}-byte offline import limit`,
              );
            }
            hasIndex = true;
          } else if (part.fieldname === "archive") {
            if (hasLegacy || hasArchive) {
              throw new ImportValidationError("Duplicate or mixed OCR runtime archive upload");
            }
            if (!verifiedIndex) {
              throw new ImportValidationError(
                "The signed OCR runtime index must be uploaded before the archive",
              );
            }
            const authenticatedIndex = verifiedIndex;
            const stagingDirectory = uploadDirectory;
            await writeBoundedUpload(
              part.file,
              archivePath,
              authenticatedIndex.archiveSize,
              "OCR runtime archive",
              {
                expectedBytes: authenticatedIndex.archiveSize,
                beforeWrite: async (persistedBytes) => {
                  await assertOcrRuntimeInstallDiskSpace({
                    path: stagingDirectory,
                    remainingArchiveBytes: authenticatedIndex.archiveSize - persistedBytes,
                    expandedSize: authenticatedIndex.archiveExpandedSize,
                    authenticatedIndexBytes: authenticatedIndex.canonicalIndexBytes,
                    operation: "import",
                  });
                },
              },
            );
            hasArchive = true;
          } else {
            throw new ImportValidationError(`Unexpected bundle file field: ${part.fieldname}`);
          }
          if (part.file.truncated)
            throw new ImportValidationError("Offline bundle upload was truncated");
        }

        if (hasLegacy) {
          legacyResult = await importBundleArchive(createReadStream(legacyPath), {
            installLockFd,
          });
          invalidateCache();
          shutdownDispatcher();
          trackBundleAction({
            bundle_id: legacyResult.bundleId,
            action: "imported",
            duration_ms: 0,
          });
          return {
            bundleId: legacyResult.bundleId,
            version: legacyResult.version,
          };
        }
        if (!hasIndex || !hasArchive) {
          throw new ImportValidationError(
            "OCR runtime import requires both index and archive file fields",
          );
        }
        if (!target || !trustKeys || !verifiedIndex) {
          throw new ImportValidationError("OCR runtime index was not authenticated");
        }
        const release = await prepareOfflineRuntimeRelease({
          indexPath,
          archivePath,
          target,
          trustKeys,
          version: APP_VERSION,
        });
        const installResult = await runOcrRuntimeInstaller({
          release,
          aiDataDir: getAiDir(),
          installLockFd,
          mode: "import",
          timeoutMs: env.INSTALL_MAX_MS,
        });
        await handoffInstalledOcrRuntime(installResult, installLockFd);
        invalidateCache();
        trackBundleAction({
          bundle_id: "ocr",
          action: "imported",
          duration_ms: 0,
        });
        return {
          bundleId: "ocr",
          version: String(release.artifact.version),
        };
      } catch (err) {
        const errorMessage =
          err instanceof Error ? err.message : "Offline OCR runtime import failed";
        // Vitest can evaluate the route and helper through separate module
        // graphs; the stable error name also keeps the HTTP contract intact
        // across that boundary.
        if (
          err instanceof ImportLockError ||
          (err instanceof Error && err.name === "ImportLockError")
        ) {
          reply.status(409);
          return { error: errorMessage };
        }
        if (
          err instanceof ImportHostUnsupportedError ||
          (err instanceof Error && err.name === "ImportHostUnsupportedError")
        ) {
          const { bundleId, reason } = err as ImportHostUnsupportedError;
          reply.status(409);
          return {
            error: CPU_NO_AVX_INSTALL_MESSAGE,
            code: "FEATURE_CPU_UNSUPPORTED",
            feature: bundleId,
            reason,
          };
        }
        if (
          err instanceof ImportValidationError ||
          err instanceof OcrRuntimeImportValidationError ||
          (err instanceof Error &&
            (err.name === "ImportValidationError" ||
              err.name === "OcrRuntimeImportValidationError"))
        ) {
          reply.status(400);
          return { error: errorMessage };
        }
        if (
          err instanceof OcrRuntimeDiskSpaceError ||
          (err instanceof Error && err.name === "OcrRuntimeDiskSpaceError") ||
          isOfflineImportStorageError(err)
        ) {
          reply.status(507);
          return { error: errorMessage };
        }
        // multipartParts() marks a request the client broke (no boundary, a
        // body that ends mid-part, a part over the size limit) with 400/413
        // (#1473), so answer it as the client's rather than a 500 (#1539).
        const status = (err as { statusCode?: unknown } | null)?.statusCode;
        if (status === 400 || status === 413) {
          const failure = multipartFailure(err);
          reply.status(failure.status);
          return failure.body;
        }
        // Only explicit import/input validation failures are client errors.
        // Staging recovery, installer, dispatcher handoff, commit, and
        // rollback failures are server-side faults and must remain
        // retryable/observable as 5xx, so log and report them before
        // answering.
        logErrorWithCauses(request.log, { err }, "Offline feature import failed");
        void reportError(err, {
          source: "http",
          route: "/api/v1/admin/features/import",
          method: "POST",
          statusCode: 500,
        });
        reply.status(500);
        return { error: errorMessage };
      } finally {
        try {
          if (uploadDirectory) {
            await rmAsync(uploadDirectory, { recursive: true, force: true });
          }
        } finally {
          if (ownsInstallLock) releaseInstallLock();
          pump();
        }
      }
    },
  );
}
