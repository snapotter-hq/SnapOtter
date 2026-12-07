/**
 * Integration tests for the server-side feature-install queue at the HTTP route
 * level.
 *
 * The installer child process (spawn) and the venv lock (@snapotter/ai) are
 * mocked so no real Python runs: spawn returns a controllable fake child we can
 * drive with emit("close"). This lets us assert the route contract
 * deterministically: a second concurrent install is queued (202 { queued:
 * true }) instead of rejected, the next queued bundle auto-starts when the
 * running one finishes, and a bundle queued while an import holds the lock
 * starts once the import route releases it.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ── Hoisted mocks (spawn + venv lock) ────────────────────────────
const hoisted = vi.hoisted(() => {
  // Minimal event emitter (no node:events import; vi.hoisted runs pre-import).
  function makeEmitter() {
    const listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
    return {
      on(event: string, cb: (...a: unknown[]) => void) {
        listeners[event] ??= [];
        listeners[event].push(cb);
        return this;
      },
      emit(event: string, ...args: unknown[]) {
        for (const cb of listeners[event] ?? []) cb(...args);
      },
    };
  }

  interface FakeChild {
    bundleId: string;
    spawnOptions: { stdio?: unknown[]; env?: Record<string, string | undefined> };
    stdout: ReturnType<typeof makeEmitter>;
    stderr: ReturnType<typeof makeEmitter>;
    stdin: { writes: string[]; write: (s: string) => boolean; on: () => unknown };
    kill: ReturnType<typeof vi.fn>;
    on: (event: string, cb: (...a: unknown[]) => void) => unknown;
    emit: (event: string, ...args: unknown[]) => void;
  }

  const spawnCalls: FakeChild[] = [];
  const spawnMock = vi.fn(
    (
      _cmd: string,
      args: string[],
      options: { stdio?: unknown[]; env?: Record<string, string | undefined> },
    ) => {
      const base = makeEmitter() as unknown as FakeChild;
      base.bundleId = args[1];
      base.spawnOptions = options;
      base.stdout = makeEmitter();
      base.stderr = makeEmitter();
      const writes: string[] = [];
      base.stdin = {
        writes,
        write(s: string) {
          writes.push(s);
          return true;
        },
        on() {
          return this;
        },
      };
      base.kill = vi.fn();
      spawnCalls.push(base);
      return base;
    },
  );

  const acquireVenvLockMock = vi.fn(async () => () => {});
  const shutdownDispatcherMock = vi.fn();
  const drainOcrDispatcherMock = vi.fn(async () => {});
  const probeOcrDispatcherMock = vi.fn(async () => ({
    result: { provider: "CPUExecutionProvider" },
  }));
  const handoffOcrDispatcherMock = vi.fn(async () => ({
    result: { provider: "CPUExecutionProvider" },
  }));
  const rotateOcrDispatcherMock = vi.fn(async () => ({
    result: { provider: "CPUExecutionProvider" },
  }));
  const selectOcrRuntimeTargetMock = vi.fn(() => "linux-amd64-cpu-py312");
  const getOcrRuntimeEffectiveMemoryBytesMock = vi.fn(() => 8 * 1024 ** 3);
  const downloadVerifiedRuntimeReleaseMock = vi.fn(async () => ({
    artifact: { target: "linux-amd64-cpu-py312" },
    canonicalIndex: Buffer.from("index"),
    archiveFile: "ocr.tar.gz",
    archiveSha256: "a".repeat(64),
    archiveSize: 1,
    archiveExpandedSize: 1,
    indexPath: "/tmp/index.json",
    archivePath: "/tmp/archive.tar.gz",
  }));
  const loadOcrRuntimeTrustKeysMock = vi.fn(() => [
    { keyId: "test", algorithm: "ed25519", publicKey: "test" },
  ]);
  const offlineRuntimeIndex = {
    artifact: { target: "linux-amd64-cpu-py312", version: "test-version" },
    canonicalIndex: Buffer.from("index"),
    archiveFile: "ocr.tar.gz",
    archiveSha256: "a".repeat(64),
    archiveSize: 7,
    archiveExpandedSize: 7,
    minimumMemoryBytes: 4 * 1024 ** 3,
  };
  const prepareOfflineRuntimeIndexMock = vi.fn(async () => ({
    ...offlineRuntimeIndex,
    canonicalIndexBytes: offlineRuntimeIndex.canonicalIndex.byteLength,
  }));
  const prepareOfflineRuntimeReleaseMock = vi.fn(async () => ({
    ...offlineRuntimeIndex,
    indexPath: "/tmp/offline-index.json",
    archivePath: "/tmp/offline-archive.tar.gz",
  }));
  const assertOcrRuntimeInstallDiskSpaceMock = vi.fn(async () => {});
  const runOcrRuntimeInstallerMock = vi.fn(async (_options?: { timeoutMs?: number }) => ({
    family: "ocr",
    generation: "test-generation",
  }));
  const runOcrRuntimeMaintenanceMock = vi.fn(async (action: string) =>
    action === "rollback" ? { restoredGeneration: "previous-generation" } : { removed: [] },
  );
  // Wraps the real helper, so the tests see what each failure path logged.
  const logErrorWithCausesMock = vi.fn();
  const reportErrorMock = vi.fn();
  const trackEventMock = vi.fn();
  // The progress phase whose update should throw, or null for none.
  const failProgressPhase = { value: null as string | null };
  const failRefreshStream = { value: false };
  // Every frame the route hands to the SSE publisher, so the tests can read
  // what a connected client would receive.
  const progressUpdates: Array<Record<string, unknown>> = [];

  return {
    logErrorWithCausesMock,
    reportErrorMock,
    trackEventMock,
    failProgressPhase,
    failRefreshStream,
    progressUpdates,
    spawnCalls,
    spawnMock,
    acquireVenvLockMock,
    shutdownDispatcherMock,
    drainOcrDispatcherMock,
    probeOcrDispatcherMock,
    handoffOcrDispatcherMock,
    rotateOcrDispatcherMock,
    selectOcrRuntimeTargetMock,
    getOcrRuntimeEffectiveMemoryBytesMock,
    downloadVerifiedRuntimeReleaseMock,
    loadOcrRuntimeTrustKeysMock,
    prepareOfflineRuntimeIndexMock,
    prepareOfflineRuntimeReleaseMock,
    assertOcrRuntimeInstallDiskSpaceMock,
    runOcrRuntimeInstallerMock,
    runOcrRuntimeMaintenanceMock,
  };
});

vi.mock("node:child_process", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("node:child_process");
  return { ...actual, spawn: hoisted.spawnMock };
});

vi.mock("@snapotter/ai", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    acquireVenvLock: hoisted.acquireVenvLockMock,
    getOcrRuntimeEffectiveMemoryBytes: hoisted.getOcrRuntimeEffectiveMemoryBytesMock,
    selectOcrRuntimeTarget: hoisted.selectOcrRuntimeTargetMock,
    shutdownDispatcher: hoisted.shutdownDispatcherMock,
    drainOcrDispatcher: hoisted.drainOcrDispatcherMock,
    probeOcrDispatcher: hoisted.probeOcrDispatcherMock,
    handoffOcrDispatcher: hoisted.handoffOcrDispatcherMock,
    rotateOcrDispatcher: hoisted.rotateOcrDispatcherMock,
  };
});

vi.mock("../../../apps/api/src/lib/ocr-runtime-install.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/ocr-runtime-install.js")>();
  return {
    ...actual,
    assertOcrRuntimeInstallDiskSpace: hoisted.assertOcrRuntimeInstallDiskSpaceMock,
    cleanupDownloadedRuntimeRelease: vi.fn(),
    downloadVerifiedRuntimeRelease: hoisted.downloadVerifiedRuntimeReleaseMock,
    loadOcrRuntimeTrustKeys: hoisted.loadOcrRuntimeTrustKeysMock,
    prepareOfflineRuntimeIndex: hoisted.prepareOfflineRuntimeIndexMock,
    prepareOfflineRuntimeRelease: hoisted.prepareOfflineRuntimeReleaseMock,
    purgeOcrRuntimeDownloads: vi.fn(),
    runOcrRuntimeInstaller: hoisted.runOcrRuntimeInstallerMock,
    runOcrRuntimeMaintenance: hoisted.runOcrRuntimeMaintenanceMock,
    waitWithOcrRuntimeHeartbeat: async <T>(operation: Promise<T>) => operation,
  };
});

vi.mock("../../../apps/api/src/lib/log-error-with-causes.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/log-error-with-causes.js")>();
  hoisted.logErrorWithCausesMock.mockImplementation(actual.logErrorWithCauses);
  return { logErrorWithCauses: hoisted.logErrorWithCausesMock };
});

vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>();
  hoisted.reportErrorMock.mockImplementation(actual.reportError);
  return { ...actual, reportError: hoisted.reportErrorMock };
});

vi.mock("../../../apps/api/src/lib/analytics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/analytics.js")>();
  hoisted.trackEventMock.mockImplementation(actual.trackEvent);
  return { ...actual, trackEvent: hoisted.trackEventMock };
});

vi.mock("../../../apps/api/src/routes/progress.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/routes/progress.js")>();
  return {
    ...actual,
    refreshFeatureInstallStream: async (jobId: string) => {
      if (hoisted.failRefreshStream.value) {
        throw new Error("refresh timestamp failed");
      }
      return actual.refreshFeatureInstallStream(jobId);
    },
    updateSingleFileProgress: async (
      update: Parameters<typeof actual.updateSingleFileProgress>[0],
    ) => {
      hoisted.progressUpdates.push({ ...update });
      if (update.phase === hoisted.failProgressPhase.value) {
        throw new Error("progress store unavailable");
      }
      return actual.updateSingleFileProgress(update);
    },
  };
});

// ── Temp DATA_DIR before importing feature-status ────────────────
const testRoot = join(tmpdir(), `snapotter-install-queue-${randomUUID()}`);
const aiDir = join(testRoot, "ai");
const modelsDir = join(aiDir, "models");
const installedPath = join(aiDir, "installed.json");

process.env.DATA_DIR = testRoot;
// Point at the real manifest so isManagedAiEnvironment() is true (GET /features
// then goes through getFeatureStates instead of the native "all installed"
// short-circuit) and import bundleId validation has a manifest to read.
process.env.FEATURE_MANIFEST_PATH = join(process.cwd(), "docker/feature-manifest.json");

mkdirSync(modelsDir, { recursive: true });
writeFileSync(installedPath, JSON.stringify({ bundles: {} }), "utf-8");

// ── Dynamic imports (after env + mocks) ──────────────────────────
const {
  acquireInstallLock,
  advanceAiMutationEpoch,
  releaseInstallLock,
  invalidateCache,
  markInstalled,
} = await import("../../../apps/api/src/lib/feature-status.js");
const queue = await import("../../../apps/api/src/lib/feature-install-queue.js");
const { OcrRuntimeImportValidationError } = await import(
  "../../../apps/api/src/lib/ocr-runtime-install.js"
);
const { env } = await import("../../../apps/api/src/config.js");
const { createMultipartPayload, loginAsAdmin } = await import("../test-server.js");
const realVenvLock = await import("../../../packages/ai/src/venv-lock.js");

// ── Helpers ──────────────────────────────────────────────────────

async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor: condition not met in time");
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function tick(): Promise<void> {
  await new Promise((r) => setTimeout(r, 40));
}

describe("POST /api/v1/admin/features/:bundleId/install queue", () => {
  let app: FastifyInstance;
  let token: string;

  beforeAll(async () => {
    const Fastify = (await import("fastify")).default;
    const multipartPlugin = (await import("@fastify/multipart")).default;
    const cookie = (await import("@fastify/cookie")).default;
    const cors = (await import("@fastify/cors")).default;

    app = Fastify({ logger: false, bodyLimit: 100 * 1024 * 1024 });

    await app.register(cors, { origin: true });
    await app.register(multipartPlugin, { limits: { fileSize: 100 * 1024 * 1024 } });
    await app.register(cookie, { secret: "test-cookie-secret", hook: "onRequest" });

    const { authMiddleware, authRoutes, ensureBuiltinRoles, ensureDefaultAdmin } = await import(
      "../../../apps/api/src/plugins/auth.js"
    );
    await authMiddleware(app);
    await authRoutes(app);
    await ensureBuiltinRoles();
    await ensureDefaultAdmin();

    const { db, schema } = await import("../../../apps/api/src/db/index.js");
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.users)
      .set({ mustChangePassword: false })
      .where(eq(schema.users.username, "admin"));

    const { registerFeatureRoutes } = await import("../../../apps/api/src/routes/features.js");
    await registerFeatureRoutes(app);

    token = await loginAsAdmin(app);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    queue.resetQueueState();
    try {
      releaseInstallLock();
    } catch {
      // no lock held
    }
    writeFileSync(installedPath, JSON.stringify({ bundles: {} }), "utf-8");
    invalidateCache();
    hoisted.spawnCalls.length = 0;
    hoisted.spawnMock.mockClear();
    hoisted.logErrorWithCausesMock.mockClear();
    hoisted.reportErrorMock.mockClear();
    hoisted.trackEventMock.mockClear();
    hoisted.failProgressPhase.value = null;
    hoisted.failRefreshStream.value = false;
    hoisted.acquireVenvLockMock.mockClear();
    hoisted.getOcrRuntimeEffectiveMemoryBytesMock.mockReset();
    hoisted.getOcrRuntimeEffectiveMemoryBytesMock.mockReturnValue(8 * 1024 ** 3);
    hoisted.downloadVerifiedRuntimeReleaseMock.mockClear();
    hoisted.prepareOfflineRuntimeIndexMock.mockClear();
    hoisted.prepareOfflineRuntimeReleaseMock.mockClear();
    hoisted.assertOcrRuntimeInstallDiskSpaceMock.mockClear();
    hoisted.runOcrRuntimeInstallerMock.mockReset();
    hoisted.runOcrRuntimeInstallerMock.mockResolvedValue({
      family: "ocr",
      generation: "test-generation",
    });
    hoisted.runOcrRuntimeMaintenanceMock.mockReset();
    hoisted.runOcrRuntimeMaintenanceMock.mockImplementation(async (action: string) =>
      action === "rollback"
        ? { committed: false, restoredGeneration: "previous-generation" }
        : { removed: [] },
    );
    hoisted.drainOcrDispatcherMock.mockClear();
    hoisted.probeOcrDispatcherMock.mockReset();
    hoisted.probeOcrDispatcherMock.mockResolvedValue({
      result: { provider: "CPUExecutionProvider" },
    });
    hoisted.handoffOcrDispatcherMock.mockReset();
    hoisted.handoffOcrDispatcherMock.mockResolvedValue({
      result: { provider: "CPUExecutionProvider" },
    });
    hoisted.rotateOcrDispatcherMock.mockReset();
    hoisted.rotateOcrDispatcherMock.mockResolvedValue({
      result: { provider: "CPUExecutionProvider" },
    });
  });

  const auth = () => ({ authorization: `Bearer ${token}` });

  async function postInstall(bundleId: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/admin/features/${bundleId}/install`,
      headers: auth(),
    });
  }

  async function postToolInstall(toolId: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/admin/tools/${toolId}/features/install`,
      headers: auth(),
    });
  }

  async function postOcrImport() {
    const { body, contentType } = createMultipartPayload([
      {
        name: "index",
        filename: "ocr-runtime-index.json",
        contentType: "application/json",
        content: Buffer.from("index"),
      },
      {
        name: "archive",
        filename: "ocr-runtime.tar.gz",
        contentType: "application/gzip",
        content: Buffer.from("archive"),
      },
    ]);
    return app.inject({
      method: "POST",
      url: "/api/v1/admin/features/import",
      headers: { ...auth(), "content-type": contentType },
      payload: body,
    });
  }

  async function getFeatures() {
    const res = await app.inject({ method: "GET", url: "/api/v1/features", headers: auth() });
    return JSON.parse(res.body).bundles as Array<{ id: string; status: string }>;
  }

  it("first install starts immediately (queued: false) and spawns once", async () => {
    const res = await postInstall("transcription");
    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.body);
    expect(body.queued).toBe(false);
    expect(typeof body.jobId).toBe("string");

    await waitFor(() => hoisted.spawnCalls.length === 1);
    expect(hoisted.spawnCalls[0].bundleId).toBe("transcription");
    expect(hoisted.spawnCalls[0].spawnOptions.stdio).toEqual([
      "pipe",
      "pipe",
      "pipe",
      expect.any(Number),
    ]);
  });

  function emitInstallerLine(child: (typeof hoisted.spawnCalls)[number], frame: object) {
    child.stderr.emit("data", Buffer.from(`${JSON.stringify(frame)}\n`));
  }

  it("holds the venv lock only while the installer writes the venv (#4201)", async () => {
    hoisted.acquireVenvLockMock.mockImplementationOnce(realVenvLock.acquireVenvLock);
    const res = await postInstall("transcription");
    expect(res.statusCode).toBe(202);
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    // The download and extract leave the venv alone, so jobs keep running.
    emitInstallerLine(child, { progress: 40, stage: "Downloading... 1.0 GB" });
    const jobDuringDownload = realVenvLock.tryAcquireVenvRead();
    expect(jobDuringDownload).not.toBeNull();

    // The installer reaches its first venv write while that job still runs.
    emitInstallerLine(child, { venvLock: "acquire" });
    await tick();
    expect(child.stdin.writes).toEqual([]);
    expect(realVenvLock.tryAcquireVenvRead()).toBeNull();

    jobDuringDownload?.();
    await waitFor(() => child.stdin.writes.length === 1);
    expect(child.stdin.writes).toEqual(["granted\n"]);
    expect(realVenvLock.tryAcquireVenvRead()).toBeNull();

    child.emit("close", 0);
    const jobAfterInstall = realVenvLock.tryAcquireVenvRead();
    expect(jobAfterInstall).not.toBeNull();
    jobAfterInstall?.();
    expect(child.spawnOptions.env?.SNAPOTTER_VENV_LOCK_HANDSHAKE).toBe("1");
  });

  it("hands the venv lock back when the installer releases it early (#4201)", async () => {
    hoisted.acquireVenvLockMock.mockImplementation(realVenvLock.acquireVenvLock);
    try {
      await postInstall("transcription");
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];

      // A drifted venv gets its download client pip-installed under the lock.
      emitInstallerLine(child, { venvLock: "acquire" });
      emitInstallerLine(child, { venvLock: "acquire" });
      await waitFor(() => child.stdin.writes.length === 1);
      await tick();
      expect(child.stdin.writes).toEqual(["granted\n"]);
      expect(realVenvLock.tryAcquireVenvRead()).toBeNull();

      // The download that follows runs with jobs, then the merge locks again.
      emitInstallerLine(child, { venvLock: "release" });
      const jobDuringDownload = realVenvLock.tryAcquireVenvRead();
      expect(jobDuringDownload).not.toBeNull();
      jobDuringDownload?.();

      emitInstallerLine(child, { venvLock: "acquire" });
      await waitFor(() => child.stdin.writes.length === 2);
      expect(realVenvLock.tryAcquireVenvRead()).toBeNull();

      child.emit("close", 0);
      const jobAfterInstall = realVenvLock.tryAcquireVenvRead();
      expect(jobAfterInstall).not.toBeNull();
      jobAfterInstall?.();
    } finally {
      hoisted.acquireVenvLockMock.mockImplementation(async () => () => {});
    }
  });

  it("frees the venv lock when the installer exits while it waits for it (#4201)", async () => {
    hoisted.acquireVenvLockMock.mockImplementationOnce(realVenvLock.acquireVenvLock);
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    const runningJob = realVenvLock.tryAcquireVenvRead();
    expect(runningJob).not.toBeNull();
    emitInstallerLine(child, { venvLock: "acquire" });
    await tick();
    child.emit("close", 1);

    runningJob?.();
    await tick();
    expect(child.stdin.writes).toEqual([]);
    const nextJob = realVenvLock.tryAcquireVenvRead();
    expect(nextJob).not.toBeNull();
    nextJob?.();
  });

  it("drops a dead installer's queued venv lock request before running jobs finish (#4608)", async () => {
    hoisted.acquireVenvLockMock.mockImplementationOnce(realVenvLock.acquireVenvLock);
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    const runningJob = realVenvLock.tryAcquireVenvRead();
    expect(runningJob).not.toBeNull();
    emitInstallerLine(child, { venvLock: "acquire" });
    await waitFor(() => realVenvLock.tryAcquireVenvRead() === null);
    // The close handler runs synchronously inside emit, so its teardown is
    // done by the next line.
    child.emit("close", 1);

    try {
      // The running job still holds its read; a new job must not queue behind
      // the dead installer's request.
      const nextJob = realVenvLock.tryAcquireVenvRead();
      expect(nextJob).not.toBeNull();
      nextJob?.();
    } finally {
      runningJob?.();
    }
    await tick();
    expect(child.stdin.writes).toEqual([]);
  });

  it("spawns the installer with an allowlisted env, not the API's secrets (#4311)", async () => {
    const secrets: Record<string, string> = {
      DATABASE_URL: "postgres://user:hunter2@db/snapotter",
      REDIS_URL: "redis://:hunter2@cache:6379",
      SESSION_SECRET: "session-secret-value",
      S3_SECRET_ACCESS_KEY: "s3-secret-value",
      SNAPOTTER_API_TOKEN: "api-token-value",
      HF_TOKEN: "hf-token-value",
      SENTRY_AUTH_TOKEN: "sentry-token-value",
    };
    for (const [key, value] of Object.entries(secrets)) vi.stubEnv(key, value);
    vi.stubEnv("HTTPS_PROXY", "http://proxy.internal:3128");
    try {
      const res = await postInstall("transcription");
      expect(res.statusCode).toBe(202);
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const childEnv = hoisted.spawnCalls[0].spawnOptions.env ?? {};
      for (const key of Object.keys(secrets)) expect(childEnv).not.toHaveProperty(key);
      expect(Object.values(childEnv).join("\n")).not.toContain("hunter2");
      expect(childEnv.BUNDLE_ID).toBe("transcription");
      expect(childEnv.PIP_CACHE_DIR).toEqual(expect.stringContaining("pip-cache"));
      expect(childEnv.PATH).toBe(process.env.PATH);
      expect(childEnv.HTTPS_PROXY).toBe("http://proxy.internal:3128");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("routes OCR through the isolated v3 installer without taking the shared venv lock", async () => {
    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body).queued).toBe(false);

    await waitFor(() => hoisted.runOcrRuntimeInstallerMock.mock.calls.length === 1);
    expect(hoisted.downloadVerifiedRuntimeReleaseMock).toHaveBeenCalledTimes(1);
    expect(hoisted.runOcrRuntimeInstallerMock).toHaveBeenCalledWith(
      expect.objectContaining({ installLockFd: expect.any(Number) }),
    );
    expect(hoisted.handoffOcrDispatcherMock).toHaveBeenCalledWith(
      expect.objectContaining({ aiDataDir: aiDir }),
    );
    expect(hoisted.runOcrRuntimeMaintenanceMock).toHaveBeenCalledWith(
      "commit",
      expect.objectContaining({
        aiDataDir: aiDir,
        expectedGeneration: "test-generation",
        installLockFd: expect.any(Number),
      }),
    );
    const rotationOrder = hoisted.handoffOcrDispatcherMock.mock.invocationCallOrder[0];
    const commitCall = hoisted.runOcrRuntimeMaintenanceMock.mock.calls.findIndex(
      ([action]) => action === "commit",
    );
    expect(commitCall).toBeGreaterThanOrEqual(0);
    expect(rotationOrder).toBeLessThan(
      hoisted.runOcrRuntimeMaintenanceMock.mock.invocationCallOrder[commitCall],
    );
    expect(hoisted.spawnMock).not.toHaveBeenCalled();
    expect(hoisted.acquireVenvLockMock).not.toHaveBeenCalled();
  });

  it("logs a failed OCR download-cache purge through the logger and still completes (#4176)", async () => {
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const { purgeOcrRuntimeDownloads } = await import(
      "../../../apps/api/src/lib/ocr-runtime-install.js"
    );
    const { db, schema } = await import("../../../apps/api/src/db/index.js");
    const { eq } = await import("drizzle-orm");
    const warnSpy = vi.spyOn(logger, "warn");
    const consoleSpy = vi.spyOn(console, "warn");
    const purgeError = new Error("download cache busy");
    vi.mocked(purgeOcrRuntimeDownloads).mockRejectedValueOnce(purgeError);

    try {
      const res = await postInstall("ocr");
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body) as { jobId: string };

      await vi.waitFor(() => {
        expect(warnSpy).toHaveBeenCalledWith(
          { err: purgeError, bundleId: "ocr", jobId },
          "[ocr-runtime] Unable to purge verified download cache",
        );
      });
      await waitFor(() => queue.getActiveBundleId() === null);
      await vi.waitFor(async () => {
        const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
        expect(row?.status).toBe("completed");
      });
      expect(consoleSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      consoleSpy.mockRestore();
    }
  });

  it("shares one monotonic deadline across OCR download and activation", async () => {
    const originalMaxMs = env.INSTALL_MAX_MS;
    const wallClock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(5_000);
    env.INSTALL_MAX_MS = 100;
    hoisted.downloadVerifiedRuntimeReleaseMock.mockImplementationOnce(async () => {
      wallClock.mockReturnValue(-85_400_000);
      monotonicClock.mockReturnValue(5_040);
      return {
        artifact: { target: "linux-amd64-cpu-py312" },
        canonicalIndex: Buffer.from("index"),
        archiveFile: "ocr.tar.gz",
        archiveSha256: "a".repeat(64),
        archiveSize: 1,
        archiveExpandedSize: 1,
        indexPath: "/tmp/index.json",
        archivePath: "/tmp/archive.tar.gz",
      };
    });

    let timeoutMs: number | undefined;
    try {
      const response = await postInstall("ocr");
      expect(response.statusCode).toBe(202);
      await waitFor(() => hoisted.runOcrRuntimeInstallerMock.mock.calls.length === 1);
      timeoutMs = hoisted.runOcrRuntimeInstallerMock.mock.calls[0]?.[0]?.timeoutMs;
    } finally {
      env.INSTALL_MAX_MS = originalMaxMs;
      wallClock.mockRestore();
      monotonicClock.mockRestore();
    }

    expect(timeoutMs).toBe(60);
  });

  it("rejects an accurate OCR install before queueing when configured memory is too small", async () => {
    hoisted.getOcrRuntimeEffectiveMemoryBytesMock.mockReturnValue(3 * 1024 ** 3);

    const res = await postInstall("ocr");

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error).toMatch(/4 GiB.*3 GiB.*Fast OCR remains available/i);
    expect(hoisted.downloadVerifiedRuntimeReleaseMock).not.toHaveBeenCalled();
    expect(queue.getQueuedBundleIds()).not.toContain("ocr");
  });

  it("rolls back when the post-handoff activation commit cannot be recorded", async () => {
    hoisted.runOcrRuntimeMaintenanceMock.mockImplementation(async (action: string) => {
      if (action === "commit") throw new Error("commit write failed");
      if (action === "rollback") return { restoredGeneration: "previous-generation" };
      return { removed: [] };
    });

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    await waitFor(() =>
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.some(([action]) => action === "rollback"),
    );

    expect(hoisted.handoffOcrDispatcherMock).toHaveBeenCalledTimes(1);
    expect(
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.filter(([action]) => action === "commit"),
    ).toHaveLength(2);
    expect(hoisted.runOcrRuntimeMaintenanceMock).toHaveBeenCalledWith(
      "rollback",
      expect.objectContaining({
        expectedGeneration: "test-generation",
        installLockFd: expect.any(Number),
      }),
    );
  });

  it("accepts exact committed rollback resolution after both commit results are lost", async () => {
    hoisted.runOcrRuntimeMaintenanceMock.mockImplementation(async (action: string) => {
      if (action === "commit") throw new Error("commit result was lost");
      if (action === "rollback") {
        return {
          committed: true,
          committedGeneration: "test-generation",
          restoredGeneration: "must-not-be-probed",
        };
      }
      return { removed: [] };
    });

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    await waitFor(() =>
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.some(([action]) => action === "rollback"),
    );

    expect(hoisted.handoffOcrDispatcherMock).toHaveBeenCalledTimes(1);
    expect(
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.filter(([action]) => action === "commit"),
    ).toHaveLength(2);
    expect(hoisted.probeOcrDispatcherMock).not.toHaveBeenCalled();
    expect(hoisted.rotateOcrDispatcherMock).not.toHaveBeenCalled();

    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);
    const logCall = hoisted.logErrorWithCausesMock.mock.calls.find(
      (c) => c[2] === "[ocr-runtime] OCR runtime handoff recovered from a double commit failure",
    );
    expect(logCall).toBeDefined();
  });

  it("restores and re-probes the prior generation when persistent handoff fails", async () => {
    hoisted.handoffOcrDispatcherMock.mockRejectedValueOnce(new Error("candidate readiness failed"));
    hoisted.probeOcrDispatcherMock.mockRejectedValueOnce(
      new Error("no ready published dispatcher"),
    );

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    await waitFor(() =>
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.some(([action]) => action === "rollback"),
    );

    expect(hoisted.runOcrRuntimeMaintenanceMock).toHaveBeenCalledWith(
      "rollback",
      expect.objectContaining({
        aiDataDir: aiDir,
        expectedGeneration: "test-generation",
        installLockFd: expect.any(Number),
      }),
    );
    expect(hoisted.probeOcrDispatcherMock).toHaveBeenCalledWith(
      expect.objectContaining({ aiDataDir: aiDir }),
    );
    expect(hoisted.handoffOcrDispatcherMock).toHaveBeenCalledTimes(1);
    expect(hoisted.rotateOcrDispatcherMock).toHaveBeenCalledTimes(1);
  });

  it("logs a failed OCR install with its whole cause chain (#1504)", async () => {
    hoisted.runOcrRuntimeMaintenanceMock.mockImplementation(async (action: string) => {
      if (action === "commit") throw new Error("commit write failed");
      if (action === "rollback") throw new Error("runtime state unavailable");
      return { removed: [] };
    });

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);

    expect(hoisted.logErrorWithCausesMock).toHaveBeenCalledTimes(1);
    const [, fields, message] = hoisted.logErrorWithCausesMock.mock.calls[0];
    expect(message).toBe("[ocr-runtime] OCR install failed");
    expect(fields).toMatchObject({ bundleId: "ocr", jobId });
    const err = fields.err as Error;
    expect(err.message).toBe("OCR runtime handoff failed and activation rollback also failed");
    // Both errors that say what went wrong, which the UI message leaves out.
    const [activationError, rollbackError] = (err.cause as AggregateError).errors as Error[];
    expect(activationError.message).toBe("OCR runtime activation commit failed twice");
    expect((activationError as AggregateError).errors.map((e: Error) => e.message)).toEqual([
      "commit write failed",
      "commit write failed",
    ]);
    expect(rollbackError.message).toBe("runtime state unavailable");
    expect(hoisted.logErrorWithCausesMock.mock.results[0]?.type).toBe("return");

    // The UI still gets the top-level message, and only that.
    const detail = await getFeatureDetail("ocr");
    expect(detail?.status).toBe("error");
    expect(detail?.error).toBe("OCR runtime handoff failed and activation rollback also failed");
  });

  it("logs an OCR install that finished but could not report itself complete (#1504)", async () => {
    hoisted.failProgressPhase.value = "complete";

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);

    // One line: the branch returns rather than falling into the failure path.
    expect(hoisted.logErrorWithCausesMock).toHaveBeenCalledTimes(1);
    const [, fields, message] = hoisted.logErrorWithCausesMock.mock.calls[0];
    expect(message).toBe(
      "[ocr-runtime] OCR runtime installed, but finishing the install job failed",
    );
    expect(fields).toMatchObject({ bundleId: "ocr", jobId });
    expect((fields.err as Error).message).toBe("progress store unavailable");
    expect(
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.filter(([action]) => action === "commit"),
    ).toHaveLength(1);
    // No install error was recorded. The OCR status itself comes from the
    // host's runtime capability here, so it can read "error" either way; an
    // install error would outrank that message.
    const detail = await getFeatureDetail("ocr");
    expect(detail).toBeDefined();
    expect(detail?.error).not.toBe("progress store unavailable");
    // The install itself went through: nothing was rolled back.
    expect(hoisted.runOcrRuntimeMaintenanceMock).not.toHaveBeenCalledWith(
      "rollback",
      expect.anything(),
    );
  });

  it("logs, rather than throws, when recording a failed OCR install fails too (#1504)", async () => {
    // Nothing awaits the install, so a rejection here used to go unhandled,
    // which ends the process when no unhandledRejection handler is installed.
    hoisted.handoffOcrDispatcherMock.mockRejectedValueOnce(new Error("candidate readiness failed"));
    hoisted.failProgressPhase.value = "failed";

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length >= 2);

    const calls = hoisted.logErrorWithCausesMock.mock.calls;
    expect(calls.map(([, , message]) => message)).toEqual([
      "[ocr-runtime] OCR install failed",
      "[ocr-runtime] Recording the failed OCR install failed",
    ]);
    expect((calls[1][1].err as Error).message).toBe("progress store unavailable");
  });

  it("keeps the failed probe in the cause when the restored dispatcher can't be recovered (#1504)", async () => {
    hoisted.handoffOcrDispatcherMock.mockRejectedValueOnce(new Error("candidate readiness failed"));
    hoisted.probeOcrDispatcherMock.mockRejectedValueOnce(
      new Error("no ready published dispatcher"),
    );
    hoisted.rotateOcrDispatcherMock.mockRejectedValueOnce(new Error("rotation spawn failed"));

    const res = await postInstall("ocr");
    expect(res.statusCode).toBe(202);
    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);

    const err = hoisted.logErrorWithCausesMock.mock.calls[0][1].err as Error;
    expect(err.message).toMatch(/dispatcher could not be recovered/);
    // Why the restored dispatcher was judged unhealthy, not just that rotating it failed.
    expect(((err.cause as AggregateError).errors as Error[]).map((e) => e.message)).toEqual([
      "candidate readiness failed",
      "no ready published dispatcher",
      "rotation spawn failed",
    ]);

    // (4) Check that the OCR install failure is reported
    expect(hoisted.reportErrorMock).toHaveBeenCalledTimes(1);
    expect(hoisted.reportErrorMock.mock.calls[0][1]).toEqual({
      source: "ai-install",
      subsystem: "ocr-runtime",
    });
  });

  it("returns 500 when the offline OCR installer fails after validation", async () => {
    hoisted.runOcrRuntimeInstallerMock.mockRejectedValueOnce(
      new Error("installer process could not start"),
    );

    const response = await postOcrImport();

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toMatch(/installer process could not start/i);
  });

  it("returns 400 when the offline OCR signed index fails validation", async () => {
    hoisted.prepareOfflineRuntimeIndexMock.mockRejectedValueOnce(
      new OcrRuntimeImportValidationError("OCR runtime index signature verification failed"),
    );

    const response = await postOcrImport();

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toMatch(/signature verification failed/i);
    expect(hoisted.runOcrRuntimeInstallerMock).not.toHaveBeenCalled();
  });

  it("returns 400 when the offline OCR archive fails signed size or digest validation", async () => {
    hoisted.prepareOfflineRuntimeReleaseMock.mockRejectedValueOnce(
      new OcrRuntimeImportValidationError(
        "Offline OCR runtime archive does not match the signed index",
      ),
    );

    const response = await postOcrImport();

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toMatch(/does not match the signed index/i);
    expect(hoisted.runOcrRuntimeInstallerMock).not.toHaveBeenCalled();
  });

  it("returns 500 when OCR trust-store configuration cannot be loaded", async () => {
    hoisted.loadOcrRuntimeTrustKeysMock.mockImplementationOnce(() => {
      throw new Error("Unable to read the OCR runtime trust store");
    });

    const response = await postOcrImport();

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toMatch(/trust store/i);
    expect(hoisted.prepareOfflineRuntimeIndexMock).not.toHaveBeenCalled();
  });

  it("returns 500 when offline OCR dispatcher handoff fails", async () => {
    hoisted.handoffOcrDispatcherMock.mockRejectedValueOnce(
      new Error("candidate readiness probe failed"),
    );

    const response = await postOcrImport();

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toMatch(/readiness handoff failed/i);
    expect(hoisted.runOcrRuntimeMaintenanceMock).toHaveBeenCalledWith(
      "rollback",
      expect.objectContaining({ expectedGeneration: "test-generation" }),
    );
  });

  it("returns 500 when offline OCR commit and rollback infrastructure fail", async () => {
    hoisted.runOcrRuntimeMaintenanceMock.mockRejectedValue(new Error("runtime state unavailable"));

    const response = await postOcrImport();

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toBe(
      "OCR runtime handoff failed and activation rollback also failed",
    );
    expect(
      hoisted.runOcrRuntimeMaintenanceMock.mock.calls.filter(([action]) => action === "commit"),
    ).toHaveLength(2);
    // The log keeps both failures the response leaves out (#1504).
    expect(hoisted.logErrorWithCausesMock).toHaveBeenCalledTimes(1);
    const [, fields, message] = hoisted.logErrorWithCausesMock.mock.calls[0];
    expect(message).toBe("Offline feature import failed");
    const causes = ((fields.err as Error).cause as AggregateError).errors as Error[];
    expect(causes.map((e) => e.message)).toEqual([
      "OCR runtime activation commit failed twice",
      "runtime state unavailable",
    ]);
    expect(hoisted.runOcrRuntimeMaintenanceMock).toHaveBeenCalledWith(
      "rollback",
      expect.objectContaining({ expectedGeneration: "test-generation" }),
    );
  });

  it("a concurrent install is queued (202 queued: true) and does NOT spawn a second process", async () => {
    const r1 = await postInstall("transcription");
    expect(JSON.parse(r1.body).queued).toBe(false);
    await waitFor(() => hoisted.spawnCalls.length === 1);

    const r2 = await postInstall("face-detection");
    expect(r2.statusCode).toBe(202);
    expect(JSON.parse(r2.body).queued).toBe(true);

    // Give any (incorrect) spawn a chance to fire; it must not.
    await tick();
    expect(hoisted.spawnCalls.length).toBe(1);

    const bundles = await getFeatures();
    expect(bundles.find((b) => b.id === "transcription")?.status).toBe("installing");
    expect(bundles.find((b) => b.id === "face-detection")?.status).toBe("queued");
  });

  it("tool install enqueues every missing hard dependency in one request", async () => {
    const res = await postToolInstall("passport-photo");
    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.body) as {
      bundles: Array<{ bundleId: string; jobId: string; queued: boolean }>;
    };

    expect(body.bundles.map((b) => b.bundleId)).toEqual(["background-removal", "face-detection"]);
    expect(body.bundles[0].queued).toBe(false);
    expect(body.bundles[1].queued).toBe(true);

    await waitFor(() => hoisted.spawnCalls.length === 1);
    expect(hoisted.spawnCalls[0].bundleId).toBe("background-removal");

    const queuedBundles = await getFeatures();
    expect(queuedBundles.find((b) => b.id === "background-removal")?.status).toBe("installing");
    expect(queuedBundles.find((b) => b.id === "face-detection")?.status).toBe("queued");

    hoisted.spawnCalls[0].emit("close", 0);
    await waitFor(() => hoisted.spawnCalls.length === 2);
    expect(hoisted.spawnCalls[1].bundleId).toBe("face-detection");
  });

  it("keeps the OCR tool install alias for its optional accurate runtime", async () => {
    const res = await postToolInstall("ocr");

    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body)).toEqual({
      bundles: [
        {
          bundleId: "ocr",
          jobId: expect.any(String),
          queued: false,
          statusUrl: expect.any(String),
          progressUrl: expect.any(String),
        },
      ],
    });
    await waitFor(() => hoisted.runOcrRuntimeInstallerMock.mock.calls.length === 1);
    expect(hoisted.downloadVerifiedRuntimeReleaseMock).toHaveBeenCalledTimes(1);
  });

  it("applies the accurate OCR preflight to the tool install alias", async () => {
    hoisted.getOcrRuntimeEffectiveMemoryBytesMock.mockReturnValue(3 * 1024 ** 3);

    const res = await postToolInstall("ocr");

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error).toMatch(/Fast OCR remains available/i);
    expect(queue.getQueuedBundleIds()).not.toContain("ocr");
  });

  it("dedups a duplicate install POST of the active bundle (no second entry, same job)", async () => {
    const r1 = await postInstall("transcription");
    const jobId1 = JSON.parse(r1.body).jobId;
    await waitFor(() => hoisted.spawnCalls.length === 1);

    // POST the SAME bundle again while it is active.
    const r2 = await postInstall("transcription");
    expect(r2.statusCode).toBe(202);
    const body2 = JSON.parse(r2.body);
    expect(body2.queued).toBe(false);
    // Returns the in-flight job id, not a new one.
    expect(body2.jobId).toBe(jobId1);

    await tick();
    expect(hoisted.spawnCalls.length).toBe(1);
  });

  it("auto-starts the next queued bundle when the running install finishes", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const r2 = await postInstall("face-detection");
    expect(JSON.parse(r2.body).queued).toBe(true);

    // The running install finishes successfully.
    hoisted.spawnCalls[0].emit("close", 0);

    // The queued face-detection install auto-starts.
    await waitFor(() => hoisted.spawnCalls.length === 2);
    expect(hoisted.spawnCalls[1].bundleId).toBe("face-detection");

    const bundles = await getFeatures();
    expect(bundles.find((b) => b.id === "face-detection")?.status).toBe("installing");

    // Cleanup: let the second install finish too.
    hoisted.spawnCalls[1].emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);
  });

  it("retries a queued install after another replica releases the shared lease", async () => {
    // Simulate an offline import in progress by holding the install lock.
    expect(acquireInstallLock("__import__")).toBe(true);

    const res = await postInstall("transcription");
    expect(res.statusCode).toBe(202);
    expect(JSON.parse(res.body).queued).toBe(true);

    // pump() could not acquire the held lock, so nothing spawned.
    await tick();
    expect(hoisted.spawnCalls.length).toBe(0);
    const queuedBundles = await getFeatures();
    expect(queuedBundles.find((b) => b.id === "transcription")?.status).toBe("queued");

    // The other owner finishes. No request-local callback runs in this API
    // process, so its bounded retry must notice the released shared lease.
    releaseInstallLock();

    await waitFor(() => hoisted.spawnCalls.length === 1, 3_000);
    expect(hoisted.spawnCalls[0].bundleId).toBe("transcription");

    // Cleanup.
    hoisted.spawnCalls[0].emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);
  });

  it("fails the queued install if lease acquisition throws an error", async () => {
    const acquireSpy = vi.spyOn(
      await import("../../../apps/api/src/lib/feature-status.js"),
      "acquireInstallLock",
    );
    acquireSpy.mockImplementationOnce(() => {
      throw new Error("Simulated lease acquisition failure");
    });

    const res = await postInstall("transcription");
    expect(res.statusCode).toBe(500);

    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);
    const logCall = hoisted.logErrorWithCausesMock.mock.calls.find(
      (c) => c[2] === "[feature-install-queue] Install lease acquisition failed",
    );
    expect(logCall).toBeDefined();
    expect(logCall?.[1].err.message).toBe("Simulated lease acquisition failure");

    acquireSpy.mockRestore();
  });

  it("cancels pre-mutation queued work on every replica but allows a new request", async () => {
    // Hold the shared lease as reset/uninstall would on another API replica.
    expect(acquireInstallLock("__reset__")).toBe(true);
    const staleRequest = await postInstall("transcription");
    expect(staleRequest.statusCode).toBe(202);
    expect(JSON.parse(staleRequest.body).queued).toBe(true);

    advanceAiMutationEpoch();
    releaseInstallLock();

    await waitFor(() => queue.peekQueue() === null, 3_000);
    expect(hoisted.spawnCalls).toHaveLength(0);

    // A request submitted after the epoch publication is intentionally new
    // work and must be allowed to run once the destructive owner is gone.
    const freshRequest = await postInstall("transcription");
    expect(freshRequest.statusCode).toBe(202);
    await waitFor(() => hoisted.spawnCalls.length === 1);
    expect(hoisted.spawnCalls[0].bundleId).toBe("transcription");

    hoisted.spawnCalls[0].emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);
  });

  it("completes without duplicate work when another replica installed the queued bundle", async () => {
    expect(acquireInstallLock("__other_replica__")).toBe(true);
    const response = await postInstall("transcription");
    expect(JSON.parse(response.body).queued).toBe(true);

    markInstalled("transcription", "2.1.0", []);
    releaseInstallLock();

    await waitFor(() => queue.peekQueue() === null, 3_000);
    expect(hoisted.spawnCalls).toHaveLength(0);
  });

  // ── Installer child output and failure surfaces ──────────────────

  interface FeatureDetail {
    id: string;
    status: string;
    progress: {
      percent: number;
      stage: string;
      bytes?: number;
      total?: number;
    } | null;
    error: string | null;
  }

  async function getFeatureDetail(bundleId: string): Promise<FeatureDetail | undefined> {
    const res = await app.inject({ method: "GET", url: "/api/v1/features", headers: auth() });
    const bundles = JSON.parse(res.body).bundles as FeatureDetail[];
    return bundles.find((b) => b.id === bundleId);
  }

  it("returns 404 for an install of an unknown bundle id", async () => {
    const res = await postInstall("definitely-not-a-bundle");
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toBe("Unknown bundle: definitely-not-a-bundle");
    expect(hoisted.spawnMock).not.toHaveBeenCalled();
  });

  it("returns 404 for a tool install when the tool needs no bundles", async () => {
    const res = await postToolInstall("not-a-real-tool");
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toBe(
      "No feature bundles required for tool: not-a-real-tool",
    );
  });

  it("surfaces JSON progress frames from the installer's stderr", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    child.stderr.emit(
      "data",
      Buffer.from('{"progress": 42, "stage": "Downloading weights"}\nplain pip noise\n'),
    );
    let detail = await getFeatureDetail("transcription");
    expect(detail?.status).toBe("installing");
    expect(detail?.progress).toEqual({ percent: 42, stage: "Downloading weights" });

    // A frame split across two chunks only applies once its newline arrives,
    // and a frame without a stage falls back to an empty string.
    child.stderr.emit("data", Buffer.from('{"progress": 7'));
    detail = await getFeatureDetail("transcription");
    expect(detail?.progress).toEqual({ percent: 42, stage: "Downloading weights" });
    child.stderr.emit("data", Buffer.from("1}\n"));
    detail = await getFeatureDetail("transcription");
    expect(detail?.progress).toEqual({ percent: 71, stage: "" });

    child.emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);
  });

  it("forwards a download frame's byte counts to the feature state and the stream", async () => {
    // #1050: the web client's ETA divides bytes left by the rate of bytes
    // moved, so a download frame has to carry both numbers through the
    // in-memory state a reload reads and the SSE payload a live tab reads.
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];
    hoisted.progressUpdates.length = 0;

    child.stderr.emit(
      "data",
      Buffer.from(
        '{"progress": 55, "stage": "Downloading... 2.0 GB", "bytes": 2000, "total": 5000}\n',
      ),
    );

    const detail = await getFeatureDetail("transcription");
    expect(detail?.progress).toEqual({
      percent: 55,
      stage: "Downloading... 2.0 GB",
      bytes: 2000,
      total: 5000,
    });
    expect(hoisted.progressUpdates.at(-1)).toMatchObject({ bytes: 2000, total: 5000 });

    // A verify frame parks the percent at a stage marker, so the byte fields
    // must not survive it and the client has to drop the estimate.
    child.stderr.emit("data", Buffer.from('{"progress": 86, "stage": "Verifying integrity..."}\n'));
    const verifying = await getFeatureDetail("transcription");
    expect(verifying?.progress).toEqual({ percent: 86, stage: "Verifying integrity..." });

    child.emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);
  });

  it("prefers the installer's structured JSON error over raw stderr on failure", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    child.stderr.emit(
      "data",
      Buffer.from('Collecting torch\n{"error": "No matching distribution found for torch"}\n'),
    );
    child.emit("close", 1);
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.status).toBe("error");
    expect(detail?.error).toBe("No matching distribution found for torch");

    // (1) Check that non-OCR bundle installs log the failure
    await waitFor(() => hoisted.logErrorWithCausesMock.mock.calls.length > 0);
    const logCall = hoisted.logErrorWithCausesMock.mock.calls.find(
      (c) => c[2] === "[feature-install] Bundle installation failed",
    );
    expect(logCall).toBeDefined();
    expect(logCall?.[1].err.message).toBe("No matching distribution found for torch");
  });

  it("maps exit code 137 to an out-of-memory explanation", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);

    hoisted.spawnCalls[0].emit("close", 137);
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.status).toBe("error");
    expect(detail?.error).toMatch(/insufficient memory/i);
    expect(detail?.error).toMatch(/mem_limit/);
  });

  it("maps a SIGKILL from the OOM killer to the out-of-memory explanation (#4884)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    // pip's progress on stdout must not replace the memory hint.
    child.stdout.emit("data", Buffer.from("Collecting torch\n"));
    child.emit("close", null, "SIGKILL");
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.status).toBe("error");
    expect(detail?.error).toMatch(/insufficient memory/i);
    expect(detail?.error).toMatch(/mem_limit/);
  });

  it("names the signal when the installer is stopped by one (#4884)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);

    hoisted.spawnCalls[0].emit("close", null, "SIGTERM");
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.error).toBe("Install was stopped by signal SIGTERM");
  });

  it("filters progress-bar noise out of the reported failure lines", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    const stderrDump = [
      "\u001b[31mcolored progress bar\u001b[0m",
      "━━━━━━━━━━━━━━━━━━",
      " 45%|#########                ",
      "pthread_setaffinity_np failed",
      "ERROR: pip install crashed",
      "OSError: [Errno 28] No space left on device",
      "",
    ].join("\n");
    child.stderr.emit("data", Buffer.from(stderrDump));
    child.emit("close", 1);
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.status).toBe("error");
    expect(detail?.error).toBe(
      "ERROR: pip install crashed\nOSError: [Errno 28] No space left on device",
    );
  });

  it("falls back to the installer's stdout when stderr has no usable lines", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    child.stdout.emit("data", Buffer.from("bootstrap failed before pip started\n"));
    child.emit("close", 2);
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.error).toBe("bootstrap failed before pip started");
  });

  it("reports the bare exit code when the installer dies silently", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);

    hoisted.spawnCalls[0].emit("close", 5);
    await waitFor(() => queue.getActiveBundleId() === null);

    const detail = await getFeatureDetail("transcription");
    expect(detail?.error).toBe("Install failed with exit code 5");
  });

  it("keeps the spawn-failure error when the duplicate close event follows", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];

    child.emit("error", new Error("ENOENT"));
    await waitFor(() => queue.getActiveBundleId() === null);
    let detail = await getFeatureDetail("transcription");
    expect(detail?.error).toBe("Failed to spawn install process: ENOENT");

    // A failed spawn fires BOTH error and close; the once-guard must ignore
    // the second event instead of rewriting the error or double-releasing.
    child.emit("close", 1);
    detail = await getFeatureDetail("transcription");
    expect(detail?.error).toBe("Failed to spawn install process: ENOENT");
  });

  it("watchdog kills a silent installer and reports a retryable stall error", async () => {
    const originalStall = env.INSTALL_STALL_MS;
    const originalMax = env.INSTALL_MAX_MS;
    env.INSTALL_STALL_MS = 1;
    env.INSTALL_MAX_MS = 0;
    const intervalCallbacks: Array<() => void> = [];
    const fakeTimer = { ref: () => {}, unref: () => {} } as unknown as NodeJS.Timeout;
    // Capture periodic callbacks (install-lock heartbeat + watchdog) so the
    // 30s watchdog tick can be driven synchronously instead of waited on.
    vi.stubGlobal("setInterval", (handler: () => void): NodeJS.Timeout => {
      intervalCallbacks.push(handler);
      return fakeTimer;
    });

    try {
      const res = await postInstall("transcription");
      expect(res.statusCode).toBe(202);
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];

      // Let the 1ms stall budget lapse, then run every captured tick.
      await tick();
      for (const callback of intervalCallbacks) callback();

      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      let detail = await getFeatureDetail("transcription");
      expect(detail?.status).toBe("error");
      expect(detail?.error).toMatch(/no progress/i);

      // When the kill lands, the close handler must keep the watchdog's
      // reason rather than reporting a generic signal death.
      child.emit("close", 1);
      await waitFor(() => queue.getActiveBundleId() === null);
      detail = await getFeatureDetail("transcription");
      expect(detail?.status).toBe("error");
      expect(detail?.error).toMatch(/no progress/i);
    } finally {
      vi.unstubAllGlobals();
      env.INSTALL_STALL_MS = originalStall;
      env.INSTALL_MAX_MS = originalMax;
    }
  });

  // #4821: a failed install used to send nothing, so failures were invisible.
  function bundleActions(bundleId: string) {
    return hoisted.trackEventMock.mock.calls
      .filter((c) => c[0] === "ai_bundle_action" && c[1]?.bundle_id === bundleId)
      .map((c) => c[1] as Record<string, unknown>);
  }

  it("tracks the start and an out-of-memory failure of a venv install, and reports it (#4821)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    hoisted.spawnCalls[0].emit("close", 137);
    await waitFor(() => queue.getActiveBundleId() === null);

    const actions = bundleActions("transcription");
    expect(actions.map((a) => a.action)).toEqual(["install_started", "install_failed"]);
    expect(actions[0].duration_ms).toBe(0);
    expect(actions[1]).toMatchObject({ error_kind: "oom" });
    expect(typeof actions[1].duration_ms).toBe("number");
    // Never the raw message: it can carry paths and hostnames.
    expect(Object.keys(actions[1]).sort()).toEqual([
      "action",
      "bundle_id",
      "duration_ms",
      "error_kind",
    ]);

    expect(hoisted.reportErrorMock).toHaveBeenCalledTimes(1);
    const [err, ctx] = hoisted.reportErrorMock.mock.calls[0];
    expect(ctx).toEqual({ source: "ai-install", subsystem: "transcription" });
    expect(err).toMatchObject({
      name: "SafeError",
      message: "AI bundle install failed",
      code: "AI_INSTALL_OOM",
      kind: "operational",
    });
  });

  it("classifies a structured installer error by its cause (#4821)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];
    child.stderr.emit(
      "data",
      Buffer.from('{"error": "SHA256 checksum mismatch for local file."}\n'),
    );
    child.emit("close", 1);
    await waitFor(() => queue.getActiveBundleId() === null);

    expect(bundleActions("transcription").at(-1)).toMatchObject({
      action: "install_failed",
      error_kind: "checksum",
    });
    expect(hoisted.reportErrorMock.mock.calls[0][0]).toMatchObject({
      code: "AI_INSTALL_CHECKSUM",
    });
  });

  it("tracks a spawn failure once even though close follows it (#4821)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    const child = hoisted.spawnCalls[0];
    child.emit("error", Object.assign(new Error("spawn python3 ENOENT"), { code: "ENOENT" }));
    child.emit("close", 1);
    await waitFor(() => queue.getActiveBundleId() === null);

    const failed = bundleActions("transcription").filter((a) => a.action === "install_failed");
    expect(failed).toEqual([expect.objectContaining({ error_kind: "other" })]);
    expect(hoisted.reportErrorMock).toHaveBeenCalledTimes(1);
  });

  it("tracks a watchdog kill as a timeout (#4821)", async () => {
    const originalStall = env.INSTALL_STALL_MS;
    const originalMax = env.INSTALL_MAX_MS;
    env.INSTALL_STALL_MS = 1;
    env.INSTALL_MAX_MS = 0;
    const intervalCallbacks: Array<() => void> = [];
    const fakeTimer = { ref: () => {}, unref: () => {} } as unknown as NodeJS.Timeout;
    vi.stubGlobal("setInterval", (handler: () => void): NodeJS.Timeout => {
      intervalCallbacks.push(handler);
      return fakeTimer;
    });
    try {
      await postInstall("transcription");
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];
      await tick();
      for (const callback of intervalCallbacks) callback();
      // The SIGKILL escalation must not read as the OOM killer.
      child.emit("close", null, "SIGKILL");
      await waitFor(() => queue.getActiveBundleId() === null);
      expect(bundleActions("transcription").at(-1)).toMatchObject({
        action: "install_failed",
        error_kind: "timeout",
      });
      const detail = await getFeatureDetail("transcription");
      expect(detail?.error).not.toMatch(/insufficient memory/i);
    } finally {
      vi.unstubAllGlobals();
      env.INSTALL_STALL_MS = originalStall;
      env.INSTALL_MAX_MS = originalMax;
    }
  });

  it("tracks a successful install without a failure event (#4821)", async () => {
    await postInstall("transcription");
    await waitFor(() => hoisted.spawnCalls.length === 1);
    hoisted.spawnCalls[0].emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);

    expect(bundleActions("transcription").map((a) => a.action)).toEqual([
      "install_started",
      "installed",
    ]);
    expect(hoisted.reportErrorMock).not.toHaveBeenCalled();
  });

  it("tracks a failed OCR runtime install (#4821)", async () => {
    hoisted.downloadVerifiedRuntimeReleaseMock.mockRejectedValueOnce(
      Object.assign(new Error("write failed"), { code: "ENOSPC" }),
    );
    await postInstall("ocr");
    await waitFor(() => bundleActions("ocr").some((a) => a.action === "install_failed"));

    expect(bundleActions("ocr").map((a) => a.action)).toEqual([
      "install_started",
      "install_failed",
    ]);
    expect(bundleActions("ocr")[1]).toMatchObject({ error_kind: "disk" });
  });

  it("refreshes created_at on the reserved jobs row when a queued bundle starts installing (#2819)", async () => {
    const { db, schema } = await import("../../../apps/api/src/db/index.js");
    const { eq } = await import("drizzle-orm");
    const { runSystemJob, SYSTEM_JOBS } = await import("../../../apps/api/src/jobs/system-jobs.js");

    const r1 = await postInstall("transcription");
    expect(JSON.parse(r1.body).queued).toBe(false);
    await waitFor(() => hoisted.spawnCalls.length === 1);

    const r2 = await postInstall("face-detection");
    const { jobId: queuedJobId, queued } = JSON.parse(r2.body) as {
      jobId: string;
      queued: boolean;
    };
    expect(queued).toBe(true);

    const r3 = await postInstall("ocr");
    const { jobId: queuedOcrJobId, queued: ocrQueued } = JSON.parse(r3.body) as {
      jobId: string;
      queued: boolean;
    };
    expect(ocrQueued).toBe(true);

    // Backdate both queued rows to 65 minutes ago to simulate waiting >1h behind an earlier install.
    const staleCreatedAt = new Date(Date.now() - 65 * 60_000);
    await db
      .update(schema.jobs)
      .set({ createdAt: staleCreatedAt })
      .where(eq(schema.jobs.id, queuedJobId));
    await db
      .update(schema.jobs)
      .set({ createdAt: staleCreatedAt })
      .where(eq(schema.jobs.id, queuedOcrJobId));

    // Periodic orphan reconciliation must not fail the queued install rows while they are queued.
    await runSystemJob({ name: SYSTEM_JOBS.jobReconciliation } as never);
    const [queuedBeforeStart] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, queuedJobId));
    expect(queuedBeforeStart?.status).toBe("queued");
    expect(queuedBeforeStart?.createdAt.getTime()).toBe(staleCreatedAt.getTime());
    const [queuedOcrBeforeStart] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, queuedOcrJobId));
    expect(queuedOcrBeforeStart?.status).toBe("queued");
    expect(queuedOcrBeforeStart?.createdAt.getTime()).toBe(staleCreatedAt.getTime());

    // Finish the first install so pump() starts face-detection.
    const beforeFaceStartMs = Date.now() - 5_000;
    hoisted.spawnCalls[0].emit("close", 0);
    await waitFor(() => hoisted.spawnCalls.length === 2);

    await vi.waitFor(async () => {
      const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, queuedJobId));
      expect(row?.createdAt.getTime()).toBeGreaterThanOrEqual(beforeFaceStartMs);
    });

    // Finish face-detection so pump() starts ocr (startOcrInstall path).
    const beforeOcrStartMs = Date.now() - 5_000;
    hoisted.spawnCalls[1].emit("close", 0);
    await waitFor(() => queue.getActiveBundleId() === null);

    await vi.waitFor(async () => {
      const [ocrRowAfterComplete] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, queuedOcrJobId));
      expect(ocrRowAfterComplete?.status).toBe("completed");
      expect(ocrRowAfterComplete?.createdAt.getTime()).toBeGreaterThanOrEqual(beforeOcrStartMs);
    });
  });

  it("logs a warning and still starts the installer when refreshing created_at fails (#2819)", async () => {
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const warnSpy = vi.spyOn(logger, "warn");
    hoisted.failRefreshStream.value = true;

    try {
      const res = await postInstall("transcription");
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body) as { jobId: string };

      await waitFor(() => hoisted.spawnCalls.length === 1);
      await vi.waitFor(() => {
        expect(warnSpy).toHaveBeenCalledWith(
          expect.objectContaining({ jobId, err: expect.any(Error) }),
          "could not refresh feature install reservation timestamp",
        );
      });

      hoisted.spawnCalls[0].emit("close", 0);
      await waitFor(() => queue.getActiveBundleId() === null);
    } finally {
      warnSpy.mockRestore();
    }
  });

  describe("cancel (#4763)", () => {
    async function postCancel(bundleId: string) {
      return app.inject({
        method: "POST",
        url: `/api/v1/admin/features/${bundleId}/install/cancel`,
        headers: auth(),
      });
    }

    async function jobStatus(jobId: string): Promise<string | undefined> {
      const { db, schema } = await import("../../../apps/api/src/db/index.js");
      const { eq } = await import("drizzle-orm");
      const [row] = await db
        .select({ status: schema.jobs.status })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, jobId));
      return row?.status;
    }

    it("stops a running install mid-download, settles the job as canceled, and starts the next", async () => {
      const r1 = await postInstall("transcription");
      const { jobId } = JSON.parse(r1.body) as { jobId: string };
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];
      emitInstallerLine(child, { progress: 40, stage: "Downloading... 1.0 GB" });
      const r2 = await postInstall("face-detection");
      expect(JSON.parse(r2.body).queued).toBe(true);

      const res = await postCancel("transcription");
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ canceled: true, jobId });
      expect(child.kill).toHaveBeenCalledWith("SIGINT");

      // The installer cleans up and exits non-zero on SIGINT.
      child.emit("close", 1, null);
      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("canceled"));
      const detail = await getFeatureDetail("transcription");
      expect(detail?.status).toBe("not_installed");
      expect(detail?.error ?? null).toBeNull();
      expect(hoisted.reportErrorMock).not.toHaveBeenCalled();

      await waitFor(() => hoisted.spawnCalls.length === 2);
      expect(hoisted.spawnCalls[1].bundleId).toBe("face-detection");
      hoisted.spawnCalls[1].emit("close", 0);
      await waitFor(() => queue.getActiveBundleId() === null);
    });

    it("refuses to stop an installer that holds the venv writer lock", async () => {
      await postInstall("transcription");
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];
      emitInstallerLine(child, { venvLock: "acquire" });
      await waitFor(() => child.stdin.writes.length === 1);

      const res = await postCancel("transcription");
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).code).toBe("FEATURE_INSTALL_BUSY");
      expect(child.kill).not.toHaveBeenCalled();

      // Once the installer hands the lock back, the cancel goes through.
      emitInstallerLine(child, { venvLock: "release" });
      expect((await postCancel("transcription")).statusCode).toBe(200);
      expect(child.kill).toHaveBeenCalledWith("SIGINT");
      child.emit("close", 1, null);
      await waitFor(() => queue.getActiveBundleId() === null);
    });

    it("never grants the venv lock to an installer canceled while it waited for it", async () => {
      hoisted.acquireVenvLockMock.mockImplementationOnce(realVenvLock.acquireVenvLock);
      await postInstall("transcription");
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];

      const runningJob = realVenvLock.tryAcquireVenvRead();
      expect(runningJob).not.toBeNull();
      emitInstallerLine(child, { venvLock: "acquire" });
      await tick();

      expect((await postCancel("transcription")).statusCode).toBe(200);
      runningJob?.();
      await tick();
      expect(child.stdin.writes).toEqual([]);
      const nextJob = realVenvLock.tryAcquireVenvRead();
      expect(nextJob).not.toBeNull();
      nextJob?.();

      child.emit("close", 1, null);
      await waitFor(() => queue.getActiveBundleId() === null);
    });

    it("drops a queued install so it never starts", async () => {
      await postInstall("transcription");
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const r2 = await postInstall("face-detection");
      const { jobId } = JSON.parse(r2.body) as { jobId: string };

      const res = await postCancel("face-detection");
      expect(res.statusCode).toBe(200);
      expect(await jobStatus(jobId)).toBe("canceled");
      expect(queue.getQueuedBundleIds()).toEqual([]);

      // The close handler pumps synchronously, so a surviving entry would
      // already have spawned here.
      hoisted.spawnCalls[0].emit("close", 0);
      await waitFor(() => queue.getActiveBundleId() === null);
      expect(hoisted.spawnCalls).toHaveLength(1);
    });

    it("cancels through the generic jobs cancel by the install job id", async () => {
      const { requestCancel } = await import("../../../apps/api/src/jobs/cancel.js");
      const res = await postInstall("transcription");
      const { jobId } = JSON.parse(res.body) as { jobId: string };
      await waitFor(() => hoisted.spawnCalls.length === 1);
      const child = hoisted.spawnCalls[0];

      expect(await requestCancel(jobId)).toBe(true);
      expect(child.kill).toHaveBeenCalledWith("SIGINT");
      child.emit("close", 1, null);
      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("canceled"));
      expect(await requestCancel(jobId)).toBe(false);
    });

    it("keeps an install that finished as the signal landed", async () => {
      const res = await postInstall("transcription");
      const { jobId } = JSON.parse(res.body) as { jobId: string };
      await waitFor(() => hoisted.spawnCalls.length === 1);

      expect((await postCancel("transcription")).statusCode).toBe(200);
      hoisted.spawnCalls[0].emit("close", 0, null);
      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("completed"));
    });

    it("answers 409 when the bundle is not installing and 404 for an unknown bundle", async () => {
      const idle = await postCancel("transcription");
      expect(idle.statusCode).toBe(409);
      expect(JSON.parse(idle.body).error).toMatch(/not installing/);
      expect((await postCancel("definitely-not-a-bundle")).statusCode).toBe(404);
    });

    async function holdOcrDownloadUntilAborted(): Promise<{
      signal: () => AbortSignal | undefined;
    }> {
      const { downloadVerifiedRuntimeRelease } = await import(
        "../../../apps/api/src/lib/ocr-runtime-install.js"
      );
      let signal: AbortSignal | undefined;
      vi.mocked(downloadVerifiedRuntimeRelease).mockImplementationOnce(
        (options) =>
          new Promise((_resolve, reject) => {
            signal = options.signal;
            signal?.addEventListener("abort", () => reject(signal?.reason), { once: true });
          }),
      );
      return { signal: () => signal };
    }

    it("stops a running Accurate OCR install mid-download, purges it, and starts the next (#4979)", async () => {
      const { purgeOcrRuntimeDownloads } = await import(
        "../../../apps/api/src/lib/ocr-runtime-install.js"
      );
      vi.mocked(purgeOcrRuntimeDownloads).mockClear();
      // A host without an OCR runtime target (macOS) reports that as the
      // bundle's error before any install, so compare against it.
      const errorBeforeInstall = (await getFeatureDetail("ocr"))?.error ?? null;
      const download = await holdOcrDownloadUntilAborted();
      const r1 = await postInstall("ocr");
      const { jobId } = JSON.parse(r1.body) as { jobId: string };
      await waitFor(() => download.signal() !== undefined);
      const r2 = await postInstall("face-detection");
      expect(JSON.parse(r2.body).queued).toBe(true);

      const res = await postCancel("ocr");
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ canceled: true, jobId });
      expect(download.signal()?.aborted).toBe(true);

      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("canceled"));
      expect(purgeOcrRuntimeDownloads).toHaveBeenCalledOnce();
      expect(hoisted.runOcrRuntimeInstallerMock).not.toHaveBeenCalled();
      const detail = await getFeatureDetail("ocr");
      expect(detail?.error ?? null).toBe(errorBeforeInstall);
      expect(hoisted.reportErrorMock).not.toHaveBeenCalled();
      expect(
        hoisted.trackEventMock.mock.calls.some(
          (c) => c[1]?.bundle_id === "ocr" && c[1]?.action === "install_failed",
        ),
      ).toBe(false);

      await waitFor(() => hoisted.spawnCalls.length === 1);
      expect(hoisted.spawnCalls[0].bundleId).toBe("face-detection");
      hoisted.spawnCalls[0].emit("close", 0);
      await waitFor(() => queue.getActiveBundleId() === null);
    });

    it("cancels a running Accurate OCR install through the generic jobs cancel (#4979)", async () => {
      const { requestCancel } = await import("../../../apps/api/src/jobs/cancel.js");
      const download = await holdOcrDownloadUntilAborted();
      const res = await postInstall("ocr");
      const { jobId } = JSON.parse(res.body) as { jobId: string };
      await waitFor(() => download.signal() !== undefined);

      expect(await requestCancel(jobId)).toBe(true);
      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("canceled"));
      await waitFor(() => queue.getActiveBundleId() === null);
      expect(await requestCancel(jobId)).toBe(false);
    });

    it("refuses to cancel an Accurate OCR install once it is activating the runtime (#4979)", async () => {
      let finishActivation: (() => void) | undefined;
      hoisted.runOcrRuntimeInstallerMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishActivation = () => resolve({ family: "ocr", generation: "test-generation" });
          }),
      );
      const install = await postInstall("ocr");
      const { jobId } = JSON.parse(install.body) as { jobId: string };
      await waitFor(() => finishActivation !== undefined);

      const res = await postCancel("ocr");
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).code).toBe("FEATURE_INSTALL_BUSY");

      finishActivation?.();
      await waitFor(() => queue.getActiveBundleId() === null);
      await vi.waitFor(async () => expect(await jobStatus(jobId)).toBe("completed"));
    });
  });
});
