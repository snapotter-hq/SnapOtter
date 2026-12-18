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
import {
  acquireVenvLock,
  drainOcrDispatcher,
  gpuMayBeAvailable,
  resolveMaxCpuUpscaleMp,
  shutdownDispatcher,
} from "@snapotter/ai";
import {
  APP_VERSION,
  FEATURE_BUNDLES,
  getOptionalBundleForTool,
  getRequiredBundlesForTool,
} from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config.js";
import { reportError } from "../lib/error-report.js";
import {
  cancelFeatureInstall,
  getOcrInstallPreflightError,
  handoffInstalledOcrRuntime,
  pump,
  queueBundleInstallIfNeeded,
  resolveOcrInstallTarget,
  type SupportedOcrRuntimeTarget,
  scheduleOcrRuntimeGc,
  trackBundleAction,
} from "../lib/feature-install.js";
import { getActiveAndQueuedInstalls } from "../lib/feature-install-queue.js";
import {
  acquireInstallLock,
  advanceAiMutationEpoch,
  CPU_NO_AVX_INSTALL_MESSAGE,
  canReseedFromBakedBase,
  cleanupInterruptedFeatureImports,
  getAiDir,
  getBundleHostUnsupportedReason,
  getFeatureStates,
  getInstallingBundle,
  getInstallLockFdForChild,
  getModelsDir,
  getToolUnavailableReasons,
  ImportHostUnsupportedError,
  ImportLockError,
  ImportValidationError,
  importBundleArchive,
  invalidateCache,
  isBundlePendingPublication,
  isFeatureInstalled,
  markUninstalled,
  readManifest,
  releaseInstallLock,
  resetAiEnvironment,
  setInstallProgress,
  verifyBundleModels,
} from "../lib/feature-status.js";
import { logErrorWithCauses } from "../lib/log-error-with-causes.js";
import { multipartFailure, multipartParts } from "../lib/multipart-parts.js";
import {
  assertOcrRuntimeInstallDiskSpace,
  loadOcrRuntimeTrustKeys,
  OcrRuntimeDiskSpaceError,
  OcrRuntimeImportValidationError,
  prepareOfflineRuntimeIndex,
  prepareOfflineRuntimeRelease,
  purgeOcrRuntimeDownloads,
  runOcrRuntimeInstaller,
  runOcrRuntimeMaintenance,
  writeBufferFully,
} from "../lib/ocr-runtime-install.js";
import { safeIsRemoteAiConfigured, safeRefreshRemoteAiCapabilities } from "../lib/remote-ai.js";
import { requirePermission } from "../permissions.js";
import { requireAuth } from "../plugins/auth.js";
import { buildJobProgressUrl } from "./async-response.js";

interface BundleIdParams {
  bundleId: string;
}

interface ToolIdParams {
  toolId: string;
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
    progressUrl: buildJobProgressUrl(bundle.jobId),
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
  isInstalled: (bundleId: string) => boolean = (id) =>
    isFeatureInstalled(id, { includeRemote: false }),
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

/**
 * Refuse to install a bundle this host can't run, before anything is
 * downloaded (#4680).
 * Returns true when it sent the refusal.
 */
function refuseHostUnsupportedBundle(bundleId: string, reply: FastifyReply): boolean {
  // A healthy install from before the gate keeps its usual answer (already
  // installed, or skipped by a tool install): that request downloads nothing.
  // A broken one would be downloaded again, so it is refused like a new one.
  if (
    isFeatureInstalled(bundleId, { includeRemote: false }) &&
    (bundleId === "ocr" || !verifyBundleModels(bundleId))
  ) {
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
 * Refuse to install a bundle whose manifest entry has no published archive yet.
 * Returns true when it sent the refusal.
 */
function refusePendingPublicationBundle(bundleId: string, reply: FastifyReply): boolean {
  if (!isBundlePendingPublication(bundleId)) return false;
  // A healthy install from offline import or a remote worker keeps its usual
  // answer (already installed, or skipped by a tool install). A broken one
  // would need a download that does not exist yet, so it is refused.
  if (
    isFeatureInstalled(bundleId, { includeRemote: false }) &&
    (bundleId === "ocr" || !verifyBundleModels(bundleId))
  ) {
    return false;
  }
  reply.status(409).send({
    error: `Bundle "${bundleId}" is not published yet`,
    feature: bundleId,
  });
  return true;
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

    if (safeIsRemoteAiConfigured()) {
      await safeRefreshRemoteAiCapabilities({
        timeoutMs: Math.min(env.AI_REMOTE_CONNECT_TIMEOUT_MS, 1_500),
      });
    }

    // The upscale panel warns before the run that a large photo will be
    // reduced on a CPU host (#5036). Null means a GPU may run it uncapped;
    // the server stays the source of truth at run time.
    const upscaleCpuMaxMp = gpuMayBeAvailable("torch") ? null : resolveMaxCpuUpscaleMp();
    // Lets Settings pick reset copy that matches what this install can do: a
    // native install keeps the shared venv, so it must not promise a full wipe.
    return reply.send({
      bundles: getFeatureStates(),
      upscaleCpuMaxMp,
      onnxCpuOnly: !gpuMayBeAvailable("onnx"),
      toolUnavailableReasons: getToolUnavailableReasons(),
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

      if (refusePendingPublicationBundle(bundleId, reply)) return reply;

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
        progressUrl: buildJobProgressUrl(result.jobId),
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
        if (refusePendingPublicationBundle(bundleId, reply)) return reply;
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

      if (bundleId !== "ocr" && !isFeatureInstalled(bundleId, { includeRemote: false })) {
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
