import { execFileSync, type StdioOptions, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  type Dirent,
  existsSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import {
  acquireVenvLock,
  buildInstallerEnv,
  buildOfflineInstallerEnv,
  getOcrRuntimeCapability,
  getOcrRuntimeEffectiveMemoryBytes,
  gpuMayBeAvailable,
  hasActiveOcrRuntimeDescriptor,
  loadOcrRuntimeTrustKeys,
  resolveAiVenvPath,
  selectOcrRuntimeTarget,
} from "@snapotter/ai";
import type {
  FeatureBundleState,
  FeatureInstallProgress,
  FeatureStatus,
  ToolUnavailableInfo,
} from "@snapotter/shared";
import {
  FEATURE_BUNDLES,
  getRequiredBundlesForTool,
  isSafeMessageError,
  SafeError,
  sanitizeFeatureVersion,
} from "@snapotter/shared";
import * as tar from "tar";
import { REPO_ROOT } from "./api-paths.js";
import { hostLacksAvx } from "./cpu-features.js";
import { getQueuedBundleIds } from "./feature-install-queue.js";
import { containerMemoryLimitBytes, HR_MATTING_CPU_ESTIMATE_BYTES } from "./hq-memory-gate.js";
import { logger } from "./logger.js";
import {
  safeGetRemoteAiCapabilities,
  safeGetRemoteAiFallback,
  safeGetRemoteInstalledBundles,
  safeGetRemoteOcrRuntime,
} from "./remote-ai.js";

// ── Paths ───────────────────────────────────────────────────────────────

const PROJECT_ROOT = REPO_ROOT;

const DATA_DIR = process.env.DATA_DIR || "./data";
const AI_DIR = join(DATA_DIR, "ai");
const MODELS_DIR = join(AI_DIR, "models");
const INSTALLED_PATH = join(AI_DIR, "installed.json");
const INSTALLED_TMP_PATH = `${INSTALLED_PATH}.tmp`;
// Keep this ephemeral O_EXCL path for rolling compatibility with releases
// that predate kernel locking.
const LOCK_PATH = join(AI_DIR, "install.lock");
// flock must target a permanent inode. Unlinking its path while locked would
// allow a second process to create and lock a different inode concurrently.
const KERNEL_LOCK_PATH = join(AI_DIR, "install.flock");
const MUTATION_EPOCH_PATH = join(AI_DIR, "install-mutation.epoch");
// Breadcrumb the installer drops right before it writes into the shared venv
// site-packages and clears the instant that write completes. A survivor on boot
// means the process died mid-write, so the venv may be torn (see move_tree).
const VENV_WRITING_MARKER = join(AI_DIR, "venv.writing");
const LOCK_OWNED_OFFLINE_IMPORT_PREFIX = ".offline-import-v2-";
const LEGACY_OFFLINE_IMPORT_PREFIX = ".offline-import-";
const LEGACY_OFFLINE_IMPORT_STALE_MS = 35 * 60 * 1000;
const MANIFEST_PATH =
  process.env.FEATURE_MANIFEST_PATH || join(PROJECT_ROOT, "docker/feature-manifest.json");

export function getAiDir(): string {
  return AI_DIR;
}

export function getModelsDir(): string {
  return MODELS_DIR;
}

export function getManifestPath(): string {
  return MANIFEST_PATH;
}

export function getInstallScriptPath(): string {
  return join(PROJECT_ROOT, "packages/ai/python/install_feature.py");
}

// Startup recovery retries a failed sweep every few seconds, so each stuck
// path is warned about once per errno rather than on every attempt (#1565).
const importSweepWarnings = new Map<string, string>();

function warnImportSweepFailure(key: string, message: string, error: unknown): void {
  const code = (error as NodeJS.ErrnoException).code ?? "unknown";
  if (importSweepWarnings.get(key) === code) return;
  importSweepWarnings.set(key, code);
  logger.warn({ err: error }, `${message} (${code})`);
}

/**
 * Remove upload/extraction staging only while this process owns install.flock.
 * New v2 uploads are always lock-owned. Pre-v2 upload directories are age
 * gated so a rolling-upgrade replica that still stages before locking is not
 * disrupted during the server's 30-minute request window.
 */
export function cleanupInterruptedFeatureImports(nowMs = Date.now()): boolean {
  getInstallLockFdForChild();
  let entries: Dirent[];
  try {
    entries = readdirSync(AI_DIR, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    warnImportSweepFailure(
      AI_DIR,
      `[feature-status] Cannot list ${AI_DIR} to sweep interrupted import staging`,
      error,
    );
    return false;
  }
  importSweepWarnings.delete(AI_DIR);

  let complete = true;
  for (const entry of entries) {
    const lockOwned =
      entry.name.startsWith(LOCK_OWNED_OFFLINE_IMPORT_PREFIX) || entry.name.startsWith("import-");
    const legacyUpload =
      !entry.name.startsWith(LOCK_OWNED_OFFLINE_IMPORT_PREFIX) &&
      entry.name.startsWith(LEGACY_OFFLINE_IMPORT_PREFIX);
    if (!lockOwned && !legacyUpload) continue;

    const path = join(AI_DIR, entry.name);
    try {
      const info = lstatSync(path);
      if (legacyUpload && Math.max(0, nowMs - info.mtimeMs) <= LEGACY_OFFLINE_IMPORT_STALE_MS) {
        continue;
      }
      if (info.isSymbolicLink()) unlinkSync(path);
      else rmSync(path, { recursive: true, force: true });
      logger.info(`[feature-status] Deleted orphaned ${entry.name}/`);
      importSweepWarnings.delete(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        complete = false;
        warnImportSweepFailure(
          path,
          `[feature-status] Cannot remove orphaned ${entry.name}/`,
          error,
        );
      }
    }
  }
  return complete;
}

// ── Directory setup ─────────────────────────────────────────────────────

export function ensureAiDirs(): void {
  if (!isManagedAiEnvironment()) return;
  try {
    mkdirSync(join(AI_DIR, "venv"), { recursive: true });
    mkdirSync(MODELS_DIR, { recursive: true });
    mkdirSync(join(AI_DIR, "pip-cache"), { recursive: true });
  } catch (err: unknown) {
    // Never refuse to boot over the AI data dir. AI tools simply report as not
    // installed until DATA_DIR points somewhere writable.
    const code = (err as NodeJS.ErrnoException).code;
    logger.error(
      `WARNING: Cannot create AI directories under "${AI_DIR}" (${code}). AI features will be unavailable. Set DATA_DIR to a writable path (or check volume permissions / PUID / PGID in Docker).`,
    );
  }
}

// ── Environment detection ───────────────────────────────────────────────

/** Base venv the official image bakes, and the only thing a reseed can copy. */
const BAKED_BASE_VENV = "/opt/venv";
/** Copies BAKED_BASE_VENV over the shared venv. Installed only by the image. */
const RESEED_SCRIPT = "/usr/local/bin/reseed-ai-venv.sh";

/**
 * True in a container, or wherever a feature manifest exists. The default
 * manifest path is docker/feature-manifest.json, which every checkout has, so
 * this is true on a dev checkout too; only a FEATURE_MANIFEST_PATH pointing at
 * a missing file makes it false. Bundle status and the tool gates both read
 * installed.json regardless, so this only decides whether ensureAiDirs() runs.
 */
export function isManagedAiEnvironment(): boolean {
  return existsSync("/.dockerenv") || existsSync(MANIFEST_PATH);
}

/**
 * True only where the shared AI venv can actually be rebuilt: both the baked
 * base to copy and the script that copies it are present, which together mean
 * the official image. This is deliberately NOT isManagedAiEnvironment(): a
 * native install configures a manifest but owns its venv itself, so anything
 * that destroys or restores the venv must ask this instead. Treating a
 * configured manifest as proof of a baked base is what left native installs
 * with an empty venv after a reset (issue #796). The script has to be checked
 * too, because /opt/venv is also where a native install puts its own venv when
 * PYTHON_VENV_PATH is unset (see resolveAiVenvPath in @snapotter/ai).
 */
export function canReseedFromBakedBase(): boolean {
  return existsSync(RESEED_SCRIPT) && existsSync(BAKED_BASE_VENV);
}

/** The venv bundle installs write into, and the dispatcher runs python from. */
function sharedVenvPath(): string {
  return resolveAiVenvPath();
}

// ── installed.json cache ────────────────────────────────────────────────

interface InstalledBundle {
  version: string;
  installedAt: string;
  models: string[];
}

interface InstalledData {
  bundles: Record<string, InstalledBundle>;
}

let installedCache: InstalledData | null = null;

/**
 * Coerce a parsed installed.json into a well-formed InstalledData. The file can
 * be valid JSON but the wrong shape (`{}`, `{"bundles": null}`, a bare array,
 * a number, or an older format) which would otherwise crash callers that do
 * `Object.keys(data.bundles)`, `id in data.bundles`, or `data.bundles[id]`
 * (seen in production as a fatal boot TypeError, "Cannot convert undefined or
 * null to object"). Any unusable shape degrades to an empty install set,
 * matching the corrupt-JSON fallback below.
 */
function normalizeInstalled(parsed: unknown): InstalledData {
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const bundles = (parsed as { bundles?: unknown }).bundles;
    if (typeof bundles === "object" && bundles !== null && !Array.isArray(bundles)) {
      return parsed as InstalledData;
    }
  }
  return { bundles: {} };
}

function readInstalled(): InstalledData {
  if (installedCache) return installedCache;

  if (!existsSync(INSTALLED_PATH)) {
    installedCache = { bundles: {} };
    return installedCache;
  }

  try {
    const raw = readFileSync(INSTALLED_PATH, "utf-8");
    installedCache = normalizeInstalled(JSON.parse(raw));
  } catch {
    logger.warn("[feature-status] installed.json is corrupt or unreadable, treating as empty");
    installedCache = { bundles: {} };
  }

  return installedCache;
}

function writeInstalled(data: InstalledData): void {
  writeFileSync(INSTALLED_TMP_PATH, JSON.stringify(data, null, 2), "utf-8");
  renameSync(INSTALLED_TMP_PATH, INSTALLED_PATH);
}

export function invalidateCache(): void {
  installedCache = null;
}

// ── Install status queries ──────────────────────────────────────────────

export function isLocalFeatureInstalled(bundleId: string): boolean {
  if (bundleId === "ocr") {
    return getOcrRuntimeCapability({ aiDataDir: AI_DIR }).available;
  }
  const data = readInstalled();
  return bundleId in data.bundles;
}

/**
 * Bundles whose tools always run on the local sidecar (see LOCAL_ONLY_SCRIPTS in packages/ai/src/bridge.ts).
 * A remote worker holding the bundle, or one that has not been updated to know
 * about it, must not make the tool look installed here: the route answers 409
 * when the bundle is not on this host.
 */
const LOCAL_ONLY_BUNDLES: ReadonlySet<string> = new Set(["stem-separation"]);

export function isRemoteFeatureInstalled(bundleId: string): boolean {
  if (LOCAL_ONLY_BUNDLES.has(bundleId)) return false;
  // Accurate OCR is a signed runtime, not a bundle in the worker's ledger.
  if (bundleId === "ocr") return safeGetRemoteOcrRuntime() !== undefined;
  return safeGetRemoteInstalledBundles().has(bundleId);
}

export type FeatureGateReason =
  | "not-installed"
  | "remote-bundle-missing"
  | "remote-unauthorized"
  | "remote-unreachable";

/**
 * Why a bundle's work cannot run on this deployment, or null when it can.
 * Follows the same table as runWithRemoteOffload so ingress and the bridge
 * agree: a reachable worker without the bundle sends the job here only when
 * AI_REMOTE_FALLBACK allows it, and a worker that does not answer is an outage
 * rather than a missing local install. A worker that rejects AI_REMOTE_TOKEN
 * is neither: the bridge fails that job instead of running it here, so a local
 * install does not pass the gate (#6466). Accurate OCR walks the same table with
 * the worker's runtime in place of a bundle, which is how runOcrRuntime
 * decides (#6465). Reads the cached capabilities only, so callers refresh them
 * before a decision that matters.
 */
export function getFeatureGateReason(
  bundleId: string,
  options?: { includeRemote?: boolean },
): FeatureGateReason | null {
  const local = isLocalFeatureInstalled(bundleId);
  if (options?.includeRemote === false) return local ? null : "not-installed";
  const remoteCaps = safeGetRemoteAiCapabilities();
  if (!remoteCaps) return local ? null : "not-installed";
  if (remoteCaps.reachable) {
    if (isRemoteFeatureInstalled(bundleId)) return null;
    if (safeGetRemoteAiFallback() === "none") return "remote-bundle-missing";
    return local ? null : "not-installed";
  }
  if (remoteCaps.failure === "unauthorized") return "remote-unauthorized";
  if (local && safeGetRemoteAiFallback() !== "none") return null;
  return "remote-unreachable";
}

export function isFeatureInstalled(
  bundleId: string,
  options?: { includeRemote?: boolean },
): boolean {
  return getFeatureGateReason(bundleId, options) === null;
}

/**
 * The 409 FEATURE_NOT_INSTALLED fields that explain a remote refusal to an API
 * client. Empty for an ordinary local install, so callers spread it into the
 * standard body without changing that shape.
 */
export function featureGateErrorFields(bundleId: string): {
  compatibilityReason?: FeatureGateReason;
  guidance?: string;
} {
  const reason = getFeatureGateReason(bundleId);
  if (reason === null || reason === "not-installed") return {};
  const name = FEATURE_BUNDLES[bundleId]?.name ?? bundleId;
  const local = isLocalFeatureInstalled(bundleId);
  if (reason === "remote-bundle-missing") {
    return {
      compatibilityReason: reason,
      guidance: local
        ? `The remote AI worker does not have the ${name} bundle, and AI_REMOTE_FALLBACK=none keeps this job off this server. Install the bundle on the worker, or set AI_REMOTE_FALLBACK=local.`
        : `The remote AI worker does not have the ${name} bundle, and it is not installed on this server either. Install the bundle on the worker, or install it here and set AI_REMOTE_FALLBACK=local.`,
    };
  }
  if (reason === "remote-unauthorized") {
    return {
      compatibilityReason: reason,
      guidance:
        "The remote AI worker rejected AI_REMOTE_TOKEN, and no AI job runs on this server while it does. Set the token the worker expects, then run it again.",
    };
  }
  return {
    compatibilityReason: reason,
    guidance: local
      ? "The remote AI worker is unreachable and AI_REMOTE_FALLBACK=none keeps this job off this server. Check the worker, AI_REMOTE_URL and AI_REMOTE_TOKEN, then run it again."
      : `The remote AI worker is unreachable and the ${name} bundle is not installed on this server. Check the worker, AI_REMOTE_URL and AI_REMOTE_TOKEN, then run it again.`,
  };
}

function remoteFeatureStateError(
  bundleId: string,
  reason: FeatureGateReason | null,
): string | null {
  if (reason === "remote-bundle-missing") {
    if (bundleId === "ocr") {
      return "The remote AI worker has no Accurate OCR runtime and AI_REMOTE_FALLBACK=none blocks local fallback; Fast OCR remains available";
    }
    const name = FEATURE_BUNDLES[bundleId]?.name ?? bundleId;
    return `The remote AI worker does not have the ${name} bundle and AI_REMOTE_FALLBACK=none blocks local fallback`;
  }
  if (reason === "remote-unauthorized") {
    return bundleId === "ocr"
      ? "The remote AI worker rejected AI_REMOTE_TOKEN; Fast OCR remains available"
      : "The remote AI worker rejected AI_REMOTE_TOKEN; set the token the worker expects";
  }
  if (reason === "remote-unreachable") {
    return "The remote AI worker is unreachable; check the worker, AI_REMOTE_URL and AI_REMOTE_TOKEN";
  }
  return null;
}

export function isToolInstalled(toolId: string, options?: { includeRemote?: boolean }): boolean {
  const required = getRequiredBundlesForTool(toolId);
  if (required.length === 0) return true;
  return required.every((bundleId) => isFeatureInstalled(bundleId, options));
}

/**
 * The first required bundle for a tool that is not yet installed, or null when
 * the tool needs no bundle or all of them are installed. A tool can require
 * more than one bundle (see TOOL_EXTRA_BUNDLES), so this is what tells the user
 * exactly which feature to install next.
 */
export function getFirstMissingBundleForTool(
  toolId: string,
  options?: { includeRemote?: boolean },
): string | null {
  for (const bundleId of getRequiredBundlesForTool(toolId)) {
    if (!isFeatureInstalled(bundleId, options)) return bundleId;
  }
  return null;
}

// ── Install status mutations ────────────────────────────────────────────

// Both edit a copy because readInstalled() returns the cache itself: editing it
// in place would leave the cache holding a change whose write then failed.
export function markInstalled(bundleId: string, version: string, models: string[]): void {
  const data = readInstalled();
  const bundles = { ...data.bundles };
  bundles[bundleId] = {
    version,
    installedAt: new Date().toISOString(),
    models,
  };
  writeInstalled({ ...data, bundles });
  invalidateCache();
}

export function markUninstalled(bundleId: string): void {
  const data = readInstalled();
  const bundles = { ...data.bundles };
  delete bundles[bundleId];
  writeInstalled({ ...data, bundles });
  invalidateCache();
}

// ── Install lock (file-based) ───────────────────────────────────────────

interface LockData {
  bundleId: string;
  startedAt: string;
  ownerToken?: string;
  pid?: number;
}

const LOCK_HEARTBEAT_MS = 30 * 1000;
const LEGACY_LOCK_STALE_MS = 45 * 60 * 1000;
const LOCK_BUSY_EXIT_CODE = 75;
const MAX_LOCK_METADATA_BYTES = 64 * 1024;
let ownedInstallLockToken: string | null = null;
let ownedInstallLockFd: number | null = null;
let ownedInstallMarkerFd: number | null = null;
let ownedInstallMarkerIdentity: { dev: number; ino: number } | null = null;
let installLockHeartbeat: NodeJS.Timeout | null = null;

function stopInstallLockHeartbeat(): void {
  if (installLockHeartbeat) clearInterval(installLockHeartbeat);
  installLockHeartbeat = null;
}

function startInstallLockHeartbeat(ownerToken: string): void {
  stopInstallLockHeartbeat();
  installLockHeartbeat = setInterval(() => {
    try {
      if (ownedInstallLockToken !== ownerToken || ownedInstallMarkerFd === null) {
        stopInstallLockHeartbeat();
        return;
      }
      // A same-value positional write refreshes mtime using only the write
      // permission already proven by open(O_RDWR). futimes/fchmod require file
      // ownership on many shared-volume setups, even when fsGroup correctly
      // grants another replica read/write access to the permanent inode.
      const info = fstatSync(ownedInstallMarkerFd);
      if (info.size < 1) return;
      const lastByte = Buffer.allocUnsafe(1);
      if (readSync(ownedInstallMarkerFd, lastByte, 0, 1, info.size - 1) !== 1) return;
      writeSync(ownedInstallMarkerFd, lastByte, 0, 1, info.size - 1);
    } catch {
      stopInstallLockHeartbeat();
    }
  }, LOCK_HEARTBEAT_MS);
  installLockHeartbeat.unref();
}

/**
 * Apply a nonblocking POSIX flock to an inherited descriptor. The lock belongs
 * to Node's open file description after the helper exits, so the kernel drops
 * it automatically on close or process death. util-linux is present in the
 * official image; stdlib fcntl keeps local macOS development deterministic.
 */
function acquireKernelInstallLock(fd: number): boolean {
  const stdio: StdioOptions = ["ignore", "ignore", "pipe", fd];
  const result = existsSync("/usr/bin/flock")
    ? spawnSync(
        "/usr/bin/flock",
        ["--exclusive", "--nonblock", "--conflict-exit-code", String(LOCK_BUSY_EXIT_CODE), "3"],
        {
          stdio,
          timeout: 5_000,
          env: buildInstallerEnv(),
        },
      )
    : spawnSync(
        process.env.SNAPOTTER_SYSTEM_PYTHON || "/usr/bin/python3",
        [
          "-c",
          `import fcntl, sys
try:
    fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(${LOCK_BUSY_EXIT_CODE})`,
        ],
        { stdio, timeout: 5_000, env: buildInstallerEnv() },
      );

  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === LOCK_BUSY_EXIT_CODE) return false;
  throw new Error(
    `Kernel install-lock helper failed with status ${String(result.status)}: ${result.stderr?.toString().trim() || "no error output"}`,
  );
}

function openKernelInstallLockFile(): number {
  const fd = openSync(
    KERNEL_LOCK_PATH,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW,
    0o660,
  );
  try {
    const opened = fstatSync(fd);
    const linked = lstatSync(KERNEL_LOCK_PATH);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      linked.isSymbolicLink() ||
      !linked.isFile() ||
      linked.dev !== opened.dev ||
      linked.ino !== opened.ino
    ) {
      throw new Error("AI install lock path is not a private regular file");
    }
    const mode = opened.mode & 0o777;
    if (mode !== 0o660) {
      try {
        fchmodSync(fd, 0o660);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // A permanent lock inode may have been created by another pod UID and
        // shared through fsGroup. Opening O_RDWR already proved this replica's
        // access; do not require ownership merely to reapply an identical-safe
        // mode. Still fail closed if the inherited inode is world-accessible,
        // but say what to fix: the raw EPERM got retried blind (NODE-5E).
        if ((code !== "EPERM" && code !== "EACCES") || (mode & 0o007) !== 0) {
          if (code === "EPERM" || code === "EACCES") {
            throw new SafeError(
              "The AI install lock file on the data volume is owned by another user and is world-accessible. " +
                "Fix ownership on the data volume (match PUID/PGID to the app user, or delete <data>/ai/install.flock) and retry.",
              { kind: "operational", code: "install-lock-perms", statusCode: 503, cause: error },
            );
          }
          throw error;
        }
      }
    }
    return fd;
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Preserve the lock file validation failure.
    }
    throw error;
  }
}

function applyGroupSharedMode(fd: number): void {
  const opened = fstatSync(fd);
  const mode = opened.mode & 0o777;
  if (mode === 0o660) return;
  try {
    fchmodSync(fd, 0o660);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // An inode created by another pod UID can still be writable through an
    // fsGroup or ACL. Opening O_RDWR already proved access. Do not require
    // ownership just to reapply a private mode, but reject world access.
    if ((code !== "EPERM" && code !== "EACCES") || (mode & 0o007) !== 0) {
      throw error;
    }
  }
}

function readFd(fd: number): string {
  const info = fstatSync(fd);
  const length = Math.min(info.size, MAX_LOCK_METADATA_BYTES);
  if (length === 0) return "";
  const buffer = Buffer.alloc(length);
  const bytesRead = readSync(fd, buffer, 0, length, 0);
  return buffer.subarray(0, bytesRead).toString("utf8");
}

interface InstallMarkerSnapshot {
  fd: number;
  dev: number;
  ino: number;
  mtimeMs: number;
  lock: Partial<LockData> | null;
}

function openInstallMarker(): InstallMarkerSnapshot {
  const fd = openSync(LOCK_PATH, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(fd);
    const linked = lstatSync(LOCK_PATH);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      linked.isSymbolicLink() ||
      !linked.isFile() ||
      linked.dev !== opened.dev ||
      linked.ino !== opened.ino
    ) {
      throw new Error("AI install marker path is not a private regular file");
    }
    let lock: Partial<LockData> | null = null;
    try {
      const parsed = JSON.parse(readFd(fd)) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        lock = parsed as Partial<LockData>;
      }
    } catch {
      // An old holder can be between O_EXCL creation and its metadata write.
    }
    return {
      fd,
      dev: opened.dev,
      ino: opened.ino,
      mtimeMs: opened.mtimeMs,
      lock,
    };
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Preserve the marker validation failure.
    }
    throw error;
  }
}

function markerStillNamesSnapshot(snapshot: Pick<InstallMarkerSnapshot, "dev" | "ino">): boolean {
  try {
    const linked = lstatSync(LOCK_PATH);
    return (
      !linked.isSymbolicLink() &&
      linked.isFile() &&
      linked.dev === snapshot.dev &&
      linked.ino === snapshot.ino
    );
  } catch {
    return false;
  }
}

function removeInstallMarker(snapshot: Pick<InstallMarkerSnapshot, "dev" | "ino">): boolean {
  if (!markerStillNamesSnapshot(snapshot)) return false;
  unlinkSync(LOCK_PATH);
  return true;
}

function createInstallMarker(lock: LockData): InstallMarkerSnapshot {
  const fd = openSync(
    LOCK_PATH,
    constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o660,
  );
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1) {
      throw new Error("AI install marker path is not a private regular file");
    }
    applyGroupSharedMode(fd);
    writeFileSync(fd, JSON.stringify(lock, null, 2), "utf8");
    fsyncSync(fd);
    const finalInfo = fstatSync(fd);
    return {
      fd,
      dev: finalInfo.dev,
      ino: finalInfo.ino,
      mtimeMs: finalInfo.mtimeMs,
      lock,
    };
  } catch (error) {
    try {
      const opened = fstatSync(fd);
      removeInstallMarker({ dev: opened.dev, ino: opened.ino });
    } catch {
      // Preserve the marker creation failure.
    }
    try {
      closeSync(fd);
    } catch {
      // Preserve the marker creation failure.
    }
    throw error;
  }
}

/** Claim the legacy marker while the permanent kernel lease is held. */
function claimInstallMarker(lock: LockData): InstallMarkerSnapshot | null {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return createInstallMarker(lock);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }

    let existing: InstallMarkerSnapshot;
    try {
      existing = openInstallMarker();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    try {
      // A token-bearing marker came from a new replica. Since we already hold
      // the permanent flock, it is necessarily a crash remnant. Tokenless
      // markers belong to old replicas and retain their historic 45m timeout.
      const belongsToNewReplica = typeof existing.lock?.ownerToken === "string";
      const ageMs = Math.max(0, Date.now() - existing.mtimeMs);
      if (belongsToNewReplica || ageMs > LEGACY_LOCK_STALE_MS) {
        if (removeInstallMarker(existing)) {
          if (!belongsToNewReplica) {
            logger.warn(
              `[feature-status] Removed stale legacy install lock (age: ${Math.round(ageMs / 1000)}s)`,
            );
          }
          continue;
        }
      }
      return null;
    } finally {
      try {
        closeSync(existing.fd);
      } catch {
        // Preserve the marker claim result or primary failure.
      }
    }
  }
  return null;
}

function markerMetadata(snapshot: InstallMarkerSnapshot): {
  bundleId: string;
  startedAt: string;
} {
  if (typeof snapshot.lock?.bundleId === "string" && typeof snapshot.lock.startedAt === "string") {
    return { bundleId: snapshot.lock.bundleId, startedAt: snapshot.lock.startedAt };
  }
  return { bundleId: "unknown", startedAt: new Date(snapshot.mtimeMs).toISOString() };
}

function removeOwnedInstallMarker(
  fd: number,
  identity: { dev: number; ino: number },
  ownerToken: string,
): void {
  let parsed: Partial<LockData> | null = null;
  try {
    parsed = JSON.parse(readFd(fd)) as Partial<LockData>;
  } catch {
    return;
  }
  if (parsed.ownerToken !== ownerToken) return;
  removeInstallMarker(identity);
}

export function acquireInstallLock(bundleId: string): boolean {
  if (ownedInstallLockFd !== null || ownedInstallMarkerFd !== null) return false;
  let kernelFd: number | null = null;
  let marker: InstallMarkerSnapshot | null = null;
  try {
    kernelFd = openKernelInstallLockFile();
    if (!acquireKernelInstallLock(kernelFd)) {
      const closingKernelFd = kernelFd;
      kernelFd = null;
      closeSync(closingKernelFd);
      return false;
    }
    const ownerToken = randomUUID();
    const lock: LockData = {
      bundleId,
      startedAt: new Date().toISOString(),
      ownerToken,
      pid: process.pid,
    };
    marker = claimInstallMarker(lock);
    if (!marker) {
      const closingKernelFd = kernelFd;
      kernelFd = null;
      closeSync(closingKernelFd);
      return false;
    }
    ownedInstallLockFd = kernelFd;
    ownedInstallMarkerFd = marker.fd;
    ownedInstallMarkerIdentity = { dev: marker.dev, ino: marker.ino };
    ownedInstallLockToken = ownerToken;
    startInstallLockHeartbeat(ownerToken);
    return true;
  } catch (error) {
    if (marker !== null) {
      try {
        closeSync(marker.fd);
      } catch {
        // Preserve the acquisition failure.
      }
    }
    if (kernelFd !== null) {
      try {
        closeSync(kernelFd);
      } catch {
        // Preserve the acquisition failure.
      }
    }
    // A SafeError carries its own operator-facing message and classification;
    // rewrapping it in a plain Error would demote it back to a bug-class blob.
    if (isSafeMessageError(error)) throw error;
    throw new Error(
      `Unable to acquire the AI install lock: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

export function releaseInstallLock(): void {
  if (ownedInstallLockFd === null) return;
  const kernelFd = ownedInstallLockFd;
  const markerFd = ownedInstallMarkerFd;
  const markerIdentity = ownedInstallMarkerIdentity;
  const ownerToken = ownedInstallLockToken;
  ownedInstallLockFd = null;
  ownedInstallMarkerFd = null;
  ownedInstallMarkerIdentity = null;
  ownedInstallLockToken = null;
  stopInstallLockHeartbeat();
  try {
    // Remove only our marker while the permanent lease prevents another new
    // replica from replacing it underneath the token/inode ownership checks.
    if (markerFd !== null && markerIdentity !== null && ownerToken !== null) {
      removeOwnedInstallMarker(markerFd, markerIdentity, ownerToken);
    }
  } catch (error) {
    // The permanent kernel lease is authoritative. A leftover token-bearing
    // marker is safe and will be removed by the next new acquirer once it
    // proves the flock is free; teardown must never strand in-memory state.
    logger.warn({ err: error }, "[feature-status] Unable to remove install marker during release");
  } finally {
    if (markerFd !== null) {
      try {
        closeSync(markerFd);
      } catch {
        // Continue to the authoritative kernel descriptor.
      }
    }
    try {
      closeSync(kernelFd);
    } catch {
      // There is no useful recovery from an already-invalid descriptor.
    }
  }
}

/**
 * Descriptor to duplicate into a child that mutates AI install state. Keeping
 * this open in the child preserves the same kernel lease if the API controller
 * dies before the child exits.
 */
export function getInstallLockFdForChild(): number {
  if (ownedInstallLockFd === null) {
    throw new Error("AI install lock is not held by this process");
  }
  return ownedInstallLockFd;
}

export function getInstallingBundle(): {
  bundleId: string;
  startedAt: string;
} | null {
  let marker: InstallMarkerSnapshot;
  try {
    marker = openInstallMarker();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { bundleId: "unknown", startedAt: new Date().toISOString() };
  }
  const observed = markerMetadata(marker);
  try {
    if (ownedInstallMarkerFd !== null) return observed;

    // New replicas hold the permanent flock. Old replicas own only a fresh,
    // tokenless marker, so that marker remains authoritative when flock probes
    // free. A token-bearing marker with a free flock is a crashed new owner.
    let kernelFd: number | null = null;
    try {
      kernelFd = openKernelInstallLockFile();
      if (!acquireKernelInstallLock(kernelFd)) return observed;
      const belongsToNewReplica = typeof marker.lock?.ownerToken === "string";
      const ageMs = Math.max(0, Date.now() - marker.mtimeMs);
      if (belongsToNewReplica || ageMs > LEGACY_LOCK_STALE_MS) {
        removeInstallMarker(marker);
        return null;
      }
      return observed;
    } catch {
      // Fail closed for status when the filesystem/helper cannot prove that a
      // marker is abandoned. Install paths surface the operational error.
      return observed;
    } finally {
      if (kernelFd !== null) {
        try {
          closeSync(kernelFd);
        } catch {
          // Preserve the observed install status.
        }
      }
    }
  } finally {
    try {
      closeSync(marker.fd);
    } catch {
      // Preserve the observed install status.
    }
  }
}

const INITIAL_AI_MUTATION_EPOCH = "initial";

/**
 * Shared generation for destructive AI-environment changes. Queue entries keep
 * the value observed when submitted; once reset/uninstall publishes a new
 * value, every replica can reject work that was authorized against old state.
 */
export function getAiMutationEpoch(): string {
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number | null = null;
    try {
      fd = openSync(MUTATION_EPOCH_PATH, constants.O_RDONLY | constants.O_NOFOLLOW);
      const opened = fstatSync(fd);
      const linked = lstatSync(MUTATION_EPOCH_PATH);
      if (linked.dev !== opened.dev || linked.ino !== opened.ino) {
        // Atomic publication can replace the path between open and lstat.
        // Retry rather than turning that expected race into a failed POST.
        continue;
      }
      if (!opened.isFile() || opened.nlink !== 1 || linked.isSymbolicLink() || !linked.isFile()) {
        throw new Error("AI mutation epoch path is not a private regular file");
      }
      if (opened.size > 128) throw new Error("AI mutation epoch is unexpectedly large");
      const epoch = readFd(fd).trim();
      if (!epoch) throw new Error("AI mutation epoch is empty");
      return epoch;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return INITIAL_AI_MUTATION_EPOCH;
      throw error;
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Preserve the read result or primary failure.
        }
      }
    }
  }
  throw new Error("Unable to read a stable AI mutation epoch snapshot");
}

/** Atomically invalidate queue entries submitted before a destructive change. */
export function advanceAiMutationEpoch(): string {
  if (ownedInstallLockFd === null) {
    throw new Error("The AI install lock must be held before advancing the mutation epoch");
  }
  const next = randomUUID();
  const tempPath = join(AI_DIR, `.install-mutation.${next}.tmp`);
  let fd: number | null = null;
  try {
    fd = openSync(
      tempPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o660,
    );
    applyGroupSharedMode(fd);
    writeFileSync(fd, `${next}\n`, "utf8");
    fsyncSync(fd);
    const closingFd = fd;
    fd = null;
    closeSync(closingFd);
    renameSync(tempPath, MUTATION_EPOCH_PATH);
    return next;
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Preserve the publication failure.
      }
    }
    try {
      unlinkSync(tempPath);
    } catch {
      // The temp file was either never created or was already renamed.
    }
    throw error;
  }
}

/**
 * Wipe the shared AI venv, downloaded models, and pip cache, then reset
 * installed.json to empty. For self-hosters whose venv already has stale or
 * conflicting package files from a previous bundle version (the class of bug
 * in project_ai_bundle_numpy_abi_strand): uninstalling a bundle only removes
 * its model weights, never the shared site-packages it wrote into, so a
 * reinstall just overlays corrected files on top of the old ones rather than
 * replacing them. This is the blunt, reliable alternative: everything AI
 * related is deleted and every bundle needs reinstalling (a fresh download
 * from the HuggingFace bundle repo), but there is no partial/stale state left
 * to reason about afterward.
 *
 * Reports whether the shared venv itself was reseeded. Without a baked base to
 * reseed from it is not, and the caller has to say so: a partial reset that
 * looks identical to a full one sends the operator back around the same loop.
 */
export function resetAiEnvironment(
  options: { installLockHeld?: boolean; mutationEpochAdvanced?: boolean } = {},
): { venvReseeded: boolean } {
  const ownsLock = options.installLockHeld !== true;
  if (ownsLock && !acquireInstallLock("__reset__")) {
    const installing = getInstallingBundle();
    throw new Error(
      `Cannot reset: a bundle install is already in progress (${installing?.bundleId ?? "unknown"})`,
    );
  }

  try {
    if (options.mutationEpochAdvanced !== true) advanceAiMutationEpoch();
    rmSync(MODELS_DIR, { recursive: true, force: true });
    rmSync(join(AI_DIR, "pip-cache"), { recursive: true, force: true });
    writeInstalled({ bundles: {} });
    invalidateCache();

    // Reseed the venv from the image's baked /opt/venv (base packages: numpy,
    // Pillow, opencv) via the same script the entrypoint uses on a base-venv
    // upgrade. A fresh install right after a reset needs a real, working venv
    // to install into -- leaving an empty directory (no python3 binary) would
    // make the very next install fail with "spawn .../python3 ENOENT".
    let venvReseeded = false;
    if (canReseedFromBakedBase()) {
      execFileSync(RESEED_SCRIPT, {
        stdio: ["ignore", "ignore", "ignore", getInstallLockFdForChild()],
        timeout: 120_000,
      });
      venvReseeded = true;
    } else {
      // Native install or dev checkout: nothing to reseed from, so the venv
      // stays. Deleting one we cannot rebuild is strictly worse than keeping a
      // stale one, because the next install spawns <venv>/bin/python3 and dies
      // with ENOENT (#796). Clear what we can and let the operator decide.
      logger.warn(
        `[feature-status] No base venv at ${BAKED_BASE_VENV} to reseed from; left the shared AI venv at ${sharedVenvPath()} untouched. Models, the pip cache and the install ledger were cleared. Recreate that venv yourself if a stale package in it is the problem.`,
      );
    }
    ensureAiDirs();
    return { venvReseeded };
  } finally {
    if (ownsLock) releaseInstallLock();
  }
}

// ── Progress tracking (in-memory, for SSE) ──────────────────────────────

let currentProgress: {
  bundleId: string;
  progress: FeatureInstallProgress | null;
} | null = null;

/**
 * Failed-install errors keyed by bundle. Errors live outside the single
 * progress slot because the queue pump starts the next install immediately
 * after a failure: if the error sat in the slot, the next bundle's first
 * progress frame would overwrite it and the failure would never surface to
 * GET /features. An entry clears when a new install of the same bundle
 * starts (its first setInstallProgress call with a null error).
 */
const installErrors = new Map<string, string>();

export function setInstallProgress(
  bundleId: string | null,
  progress: FeatureInstallProgress | null,
  error: string | null,
): void {
  if (!bundleId) {
    currentProgress = null;
    installErrors.clear();
    return;
  }
  if (error !== null) {
    installErrors.set(bundleId, error);
    if (currentProgress?.bundleId === bundleId) currentProgress = null;
    return;
  }
  installErrors.delete(bundleId);
  if (progress === null) {
    if (currentProgress?.bundleId === bundleId) currentProgress = null;
    return;
  }
  currentProgress = { bundleId, progress };
}

// ── Manifest reading ────────────────────────────────────────────────────

interface ManifestModel {
  id: string;
  path?: string;
  downloadFn?: string;
  args?: string[];
  minSize?: number;
}

interface ManifestArchive {
  compressedSize?: number;
  extractedSize?: number;
}

interface ManifestTarget {
  compressedSizeEstimate?: number;
  extractedSizeEstimate?: number;
  minimumMemoryBytes?: number;
}

interface ManifestBundle {
  models: ManifestModel[];
  archives?: Record<string, ManifestArchive>;
  targets?: Record<string, ManifestTarget>;
  smokeImports?: string[];
  /** The bundle's x86-64 wheels need AVX; arm64 builds never do (#4680). */
  requiresAvx?: boolean;
  /** The bundle is defined ahead of its first published archive. */
  pendingPublication?: boolean;
}

interface Manifest {
  bundleRepo?: string;
  bundles: Record<string, ManifestBundle>;
}

/**
 * Bundle archive key for this host, mirroring detect_arch() in
 * install_feature.py exactly so the size we surface matches what actually gets
 * downloaded. Only "amd64-gpu" and "arm64-cpu" archives are published; amd64
 * always resolves to the GPU variant (there is no CPU-only amd64 archive).
 */
function bundleArchKey(): string {
  return process.arch === "arm64" ? "arm64-cpu" : "amd64-gpu";
}

// A manifest that exists but can't be read or parsed is a broken image or a bad
// FEATURE_MANIFEST_PATH, so it's logged. Feature states are polled, so the same
// failure is logged once, and again only after a read has worked in between.
let lastLoggedManifestFailure: string | null = null;

export function readManifest(manifestPath = getManifestPath()): Manifest | null {
  if (!existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Manifest;
    lastLoggedManifestFailure = null;
    return manifest;
  } catch (error) {
    const failure = `${manifestPath}: ${causeChain(error)}`;
    if (failure !== lastLoggedManifestFailure) {
      lastLoggedManifestFailure = failure;
      logger.warn(
        { err: error, path: manifestPath },
        "Feature manifest couldn't be read or parsed; treating it as absent",
      );
    }
    return null;
  }
}

// ── Startup recovery ────────────────────────────────────────────────────

function deleteDownloadingFiles(dir: string): void {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir, { withFileTypes: true, recursive: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".downloading")) {
      const fullPath = join(entry.parentPath ?? entry.path, entry.name);
      try {
        unlinkSync(fullPath);
        logger.info(`[feature-status] Deleted partial download: ${fullPath}`);
      } catch {
        // best-effort
      }
    }
  }
}

type InterruptedInstallRecoveryResult = "complete" | "deferred" | "directory-missing";

function recoverInterruptedInstallsWithResult(): InterruptedInstallRecoveryResult {
  if (!existsSync(AI_DIR)) {
    invalidateCache();
    return "directory-missing";
  }

  // A second API replica can start while the first is actively mutating this
  // shared volume. Never erase its lock, downloads, staging, or venv marker.
  if (!acquireInstallLock("__recovery__")) {
    logger.info("[feature-status] Another replica owns the install lease; recovery deferred");
    return "deferred";
  }

  let recoveryIncomplete = false;
  try {
    // 1. Delete partial downloads
    deleteDownloadingFiles(MODELS_DIR);

    // 2. Delete stale tmp file
    if (existsSync(INSTALLED_TMP_PATH)) {
      try {
        unlinkSync(INSTALLED_TMP_PATH);
        logger.info("[feature-status] Deleted stale installed.json.tmp");
      } catch {
        // best-effort
      }
    }

    // 3. Delete bootstrapping venv
    const bootstrappingDir = join(AI_DIR, "venv.bootstrapping");
    if (existsSync(bootstrappingDir)) {
      try {
        rmSync(bootstrappingDir, { recursive: true, force: true });
        logger.info("[feature-status] Deleted stale venv.bootstrapping/");
      } catch {
        // best-effort
      }
    }

    // 4. Heal a torn shared venv. If the venv-writing breadcrumb survived, an
    // install died while rewriting the shared site-packages, which can leave a
    // package half-replaced and break EVERY AI tool (not just the one installing).
    // Model weight files under MODELS_DIR are unaffected, so the safe, automatic
    // recovery is to reseed the venv from the image base and reset the install
    // ledger; the user reinstalls bundles from a known-good state. This is the
    // same repair as "Reset AI Environment", done automatically on next boot so a
    // crash-broken install self-heals instead of leaving mysteriously dead tools.
    if (existsSync(VENV_WRITING_MARKER)) {
      let consumeMarker = false;
      if (canReseedFromBakedBase()) {
        logger.warn(
          "[feature-status] An install was interrupted mid venv-write; reseeding the AI venv to a clean state and clearing installed bundles (reinstall to restore).",
        );
        try {
          execFileSync(RESEED_SCRIPT, {
            stdio: ["ignore", "ignore", "ignore", getInstallLockFdForChild()],
            timeout: 120_000,
          });
          writeInstalled({ bundles: {} });
          consumeMarker = true;
        } catch (err) {
          recoveryIncomplete = true;
          logger.error(
            { err },
            "[feature-status] Failed to reseed AI venv after interrupted install; retaining venv.writing for retry",
          );
        }
      } else {
        // Native installs and dev checkouts have no base venv to restore from.
        // Retrying cannot change that, and a retained breadcrumb re-runs this
        // every few seconds forever while holding back the rest of startup
        // recovery, so surface the risk once. Dropping the interrupted bundle
        // from the ledger turns its Install button into the repair instead of
        // reporting it installed against a venv that may be half-written. Only
        // a failed ledger write keeps the breadcrumb, like a failed unlink.
        const suspectBundleId = readVenvWritingBundleId();
        const subject = suspectBundleId ? `An install of "${suspectBundleId}"` : "An install";
        const advice = suspectBundleId
          ? `Reinstall "${suspectBundleId}" in Settings > AI Features.`
          : "Reinstall the affected bundle.";
        logger.warn(
          `[feature-status] ${subject} was interrupted mid venv-write and there is no base venv at ${BAKED_BASE_VENV} to restore from; the AI venv at ${sharedVenvPath()} may be inconsistent. ${advice}`,
        );
        try {
          if (suspectBundleId && suspectBundleId in readInstalled().bundles) {
            markUninstalled(suspectBundleId);
          }
          consumeMarker = true;
        } catch (err) {
          recoveryIncomplete = true;
          logger.error(
            { err, bundleId: suspectBundleId },
            "[feature-status] Could not drop the interrupted bundle from installed.json; retaining venv.writing for retry",
          );
        }
      }
      if (consumeMarker) {
        try {
          unlinkSync(VENV_WRITING_MARKER);
        } catch (error) {
          recoveryIncomplete = true;
          logger.error(
            { err: error },
            "[feature-status] AI venv recovery completed but venv.writing could not be cleared; retaining recovery retry",
          );
        }
      }
    }

    // 5. Verify installed bundles still have their model files
    const manifest = readManifest();
    if (manifest) {
      const data = readInstalled();
      for (const bundleId of Object.keys(data.bundles)) {
        const manifestBundle = manifest.bundles[bundleId];
        if (!manifestBundle) continue;

        for (const model of manifestBundle.models) {
          if (model.path) {
            const modelPath = join(MODELS_DIR, model.path);
            if (!existsSync(modelPath)) {
              logger.warn(
                `[feature-status] Bundle "${bundleId}" missing model file: ${model.path}`,
              );
              break;
            }
            if (model.minSize != null && model.minSize > 0) {
              try {
                const st = statSync(modelPath);
                if (st.size < model.minSize) {
                  logger.warn(
                    `[feature-status] Bundle "${bundleId}" model "${model.path}" is undersized (${st.size} < ${model.minSize})`,
                  );
                  break;
                }
              } catch {
                logger.warn(
                  `[feature-status] Bundle "${bundleId}" cannot stat model: ${model.path}`,
                );
                break;
              }
            }
          } else if (model.downloadFn === "rembg_session" && model.args?.[0]) {
            const filePath = join(MODELS_DIR, "rembg", `${model.args[0]}.onnx`);
            if (!existsSync(filePath)) {
              logger.warn(
                `[feature-status] Bundle "${bundleId}" missing rembg model: ${model.args[0]}`,
              );
              break;
            }
          } else if (model.downloadFn === "hf_snapshot" && model.args?.[1]) {
            const dirPath = join(MODELS_DIR, model.args[1]);
            if (!existsSync(dirPath)) {
              logger.warn(
                `[feature-status] Bundle "${bundleId}" missing model directory: ${model.args[1]}`,
              );
              break;
            }
          }
        }
      }
    }

    // 6. Delete upload/extraction staging abandoned without a live kernel
    // lease. A failed cleanup keeps startup recovery pending for a later retry.
    if (!cleanupInterruptedFeatureImports()) recoveryIncomplete = true;

    // 7. Delete staging-{bundleId}/ directories (incomplete extraction). A
    // failed removal keeps startup recovery pending and, like step 6, retries
    // on the next sweep rather than leaving the directory behind silently.
    let aiEntries: Dirent[] = [];
    try {
      aiEntries = readdirSync(AI_DIR, { withFileTypes: true });
    } catch (error) {
      // AI_DIR may be removed between the existence check and this read.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        recoveryIncomplete = true;
        warnImportSweepFailure(
          AI_DIR,
          `[feature-status] Cannot list ${AI_DIR} to sweep incomplete extractions`,
          error,
        );
      }
    }
    for (const entry of aiEntries) {
      if (!entry.isDirectory() || !entry.name.startsWith("staging-")) continue;
      const stagingPath = join(AI_DIR, entry.name);
      try {
        rmSync(stagingPath, { recursive: true, force: true });
        logger.info(`[feature-status] Deleted orphaned ${entry.name}/`);
        importSweepWarnings.delete(stagingPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          recoveryIncomplete = true;
          warnImportSweepFailure(
            stagingPath,
            `[feature-status] Cannot remove orphaned ${entry.name}/`,
            error,
          );
        }
      }
    }

    // 8. Clean up staging/ download directory (partial downloads, orphaned
    // tars). Each file gets its own try so one stuck unlink does not skip the
    // rest, and a failure keeps recovery pending for a later retry.
    const downloadStaging = join(AI_DIR, "staging");
    if (existsSync(downloadStaging)) {
      let files: string[] = [];
      try {
        files = readdirSync(downloadStaging);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          recoveryIncomplete = true;
          warnImportSweepFailure(
            downloadStaging,
            `[feature-status] Cannot list ${downloadStaging} to sweep stale downloads`,
            error,
          );
        }
      }
      for (const file of files) {
        if (!file.endsWith(".partial") && !file.endsWith(".meta") && !file.endsWith(".tar.gz")) {
          continue;
        }
        const filePath = join(downloadStaging, file);
        try {
          unlinkSync(filePath);
          logger.info(
            file.endsWith(".tar.gz")
              ? `[feature-status] Deleted orphaned archive: ${file}`
              : `[feature-status] Deleted stale download file: ${file}`,
          );
          importSweepWarnings.delete(filePath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            recoveryIncomplete = true;
            warnImportSweepFailure(
              filePath,
              `[feature-status] Cannot remove stale download file: ${file}`,
              error,
            );
          }
        }
      }
    }

    invalidateCache();
    return recoveryIncomplete ? "deferred" : "complete";
  } finally {
    releaseInstallLock();
  }
}

export function recoverInterruptedInstalls(): boolean {
  return recoverInterruptedInstallsWithResult() !== "deferred";
}

interface InterruptedInstallRecoveryOptions {
  retryMs?: number;
  /** Return false when post-recovery work lost a lease race and must be retried. */
  onRecovered?: () => boolean | undefined | Promise<boolean | undefined>;
}

const DEFAULT_RECOVERY_RETRY_MS = 5_000;
let interruptedInstallRecoveryTimer: NodeJS.Timeout | null = null;
let interruptedInstallRecoveryGeneration = 0;

/** Stop a pending startup-recovery retry (primarily for orderly shutdown/tests). */
export function stopInterruptedInstallRecovery(): void {
  interruptedInstallRecoveryGeneration += 1;
  if (interruptedInstallRecoveryTimer) clearTimeout(interruptedInstallRecoveryTimer);
  interruptedInstallRecoveryTimer = null;
}

/**
 * Run crash recovery now, retrying while another replica owns the shared
 * install lease. A one-shot attempt is insufficient: that owner can itself
 * crash later, leaving a torn venv and no surviving replica scheduled to heal
 * it. The timer is unref'd so recovery never keeps an otherwise-idle process
 * alive.
 */
export function startInterruptedInstallRecovery(
  options: InterruptedInstallRecoveryOptions = {},
): void {
  const retryMs = options.retryMs ?? DEFAULT_RECOVERY_RETRY_MS;
  if (!Number.isSafeInteger(retryMs) || retryMs < 1) {
    throw new Error("Interrupted-install recovery retry must be a positive integer");
  }
  stopInterruptedInstallRecovery();
  const generation = interruptedInstallRecoveryGeneration;

  const scheduleRetry = () => {
    if (generation !== interruptedInstallRecoveryGeneration) return;
    interruptedInstallRecoveryTimer = setTimeout(attempt, retryMs);
    interruptedInstallRecoveryTimer.unref();
  };

  const attempt = () => {
    if (generation !== interruptedInstallRecoveryGeneration) return;
    interruptedInstallRecoveryTimer = null;
    let recoveryResult: InterruptedInstallRecoveryResult = "deferred";
    try {
      recoveryResult = recoverInterruptedInstallsWithResult();
    } catch (error) {
      logger.warn(
        `[feature-status] Interrupted-install recovery failed; retrying: ${(error as Error).message}`,
      );
    }
    if (recoveryResult === "directory-missing") {
      // A fresh native checkout has no AI state to reconcile. Calling the
      // post-recovery hook here would immediately try to open install.flock in
      // a directory that intentionally does not exist. Poll silently until the
      // directory appears so a late mount or first AI write is still recovered.
      scheduleRetry();
      return;
    }
    if (recoveryResult === "complete") {
      if (!options.onRecovered) return;
      let postRecovery: boolean | undefined | Promise<boolean | undefined>;
      try {
        postRecovery = options.onRecovered();
      } catch (error) {
        logger.warn(
          `[feature-status] Post-recovery startup cleanup failed: ${(error as Error).message}`,
        );
        scheduleRetry();
        return;
      }
      void Promise.resolve(postRecovery)
        .then((completed) => {
          if (completed === false) scheduleRetry();
        })
        .catch((error) => {
          logger.warn(
            `[feature-status] Post-recovery startup cleanup failed: ${(error as Error).message}`,
          );
          scheduleRetry();
        });
      return;
    }
    scheduleRetry();
  };

  attempt();
}

// ── Feature states (composite view) ─────────────────────────────────────

export function verifyBundleModels(bundleId: string): string | null {
  const manifest = readManifest();
  if (!manifest) return null;

  const manifestBundle = manifest.bundles[bundleId];
  if (!manifestBundle) return null;

  for (const model of manifestBundle.models) {
    if (model.path) {
      const modelPath = join(MODELS_DIR, model.path);
      if (!existsSync(modelPath)) {
        return `Missing model file: ${model.path}`;
      }
      if (model.minSize != null && model.minSize > 0) {
        try {
          const st = statSync(modelPath);
          if (st.size < model.minSize) {
            return `Model "${model.path}" is undersized (${st.size} < ${model.minSize})`;
          }
        } catch {
          return `Cannot read model file: ${model.path}`;
        }
      }
    } else if (model.downloadFn === "rembg_session" && model.args?.[0]) {
      const filePath = join(MODELS_DIR, "rembg", `${model.args[0]}.onnx`);
      if (!existsSync(filePath)) {
        return `Missing rembg model: ${model.args[0]}`;
      }
    } else if (model.downloadFn === "hf_snapshot" && model.args?.[1]) {
      const dirPath = join(MODELS_DIR, model.args[1]);
      if (!existsSync(dirPath)) {
        return `Missing model directory: ${model.args[1]}`;
      }
    }
  }

  return null;
}

// Feature states are polled, so a memory read that keeps failing is logged once
// per distinct error, and again only after a read has worked in between (#1501).
let lastLoggedOcrMemoryFailure: string | null = null;

/** An error's message and its causes' messages, as one string to compare. */
function causeChain(error: unknown): string {
  const messages: string[] = [];
  for (let e: unknown = error, depth = 0; e !== undefined && depth < 5; depth++) {
    messages.push(e instanceof Error ? e.message : String(e));
    e = e instanceof Error ? e.cause : undefined;
  }
  return messages.join(": ");
}

/** Why this host can't run a bundle at all, or null when it can (#4680). */
export type BundleHostUnsupportedReason = "cpu-no-avx";

export function getBundleHostUnsupportedReason(
  bundleId: string,
  manifest: Manifest | null = readManifest(),
): BundleHostUnsupportedReason | null {
  if (manifest?.bundles[bundleId]?.requiresAvx && hostLacksAvx()) return "cpu-no-avx";
  return null;
}

export function isBundlePendingPublication(
  bundleId: string,
  manifest: Manifest | null = readManifest(),
): boolean {
  return manifest?.bundles[bundleId]?.pendingPublication === true;
}

/**
 * Per-tool unavailability reasons for tools whose host can never satisfy their
 * runtime gate (e.g. a CPU-only container capped below HR matting's memory
 * floor), keyed by toolId (#4808).
 */
export function getToolUnavailableReasons(): Record<string, ToolUnavailableInfo> {
  const reasons: Record<string, ToolUnavailableInfo> = {};
  if (!gpuMayBeAvailable("onnx")) {
    const limitBytes = containerMemoryLimitBytes();
    if (limitBytes !== null && limitBytes < HR_MATTING_CPU_ESTIMATE_BYTES) {
      reasons["transparency-fixer"] = {
        reason: "insufficient-memory",
        requiredMemoryBytes: HR_MATTING_CPU_ESTIMATE_BYTES,
        limitBytes,
      };
    }
  }
  return reasons;
}

export function getFeatureStates(): FeatureBundleState[] {
  const installed = readInstalled();
  const lock = getInstallingBundle();
  const manifest = readManifest();
  const arch = bundleArchKey();
  const queuedIds = new Set(getQueuedBundleIds());
  const ocrCapability = getOcrRuntimeCapability({ aiDataDir: AI_DIR });
  const selectedOcrTarget = ocrCapability.available
    ? ocrCapability.descriptor.artifact.target
    : selectOcrRuntimeTarget();
  const selectedOcrEstimate = selectedOcrTarget
    ? manifest?.bundles.ocr?.targets?.[selectedOcrTarget]
    : undefined;
  const requiredOcrMemoryBytes =
    selectedOcrEstimate?.minimumMemoryBytes && selectedOcrEstimate.minimumMemoryBytes > 0
      ? selectedOcrEstimate.minimumMemoryBytes
      : null;
  let effectiveOcrMemoryBytes: number | null = null;
  let ocrMemoryCapacityUnknown = false;
  if (selectedOcrTarget) {
    try {
      effectiveOcrMemoryBytes = getOcrRuntimeEffectiveMemoryBytes();
      lastLoggedOcrMemoryFailure = null;
    } catch (error) {
      ocrMemoryCapacityUnknown = true;
      // The UI only says the limit couldn't be determined; the log says why.
      // Only for a missing runtime, the one case where this read decides what
      // the UI shows: an installed runtime's own check has already logged it.
      const failure = causeChain(error);
      const runtimeMissing =
        !ocrCapability.available && ocrCapability.reason === "descriptor-missing";
      if (runtimeMissing && failure !== lastLoggedOcrMemoryFailure) {
        lastLoggedOcrMemoryFailure = failure;
        logger.warn(
          { err: error },
          "[ocr-runtime] Accurate OCR can't be offered: this container's memory limit couldn't be read",
        );
      }
    }
  }
  const ocrMemoryCompatible =
    !ocrMemoryCapacityUnknown &&
    (requiredOcrMemoryBytes === null ||
      effectiveOcrMemoryBytes === null ||
      effectiveOcrMemoryBytes >= requiredOcrMemoryBytes);
  const ocrUnavailableReason =
    !ocrCapability.available &&
    ocrCapability.reason === "descriptor-missing" &&
    ocrMemoryCapacityUnknown
      ? "memory-capacity-unknown"
      : !ocrCapability.available &&
          ocrCapability.reason === "descriptor-missing" &&
          !ocrMemoryCompatible
        ? "insufficient-memory"
        : ocrCapability.available
          ? null
          : ocrCapability.reason;
  const ocrInsufficientMemoryError =
    ocrUnavailableReason === "insufficient-memory" &&
    requiredOcrMemoryBytes !== null &&
    effectiveOcrMemoryBytes !== null
      ? `Accurate OCR requires ${requiredOcrMemoryBytes / 1024 ** 3} GiB configured memory, but this container has ${effectiveOcrMemoryBytes / 1024 ** 3} GiB; Fast OCR remains available`
      : null;

  // A runtime that cannot run here still occupies the data volume, and a
  // serving worker replaces this host's compatibility verdict below, so both
  // facts are reported apart from it (#6522).
  const ocrLocalInstallPresent =
    ocrCapability.available || hasActiveOcrRuntimeDescriptor({ aiDataDir: AI_DIR });
  let ocrTrustStoreUnusable = false;
  try {
    loadOcrRuntimeTrustKeys(process.env.SNAPOTTER_OCR_RUNTIME_TRUST_STORE || undefined);
  } catch {
    // The install route reports why; this only decides whether Repair is offered.
    ocrTrustStoreUnusable = true;
  }
  // The first three mirror getOcrInstallPreflightError(). The last two are a
  // runtime's own verdict on this host, which a reinstall would not change.
  const ocrLocalInstallBlocked =
    !selectedOcrTarget ||
    (requiredOcrMemoryBytes !== null && !ocrMemoryCompatible) ||
    ocrTrustStoreUnusable ||
    ocrUnavailableReason === "insufficient-memory" ||
    ocrUnavailableReason === "memory-capacity-unknown";

  const remoteCaps = safeGetRemoteAiCapabilities();
  const remoteBundles = remoteCaps?.reachable ? remoteCaps.bundles : null;
  const remoteOcrRuntime = safeGetRemoteOcrRuntime();
  // Read once, so the OCR error and the tiers offered below cannot disagree.
  const ocrGateReason = getFeatureGateReason("ocr");
  // A runtime installed here that the remote gate refuses must not offer its
  // tiers: ingress and the dispatcher turn those jobs away.
  const ocrQualitiesHere =
    ocrCapability.available && ocrGateReason === null ? ocrCapability.qualities : [];
  const remoteOcrUnavailable =
    remoteCaps?.reachable && !remoteOcrRuntime ? remoteCaps.ocrRuntimeUnavailable : undefined;

  return Object.values(FEATURE_BUNDLES).map((bundle) => {
    // The legacy ledger is authoritative for legacy bundles only. OCR v3 is
    // installed precisely when its canonical active descriptor resolves to a
    // compatible, healthy generation; an old Paddle entry must not unlock it.
    const installedBundle = bundle.id === "ocr" ? undefined : installed.bundles[bundle.id];
    const remoteBundle =
      bundle.id === "ocr" || LOCAL_ONLY_BUNDLES.has(bundle.id) || !remoteBundles
        ? undefined
        : remoteBundles[bundle.id];
    let status: FeatureStatus = "not_installed";
    let error: string | null = null;
    let progress: FeatureInstallProgress | null = null;
    // Set whenever the worker has a usable runtime, matching readOcrCapability()
    // (#6481), even when a local install is queued or errored, so the version
    // and tiers describe the runtime jobs actually use.
    const remoteOcr = bundle.id === "ocr" ? remoteOcrRuntime : undefined;
    // Gate token when the worker refusal is why the feature cannot run (#6482).
    let remoteGateReason:
      | "remote-bundle-missing"
      | "remote-unauthorized"
      | "remote-unreachable"
      | null = null;

    const installError = installErrors.get(bundle.id) ?? null;
    if (lock && lock.bundleId === bundle.id) {
      status = "installing";
      if (currentProgress && currentProgress.bundleId === bundle.id) {
        progress = currentProgress.progress;
      }
      if (installError) {
        status = "error";
        error = installError;
      }
    } else if (bundle.id === "ocr") {
      if (queuedIds.has(bundle.id)) {
        status = "queued";
      } else if (installError) {
        status = "error";
        error = installError;
      } else if (remoteOcr || ocrCapability.available) {
        status = "installed";
      } else if (ocrCapability.status !== "missing") {
        status = "error";
        error =
          ocrCapability.reason === "descriptor-invalid"
            ? "OCR runtime descriptor is invalid"
            : ocrCapability.reason === "insufficient-memory" && ocrInsufficientMemoryError
              ? ocrInsufficientMemoryError
              : ocrCapability.reason === "memory-capacity-unknown"
                ? "Accurate OCR cannot safely determine this container's memory limit; Fast OCR remains available"
                : ocrCapability.reason === "artifact-incompatible"
                  ? "OCR runtime artifact is incompatible with this host or SnapOtter version"
                  : "OCR accurate runtime is not supported on this host";
      } else if (ocrInsufficientMemoryError) {
        error = ocrInsufficientMemoryError;
      } else if (ocrUnavailableReason === "memory-capacity-unknown") {
        error =
          "Accurate OCR cannot safely determine this container's memory limit; Fast OCR remains available";
      }
    } else if (installedBundle) {
      // Verify model files exist and are properly sized
      const modelError = verifyBundleModels(bundle.id);
      if (modelError) {
        status = "error";
        error = modelError;
      } else {
        status = "installed";
      }
    } else if (queuedIds.has(bundle.id)) {
      // Waiting behind the active install in the server-side queue.
      status = "queued";
    } else if (installError) {
      status = "error";
      error = installError;
    } else if (remoteBundle) {
      status = "installed";
    }

    const gateReason = bundle.id === "ocr" ? ocrGateReason : getFeatureGateReason(bundle.id);
    // A worker that is down or lacks the bundle (with fallback off) is why
    // this bundle cannot run, even when it is installed on this host. An
    // installed bundle that still cannot run reports error so callers do not
    // treat the tool as available.
    if (!error && (status === "not_installed" || status === "installed")) {
      const remoteError = remoteFeatureStateError(bundle.id, gateReason);
      if (remoteError) {
        error = remoteError;
        if (status === "installed") status = "error";
        if (
          gateReason === "remote-bundle-missing" ||
          gateReason === "remote-unauthorized" ||
          gateReason === "remote-unreachable"
        ) {
          // An uninstalled local bundle can still be installed to serve a
          // worker outage when fallback is on, so the outage must not hide it.
          // A rejected token blocks every AI job here, so a local install
          // never clears it.
          const localInstallWouldHelp =
            gateReason === "remote-unreachable" &&
            !isLocalFeatureInstalled(bundle.id) &&
            safeGetRemoteAiFallback() !== "none";
          if (!localInstallWouldHelp) remoteGateReason = gateReason;
        }
      }
    } else if (
      error &&
      (gateReason === "remote-unauthorized" ||
        gateReason === "remote-bundle-missing" ||
        (gateReason === "remote-unreachable" && safeGetRemoteAiFallback() === "none"))
    ) {
      // No retry or repair on this host clears a rejected token, or a worker
      // refusal while this host may never run AI jobs (fallback off), so it is
      // reported beside the local fault, whose text stays in `error` (#6526,
      // #6540).
      remoteGateReason = gateReason;
    }

    const manifestBundle = manifest?.bundles[bundle.id];
    const archives = manifestBundle?.archives;
    const archive =
      bundle.id === "ocr"
        ? ((selectedOcrTarget ? archives?.[selectedOcrTarget] : undefined) ?? archives?.[arch])
        : archives?.[arch];
    const targetEstimate =
      bundle.id === "ocr" && selectedOcrTarget
        ? manifestBundle?.targets?.[selectedOcrTarget]
        : undefined;
    const downloadBytes =
      archive?.compressedSize && archive.compressedSize > 0
        ? archive.compressedSize
        : targetEstimate?.compressedSizeEstimate && targetEstimate.compressedSizeEstimate > 0
          ? targetEstimate.compressedSizeEstimate
          : null;
    const installedBytes =
      archive?.extractedSize && archive.extractedSize > 0
        ? archive.extractedSize
        : targetEstimate?.extractedSizeEstimate && targetEstimate.extractedSizeEstimate > 0
          ? targetEstimate.extractedSizeEstimate
          : null;

    const localOcrVersion = ocrCapability.available
      ? (sanitizeFeatureVersion(ocrCapability.descriptor.artifact.version) ?? null)
      : null;
    const localBundleVersion = sanitizeFeatureVersion(installedBundle?.version) ?? null;
    const remoteOcrVersion = sanitizeFeatureVersion(remoteOcr?.artifactVersion) ?? null;
    const remoteBundleVersion = sanitizeFeatureVersion(remoteBundle?.version) ?? null;
    const localInstalledVersion = bundle.id === "ocr" ? localOcrVersion : localBundleVersion;
    const localInstallPresent =
      bundle.id === "ocr" ? ocrLocalInstallPresent : installedBundle !== undefined;
    const localHostUnsupportedReason = getBundleHostUnsupportedReason(bundle.id, manifest);
    const localInstallBlocked =
      localHostUnsupportedReason !== null || (bundle.id === "ocr" && ocrLocalInstallBlocked);
    const remoteInstalled =
      bundle.id === "ocr" ? remoteOcr !== undefined : remoteBundle !== undefined;
    const remoteInstalledVersion = bundle.id === "ocr" ? remoteOcrVersion : remoteBundleVersion;

    const baseState: FeatureBundleState = {
      id: bundle.id,
      name: bundle.name,
      description: bundle.description,
      status,
      installedVersion:
        bundle.id === "ocr"
          ? (remoteOcrVersion ?? localOcrVersion)
          : (localBundleVersion ?? (remoteBundle ? (remoteBundleVersion ?? "remote") : null)),
      localInstalledVersion,
      localInstallPresent,
      localInstallBlocked,
      remoteInstalled,
      remoteInstalledVersion,
      estimatedSize: bundle.estimatedSize,
      ...(manifestBundle?.pendingPublication === true ? { pendingPublication: true } : {}),
      downloadBytes,
      installedBytes,
      enablesTools: bundle.enablesTools,
      progress,
      error,
      ...(remoteGateReason ? { compatibilityReason: remoteGateReason } : {}),
    };

    // A rejected token is put right on the worker's side whatever this host
    // can run, so it outranks the host's own reasons below (#6526).
    const tokenRejected = remoteGateReason === "remote-unauthorized";
    const hostUnsupportedReason = remoteBundle || remoteOcr ? null : localHostUnsupportedReason;
    const hostUnsupported = hostUnsupportedReason
      ? {
          compatibility: "incompatible" as const,
          compatibilityReason: tokenRejected ? remoteGateReason : hostUnsupportedReason,
        }
      : {};

    if (bundle.id !== "ocr") return { ...baseState, ...hostUnsupported };

    // This host's memory, target and missing pack stop mattering once the
    // worker runs the job; they are still reported for the local install.
    if (remoteOcr) {
      return {
        ...baseState,
        compatibility: "compatible",
        compatibilityReason: null,
        selectedTarget: selectedOcrTarget,
        missingDownloadBytes: 0,
        healthyGeneration: remoteOcr.generation,
        availableQualities: ["fast", ...remoteOcr.qualities],
        requiredMemoryBytes: requiredOcrMemoryBytes,
        effectiveMemoryBytes: effectiveOcrMemoryBytes,
      };
    }

    const localCompatibility = !ocrCapability.available
      ? ocrCapability.status === "invalid"
        ? "invalid"
        : ocrUnavailableReason === "unsupported-host" ||
            ocrUnavailableReason === "insufficient-memory" ||
            ocrUnavailableReason === "memory-capacity-unknown" ||
            !selectedOcrTarget
          ? "incompatible"
          : "compatible"
      : "compatible";
    // A reachable worker whose OCR runtime this build can't use explains a
    // missing local install better than this host's own missing-pack reason.
    const remoteOcrIncompatible = !ocrCapability.available && remoteOcrUnavailable;
    const compatibility = remoteOcrIncompatible ? "incompatible" : localCompatibility;

    return {
      ...baseState,
      compatibility,
      // With fallback off this host never runs an OCR job, so a worker outage
      // outranks this host's own verdict while `error` keeps the local text
      // (#6549). A reachable worker's unusable runtime keeps its own reason.
      compatibilityReason:
        remoteGateReason &&
        (tokenRejected ||
          localCompatibility === "compatible" ||
          (!remoteOcrIncompatible && safeGetRemoteAiFallback() === "none"))
          ? remoteGateReason
          : remoteOcrIncompatible
            ? remoteOcrIncompatible.reason
            : ocrUnavailableReason,
      selectedTarget: selectedOcrTarget,
      missingDownloadBytes:
        compatibility !== "compatible" ? null : ocrCapability.available ? 0 : downloadBytes,
      healthyGeneration: ocrCapability.available ? ocrCapability.descriptor.generation : null,
      availableQualities: ["fast", ...ocrQualitiesHere],
      requiredMemoryBytes: requiredOcrMemoryBytes,
      effectiveMemoryBytes: effectiveOcrMemoryBytes,
      ...hostUnsupported,
    };
  });
}

// ── Offline bundle import ──────────────────────────────────────────────
//
// Archive format (v1):
//   Gzipped tar containing:
//     bundle.json  - { bundleId, version, models: string[] }
//     models/...   - files mirroring MODELS_DIR layout
//
// v1 validates bundleId against the manifest but does NOT verify per-file
// checksums. Transport integrity is the operator's responsibility; a
// checksum manifest is a phase-3 candidate.
//
// Security: symlink/hardlink and other non-file entry types are rejected
// during extraction. Only "File" and "Directory" entries are permitted.

interface BundleDescriptor {
  bundleId: string;
  version: string;
  models: string[];
}

const IMPORT_MAX_BYTES = 20 * 1024 * 1024 * 1024; // 20 GB cumulative
// Matches the installer's own cap (max_entries in
// packages/ai/python/install_runtime.py) so any bundle that installs online
// also imports offline. OCR ships thousands of small files and blew the old
// 10k cap while staying well under the installer's, so the same bundle
// installed via the app but failed a manual import (#719). The 20 GB byte cap
// and the entry-type/traversal guards remain the real DoS backstops.
const IMPORT_MAX_ENTRIES = 100_000;

export async function importBundleArchive(
  stream: Readable,
  options: { installLockFd?: number } = {},
): Promise<{ bundleId: string; version: string; models: string[] }> {
  const stagingId = `import-${randomUUID()}`;
  const stagingDir = join(AI_DIR, stagingId);
  const ownsInstallLock = options.installLockFd === undefined;
  let acquiredInstallLock = false;
  let installLockFd = options.installLockFd ?? -1;

  try {
    if (ownsInstallLock) {
      if (!acquireInstallLock("__import__")) {
        throw new ImportLockError("Another install or import is already in progress");
      }
      acquiredInstallLock = true;
      installLockFd = getInstallLockFdForChild();
    } else {
      if (!Number.isSafeInteger(installLockFd) || installLockFd < 0) {
        throw new ImportLockError("A valid inherited AI install lock descriptor is required");
      }
      try {
        const lockInfo = fstatSync(installLockFd);
        if (!lockInfo.isFile()) {
          throw new ImportLockError("Inherited AI install lock descriptor is not a regular file");
        }
      } catch (error) {
        if (error instanceof ImportLockError) throw error;
        throw new ImportLockError(
          `Inherited AI install lock descriptor is not open: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    mkdirSync(stagingDir, { recursive: true, mode: 0o2770 });
    chmodSync(stagingDir, 0o2770);

    // Extract with safety guards
    let cumulativeBytes = 0;
    let entryCount = 0;

    // tar 8 reads a Readable as an async iterable. A filter that throws
    // rejects extract() and stops the archive at the first bad entry.
    await tar
      .extract({
        input: stream,
        cwd: stagingDir,
        strip: 0,
        filter: (entryPath, entry) => {
          // Reject non-file entry types (symlinks, hardlinks, devices, FIFOs, etc.)
          if ("type" in entry && entry.type !== "File" && entry.type !== "Directory") {
            throw new ImportValidationError(`Unsupported entry type ${entry.type}: ${entryPath}`);
          }
          // Reject absolute paths and path traversal
          if (entryPath.startsWith("/") || entryPath.split("/").includes("..")) {
            throw new ImportValidationError(`Blocked unsafe archive entry: ${entryPath}`);
          }
          entryCount++;
          if (entryCount > IMPORT_MAX_ENTRIES) {
            throw new ImportValidationError(`Archive exceeds ${IMPORT_MAX_ENTRIES} entry limit`);
          }
          // Track cumulative size from tar headers (avoids consuming
          // entry data which would prevent extraction to disk)
          const entrySize = "size" in entry ? (entry.size as number) : 0;
          cumulativeBytes += entrySize;
          if (cumulativeBytes > IMPORT_MAX_BYTES) {
            throw new ImportValidationError("Archive exceeds 20 GB cumulative size limit");
          }
          return true;
        },
      })
      .catch((err: unknown) => {
        // Malformed uploads (non-gzip data, corrupt/truncated gzip, garbage
        // tar) surface as ZlibError or tar parse errors here. Map them to a
        // 400-able validation error instead of letting them escape as a 500
        // (Sentry NODE-1Z). Fatal node-tar parse errors always carry tarCode
        // (TAR_ABORT, TAR_BAD_ARCHIVE); recoverable ones stay warnings.
        if (err instanceof ImportValidationError) throw err;
        const name = (err as Error | null)?.name ?? "";
        const msg = String((err as Error | null)?.message ?? "");
        const tarCode = (err as { tarCode?: unknown } | null)?.tarCode;
        if (
          name === "ZlibError" ||
          typeof tarCode === "string" ||
          /unexpected end of (file|data)|invalid tar|incorrect header check|zlib/i.test(msg)
        ) {
          throw new ImportValidationError("Not a valid bundle archive");
        }
        throw err;
      });

    // Read and validate bundle.json
    const bundlePath = join(stagingDir, "bundle.json");
    if (!existsSync(bundlePath)) {
      throw new ImportValidationError("Archive is missing bundle.json at root");
    }

    let descriptor: BundleDescriptor;
    try {
      descriptor = JSON.parse(readFileSync(bundlePath, "utf-8")) as BundleDescriptor;
    } catch {
      throw new ImportValidationError("bundle.json is not valid JSON");
    }

    if (!descriptor.bundleId || typeof descriptor.bundleId !== "string") {
      throw new ImportValidationError("bundle.json: bundleId must be a non-empty string");
    }
    if (!descriptor.version || typeof descriptor.version !== "string") {
      throw new ImportValidationError("bundle.json: version must be a non-empty string");
    }
    if (
      !Array.isArray(descriptor.models) ||
      !descriptor.models.every((m) => typeof m === "string")
    ) {
      throw new ImportValidationError("bundle.json: models must be an array of strings");
    }

    // Validate individual model paths against traversal
    for (const model of descriptor.models) {
      if (!model || model.includes("..") || model.startsWith("/") || model.includes("\\")) {
        throw new ImportValidationError(`bundle.json: invalid model path "${model}"`);
      }
    }

    // Validate bundleId against the manifest
    const manifest = readManifest();
    if (!manifest) {
      throw new ImportValidationError("Feature manifest not found; cannot validate bundle");
    }
    if (!manifest.bundles[descriptor.bundleId]) {
      throw new ImportValidationError(
        `Unknown bundleId "${descriptor.bundleId}"; not in feature manifest`,
      );
    }
    if (descriptor.bundleId === "ocr") {
      throw new ImportValidationError(
        "Legacy OCR bundle archives are no longer supported. Import the signed OCR v3 index and matching runtime archive instead.",
      );
    }
    // Same refusal as the install routes (#4724): an imported bundle that
    // can't run here would only fail at its first job.
    const hostUnsupportedReason = getBundleHostUnsupportedReason(descriptor.bundleId, manifest);
    if (hostUnsupportedReason) {
      throw new ImportHostUnsupportedError(descriptor.bundleId, hostUnsupportedReason);
    }

    // Resolve where site-packages and fixup wheels must land before moving
    // anything: a rejected import must not leave models or site-packages
    // half-applied on disk (#1139, #1237).
    const stagingSitePackages = join(stagingDir, "site-packages");
    const stagingFixups = join(stagingDir, "fixups");
    const stagingModels = join(stagingDir, "models");
    const hasSitePackages = assertOptionalDirectory(stagingSitePackages, "site-packages");
    const hasFixupsDir = assertOptionalDirectory(stagingFixups, "fixups");
    const hasModels = assertOptionalDirectory(stagingModels, "models");
    const fixupWheels = hasFixupsDir
      ? readdirSync(stagingFixups)
          .filter((f) => f.endsWith(".whl") && !f.startsWith("."))
          .sort()
      : [];
    const hasFixups = fixupWheels.length > 0;
    const touchesVenv = hasSitePackages || hasFixups;
    const venvPath = sharedVenvPath();
    const sitePackagesDir = touchesVenv ? resolveVenvSitePackages(venvPath) : "";
    const venvPython = join(venvPath, "bin", "python3");

    // Everything below rewrites files running AI jobs load (site-packages,
    // fixup wheels, model weights), so it waits for those jobs and holds new
    // ones off until the import and any rollback are done, like an install's
    // venv write (#4615). Extraction above runs alongside jobs.
    const releaseVenv = await acquireVenvLock();
    const venvRollbackActions: Array<() => void> = [];
    const modelsRollbackActions: Array<() => void> = [];
    const installedFixupPackages: string[] = [];
    let venvTornDuringMove = false;
    try {
      // Move site-packages/* into venv site-packages
      if (hasSitePackages && sitePackagesDir) {
        markVenvWriting(descriptor.bundleId);
        try {
          const spRollback = moveTreeWithRollback(
            stagingSitePackages,
            sitePackagesDir,
            join(stagingDir, ".rollback-site-packages"),
          );
          venvRollbackActions.push(spRollback);
        } catch (moveErr) {
          if ((moveErr as { rollbackError?: Error })?.rollbackError) {
            venvTornDuringMove = true;
          }
          throw moveErr;
        }
        clearVenvWriting();
      }

      // Apply fixups (NCCL wheel) if present
      if (hasFixups) {
        for (const wheel of fixupWheels) {
          const pkgName = wheel.split("-")[0];
          if (!pkgName || !/^[A-Za-z0-9][A-Za-z0-9._]*$/.test(pkgName)) {
            throw new ImportValidationError(
              `Invalid fixup wheel filename "${wheel}": package name is malformed.`,
            );
          }
        }
        markVenvWriting(descriptor.bundleId);
        for (const wheel of fixupWheels) {
          const pkgName = wheel.split("-")[0];
          const wasPresent =
            Boolean(sitePackagesDir) && isDistributionInstalled(sitePackagesDir, pkgName);
          try {
            installFixupWheel(venvPython, stagingFixups, wheel, pkgName, installLockFd);
            if (!wasPresent) {
              installedFixupPackages.push(pkgName);
            }
          } catch (fixupErr) {
            if (
              !wasPresent &&
              sitePackagesDir &&
              isDistributionInstalled(sitePackagesDir, pkgName)
            ) {
              installedFixupPackages.push(pkgName);
            }
            throw fixupErr;
          }
        }
        clearVenvWriting();
      }

      // Verify the bundle's Python modules actually import in the venv before
      // placing models or recording the install (#1237).
      if (touchesVenv && process.env.SNAPOTTER_SKIP_INSTALL_SMOKE !== "1") {
        const manifestBundle = manifest.bundles[descriptor.bundleId];
        const smokeImports =
          manifestBundle?.smokeImports ?? FEATURE_BUNDLES[descriptor.bundleId]?.smokeImports ?? [];
        verifyBundleSmokeImports(venvPath, descriptor.bundleId, smokeImports);
      }

      // Move models/* into MODELS_DIR only after Python package installation
      // and smoke verification succeed.
      if (hasModels) {
        mkdirSync(MODELS_DIR, { recursive: true });
        const modelsRollback = moveTreeWithRollback(
          stagingModels,
          MODELS_DIR,
          join(stagingDir, ".rollback-models"),
        );
        modelsRollbackActions.push(modelsRollback);
      }
    } catch (err) {
      const rollbackErrors: string[] = [];
      const partialRollbackErr = (err as { rollbackError?: Error })?.rollbackError;
      if (partialRollbackErr) {
        rollbackErrors.push(partialRollbackErr.message);
      }
      let venvRollbackFailed = venvTornDuringMove;
      const hasVenvRollbackWork =
        installedFixupPackages.length > 0 || venvRollbackActions.length > 0;
      if (hasVenvRollbackWork) {
        try {
          markVenvWriting(descriptor.bundleId);
        } catch (markErr) {
          venvRollbackFailed = true;
          logger.error(
            { err: markErr, bundleId: descriptor.bundleId },
            "[feature-status] Failed to record venv.writing before offline import rollback",
          );
          rollbackErrors.push(
            `could not record venv.writing (${markErr instanceof Error ? markErr.message : String(markErr)})`,
          );
        }
      }
      if (installedFixupPackages.length > 0) {
        try {
          const uninst = spawnSync(
            venvPython,
            ["-m", "pip", "uninstall", "-y", ...installedFixupPackages],
            {
              stdio: ["ignore", "pipe", "pipe", installLockFd],
              timeout: 30_000,
              encoding: "utf-8",
              env: buildOfflineInstallerEnv(),
            },
          );
          if (uninst.error || uninst.status !== 0) {
            venvRollbackFailed = true;
            const detail =
              uninst.stderr?.trim() ||
              uninst.stdout?.trim() ||
              uninst.error?.message ||
              describeSpawnExit("pip uninstall", uninst);
            logger.error(
              {
                err: uninst.error,
                bundleId: descriptor.bundleId,
                packages: installedFixupPackages,
                detail,
              },
              "[feature-status] Failed to roll back fixup wheels after failed offline import",
            );
            rollbackErrors.push(`fixup wheel rollback failed (${detail})`);
          }
        } catch (uninstErr) {
          venvRollbackFailed = true;
          logger.error(
            {
              err: uninstErr,
              bundleId: descriptor.bundleId,
              packages: installedFixupPackages,
            },
            "[feature-status] Failed to spawn pip uninstall during offline import rollback",
          );
          rollbackErrors.push(
            `fixup wheel rollback failed (${uninstErr instanceof Error ? uninstErr.message : String(uninstErr)})`,
          );
        }
      }
      for (let i = venvRollbackActions.length - 1; i >= 0; i--) {
        try {
          venvRollbackActions[i]();
        } catch (rbErr) {
          venvRollbackFailed = true;
          logger.error(
            { err: rbErr, bundleId: descriptor.bundleId },
            "[feature-status] Failed to roll back files after failed offline import",
          );
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : String(rbErr));
        }
      }
      if (touchesVenv && !venvRollbackFailed) {
        try {
          clearVenvWriting();
        } catch (clearErr) {
          logger.error(
            { err: clearErr, bundleId: descriptor.bundleId },
            "[feature-status] Failed to clear venv.writing after offline import rollback",
          );
          rollbackErrors.push(
            `could not clear venv.writing (${clearErr instanceof Error ? clearErr.message : String(clearErr)})`,
          );
        }
      }
      for (let i = modelsRollbackActions.length - 1; i >= 0; i--) {
        try {
          modelsRollbackActions[i]();
        } catch (rbErr) {
          logger.error(
            { err: rbErr, bundleId: descriptor.bundleId },
            "[feature-status] Failed to roll back files after failed offline import",
          );
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : String(rbErr));
        }
      }
      if (rollbackErrors.length > 0 && err instanceof Error) {
        err.message = `${err.message} (rollback warnings: ${rollbackErrors.join("; ")})`;
      }
      throw err;
    } finally {
      releaseVenv();
    }

    markInstalled(descriptor.bundleId, descriptor.version, descriptor.models);

    return {
      bundleId: descriptor.bundleId,
      version: descriptor.version,
      models: descriptor.models,
    };
  } finally {
    // Clean up staging dir (best-effort)
    try {
      rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // staging cleanup is best-effort
    }
    if (acquiredInstallLock) releaseInstallLock();
  }
}

/**
 * Last-resort text for a spawnSync child that failed without printing
 * anything. A killed child reports `status: null` with the signal set, and an
 * OOM kill arrives as SIGKILL, so name the signal instead of "status null"
 * (#4975). Returns a clause with no final period because callers embed it in
 * parentheses. Timeouts set `result.error`, which callers check first.
 */
function describeSpawnExit(
  label: string,
  result: { status: number | null; signal: NodeJS.Signals | null },
): string {
  if (result.signal === "SIGKILL") {
    return `${label} was killed by SIGKILL, most likely out of memory; raise the container's memory limit (mem_limit in docker-compose.yml)`;
  }
  if (result.signal) return `${label} was stopped by signal ${result.signal}`;
  return `${label} exited with status ${String(result.status)}`;
}

/**
 * Resolve a venv's site-packages directory through its own interpreter
 * (mirrors the `sysconfig.get_paths()["purelib"]` resolution docker/Dockerfile
 * uses to build the base venv), rather than guessing from directory layout.
 * Throws ImportValidationError, carrying the interpreter's own stderr, when
 * the venv has no usable interpreter to ask; spawnSync reports a missing
 * binary as `result.error` rather than throwing, so that failure is caught
 * here instead of surfacing raw.
 *
 * Also refuses a resolved path outside venvPath. A directory whose
 * `bin/python3` is a symlink to the system interpreter, or a venv missing
 * its `pyvenv.cfg`, answers with the SYSTEM site-packages; treating that as
 * a valid destination would move a bundle's packages into the host Python
 * instead of just failing to place them (#1139's regression risk, not its
 * original bug).
 */
function resolveVenvSitePackages(venvPath: string): string {
  const result = spawnSync(
    join(venvPath, "bin", "python3"),
    ["-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
      encoding: "utf-8",
      env: buildOfflineInstallerEnv(),
    },
  );
  if (result.error || result.status !== 0 || !result.stdout?.trim()) {
    const detail =
      result.error?.message || result.stderr?.trim() || describeSpawnExit("python3", result);
    throw new ImportValidationError(
      `The AI environment's Python interpreter at ${venvPath} could not be queried (${detail}). Recreate the AI environment and retry.`,
    );
  }
  // Take the last non-empty line: a .pth file or import-time shim can print
  // warnings to stdout ahead of the path sysconfig actually printed.
  const lines = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const sitePackagesDir = resolve(lines[lines.length - 1] ?? "");
  // realpathSync, not resolve: venvPath came in from config, but the
  // interpreter's own reported prefix is already canonicalized by the OS
  // (e.g. macOS resolves /var to /private/var), so comparing against the
  // literal, symlink-carrying venvPath false-flags every legitimate venv
  // that happens to sit under such a path. venvPath is proven to exist by
  // the spawn above (its bin/python3 just ran), so this cannot throw here.
  const resolvedVenvPath = realpathSync(venvPath);
  if (sitePackagesDir !== resolvedVenvPath && !sitePackagesDir.startsWith(resolvedVenvPath + sep)) {
    throw new ImportValidationError(
      `The AI environment's Python interpreter at ${venvPath} reports a site-packages directory (${sitePackagesDir}) outside the environment itself. Recreate the AI environment and retry.`,
    );
  }
  if (!existsSync(sitePackagesDir)) {
    throw new ImportValidationError(
      `The AI environment at ${venvPath} has no site-packages directory at ${sitePackagesDir}. Recreate the AI environment and retry.`,
    );
  }
  return sitePackagesDir;
}

function assertOptionalDirectory(path: string, entryName: string): boolean {
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  if (!info.isDirectory()) {
    throw new ImportValidationError(`Archive entry "${entryName}" must be a directory.`);
  }
  return true;
}

function isDistributionInstalled(sitePackagesDir: string, pkgName: string): boolean {
  const normalizedPkg = pkgName.toLowerCase().replace(/[-_.]+/g, "_");
  try {
    return readdirSync(sitePackagesDir).some((name) => {
      if (!name.endsWith(".dist-info")) return false;
      const distName = name.slice(0, -".dist-info".length).split("-")[0] ?? "";
      return distName.toLowerCase().replace(/[-_.]+/g, "_") === normalizedPkg;
    });
  } catch {
    return false;
  }
}

function throwStorageOrValidationError(message: string, detail: string, error?: Error): never {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (
    code === "ENOSPC" ||
    code === "EDQUOT" ||
    /no space left on device|disk quota exceeded|insufficient (disk|storage) space/i.test(detail)
  ) {
    throw Object.assign(new Error(message, error ? { cause: error } : undefined), {
      code: code === "EDQUOT" ? "EDQUOT" : "ENOSPC",
    });
  }
  throw new ImportValidationError(message);
}

/**
 * Install one local wheel from the bundle's fixups/ directory into the shared
 * venv without network access. Throws ImportValidationError naming the wheel
 * and pip's stderr/stdout or timeout reason if installation fails (#1237).
 */
function installFixupWheel(
  venvPython: string,
  fixupsDir: string,
  wheel: string,
  pkgName: string,
  installLockFd: number,
): void {
  if (!pkgName || !/^[A-Za-z0-9][A-Za-z0-9._]*$/.test(pkgName)) {
    throw new ImportValidationError(
      `Invalid fixup wheel filename "${wheel}": package name is malformed.`,
    );
  }
  const result = spawnSync(
    venvPython,
    ["-m", "pip", "install", "--no-index", `--find-links=${fixupsDir}`, pkgName],
    {
      stdio: ["ignore", "pipe", "pipe", installLockFd],
      timeout: 30_000,
      encoding: "utf-8",
      env: buildOfflineInstallerEnv({ PIP_NO_INDEX: "1" }),
    },
  );
  if (result.error || result.status !== 0) {
    const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const detail =
      result.stderr?.trim() ||
      result.stdout?.trim() ||
      result.error?.message ||
      describeSpawnExit("pip", result);
    const message = timedOut
      ? `Timed out while installing fixup wheel "${wheel}" (${pkgName}): ${detail}`
      : `Failed to install fixup wheel "${wheel}" (${pkgName}): ${detail}`;
    throwStorageOrValidationError(message, detail, result.error);
  }
}

/**
 * Verify that each of the bundle's smokeImports entries can be imported by the
 * venv's Python interpreter before marking the bundle installed (#1237).
 */
function verifyBundleSmokeImports(
  venvPath: string,
  bundleId: string,
  smokeImports: string[],
): void {
  const venvPython = join(venvPath, "bin", "python3");
  for (const mod of smokeImports) {
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(mod)) {
      throw new ImportValidationError(
        `Bundle "${bundleId}" declares an invalid smokeImport module name "${mod}".`,
      );
    }
    const result = spawnSync(venvPython, ["-B", "-s", "-c", `import ${mod}`], {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
      encoding: "utf-8",
      // The imported archive is user-supplied and its code runs here (and via
      // any .pth it ships, in every later venv child), so never hand it process.env.
      env: buildOfflineInstallerEnv({
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONNOUSERSITE: "1",
        HF_HUB_OFFLINE: "1",
        TRANSFORMERS_OFFLINE: "1",
      }),
    });
    if (result.error || result.status !== 0) {
      const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
      const detail =
        result.stderr?.trim() ||
        result.stdout?.trim() ||
        result.error?.message ||
        describeSpawnExit("python3", result);
      const message = timedOut
        ? `Bundle "${bundleId}" timed out during post-import verification while importing "${mod}" (${detail}).`
        : `Bundle "${bundleId}" failed post-import verification while importing "${mod}" (${detail}).`;
      throwStorageOrValidationError(message, detail, result.error);
    }
  }
}

function moveEntryAcrossDevices(srcPath: string, destPath: string): void {
  mkdirSync(dirname(destPath), { recursive: true });
  try {
    renameSync(srcPath, destPath);
  } catch (err: unknown) {
    // EXDEV: cross-device link (staging on different fs than dest).
    // Staging is under AI_DIR so same-fs is expected, but fall back to
    // copy+unlink for robustness (e.g. /tmp overlay mounts).
    if ((err as NodeJS.ErrnoException).code === "EXDEV") {
      copyFileSync(srcPath, destPath);
      unlinkSync(srcPath);
    } else {
      throw err;
    }
  }
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function markVenvWriting(bundleId: string): void {
  writeFileSync(
    VENV_WRITING_MARKER,
    JSON.stringify({ bundleId, startedAt: new Date().toISOString() }),
    "utf-8",
  );
}

/**
 * The bundle a dead install recorded in venv.writing, or null. The writer died
 * mid-install, so the file may be empty or truncated; this runs on the boot
 * path and must never throw.
 */
function readVenvWritingBundleId(): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(VENV_WRITING_MARKER, "utf-8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const bundleId = (parsed as { bundleId?: unknown }).bundleId;
    return typeof bundleId === "string" && bundleId.length > 0 ? bundleId : null;
  } catch {
    return null;
  }
}

function clearVenvWriting(): void {
  try {
    unlinkSync(VENV_WRITING_MARKER);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/**
 * Recursively move entries from src into dest, merging directories while
 * backing up any overwritten entries into backupDir so the caller can undo the
 * move if a later verification step fails (#1237).
 */
function moveTreeWithRollback(src: string, dest: string, backupDir: string): () => void {
  const placedFiles: string[] = [];
  const backedUpEntries: Array<{ destPath: string; backupPath: string }> = [];
  const createdDirs: string[] = [];

  const ensureDirTracked = (dirPath: string): void => {
    const missing: string[] = [];
    let cur = resolve(dirPath);
    while (true) {
      const existing = lstatOrNull(cur);
      if (existing) break;
      missing.push(cur);
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    for (let i = missing.length - 1; i >= 0; i--) {
      mkdirSync(missing[i]);
      createdDirs.push(missing[i]);
    }
  };

  const walk = (curSrc: string, curDest: string, curBackup: string): void => {
    const entries = readdirSync(curSrc, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = join(curSrc, entry.name);
      const destPath = join(curDest, entry.name);
      const backupPath = join(curBackup, entry.name);
      const existingDest = lstatOrNull(destPath);
      if (entry.isDirectory()) {
        if (existingDest && !existingDest.isDirectory()) {
          mkdirSync(dirname(backupPath), { recursive: true });
          renameSync(destPath, backupPath);
          backedUpEntries.push({ destPath, backupPath });
        }
        ensureDirTracked(destPath);
        walk(srcPath, destPath, backupPath);
      } else {
        ensureDirTracked(dirname(destPath));
        if (existingDest) {
          if (existingDest.isDirectory()) {
            mkdirSync(dirname(backupPath), { recursive: true });
            renameSync(destPath, backupPath);
          } else {
            moveEntryAcrossDevices(destPath, backupPath);
          }
          backedUpEntries.push({ destPath, backupPath });
        }
        moveEntryAcrossDevices(srcPath, destPath);
        placedFiles.push(destPath);
      }
    }
  };

  const rollback = (): void => {
    const errors: string[] = [];
    for (let i = placedFiles.length - 1; i >= 0; i--) {
      try {
        rmSync(placedFiles[i], { force: true });
      } catch (err) {
        errors.push(
          `could not remove ${placedFiles[i]} (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
    for (let i = backedUpEntries.length - 1; i >= 0; i--) {
      const { destPath, backupPath } = backedUpEntries[i];
      try {
        const backupStat = lstatOrNull(backupPath);
        if (backupStat) {
          if (backupStat.isDirectory()) {
            rmSync(destPath, { recursive: true, force: true });
            mkdirSync(dirname(destPath), { recursive: true });
            renameSync(backupPath, destPath);
          } else {
            moveEntryAcrossDevices(backupPath, destPath);
          }
        }
      } catch (err) {
        errors.push(
          `could not restore ${destPath} (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
    for (let i = createdDirs.length - 1; i >= 0; i--) {
      try {
        rmdirSync(createdDirs[i]);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") {
          errors.push(
            `could not remove directory ${createdDirs[i]} (${err instanceof Error ? err.message : String(err)})`,
          );
        }
      }
    }
    if (errors.length > 0) {
      throw new Error(errors.join("; "));
    }
  };

  try {
    walk(src, dest, backupDir);
    return rollback;
  } catch (err) {
    try {
      rollback();
    } catch (rbErr) {
      logger.error(
        { err: rbErr, src, dest },
        "[feature-status] Rollback after partial tree move failed",
      );
      if (err instanceof Error) {
        (err as Error & { rollbackError?: Error }).rollbackError =
          rbErr instanceof Error ? rbErr : new Error(String(rbErr));
      }
    }
    throw err;
  }
}

// ── Import-specific error types ────────────────────────────────────────

export class ImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportValidationError";
  }
}

export const CPU_NO_AVX_INSTALL_MESSAGE =
  "This feature needs a CPU with AVX support, and this server's CPU doesn't have it.";

/** An offline import of a bundle this host can't run (#4724). */
export class ImportHostUnsupportedError extends Error {
  constructor(
    readonly bundleId: string,
    readonly reason: BundleHostUnsupportedReason,
  ) {
    super(CPU_NO_AVX_INSTALL_MESSAGE);
    this.name = "ImportHostUnsupportedError";
  }
}

export class ImportLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportLockError";
  }
}
