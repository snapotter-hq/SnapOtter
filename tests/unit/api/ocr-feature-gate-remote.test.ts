import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_VERSION } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #6465: the OCR bundle gate kept the local-or-remote check after #6425,
// so the MCP catalog and GET /api/v1/features called Accurate OCR installed in
// setups where the dispatcher refuses the job.

const OCR_TARGET = "linux-amd64-cpu-py312";

const WORKER_RUNTIME = {
  available: true,
  protocolVersion: 1,
  generation: "gen-remote",
  artifactVersion: "1.2.3",
  target: OCR_TARGET,
  qualities: ["balanced"],
  providers: ["CUDAExecutionProvider"],
  models: ["pp-ocrv5-server-det"],
  searchablePdf: true,
  snapotterVersion: APP_VERSION,
};

const LOCAL_RUNTIME = {
  available: true,
  status: "ready",
  qualities: ["balanced", "best"],
  providers: ["CPUExecutionProvider"],
  installedLanguages: [],
  searchablePdf: true,
  descriptor: { generation: "gen-local", artifact: { target: OCR_TARGET, version: "9.9.9" } },
};

const LOCAL_MISSING = {
  available: false,
  status: "missing",
  reason: "descriptor-missing",
  qualities: [],
  providers: [],
};

type WorkerState = "runtime" | "no-runtime" | "down";
type Fallback = "local" | "none";

describe("OCR bundle gate with a remote AI worker (#6465)", () => {
  let tempDir: string;
  let ocrRuntime: Record<string, unknown>;
  const closers: Array<() => Promise<void>> = [];

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-ocr-remote-gate-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    const manifestPath = join(tempDir, "feature-manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ bundles: {} }));
    ocrRuntime = { available: false, reason: "not-installed" };

    const server = createServer((req, res) => {
      if (req.url !== "/v1/capabilities") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          protocolVersion: 1,
          profile: "ai",
          bundles: {},
          installedBundles: [],
          gpu: true,
          gpuFrameworks: { torch: false, onnx: true, ctranslate2: false },
          ocrRuntime,
        }),
      );
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    closers.push(
      () =>
        new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        }),
    );
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    vi.stubEnv("DATA_DIR", tempDir);
    vi.stubEnv("FEATURE_MANIFEST_PATH", manifestPath);
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("AI_REMOTE_TOKEN", `ocr-gate-${randomUUID()}`);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    // A source checkout ships no trust store, and without one the server
    // refuses every local OCR install.
    const trustStorePath = join(tempDir, "ocr-runtime-trust.json");
    writeFileSync(
      trustStorePath,
      JSON.stringify({
        schemaVersion: 1,
        keys: [{ keyId: "test-key", algorithm: "ed25519", publicKey: "test-public-key" }],
      }),
    );
    vi.stubEnv("SNAPOTTER_OCR_RUNTIME_TRUST_STORE", trustStorePath);
    vi.resetModules();
  });

  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
    vi.doUnmock("@snapotter/ai");
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /**
   * No test host has an Accurate OCR pack, and what a host without one reports
   * depends on its OS and memory, so both local answers are stubbed in.
   */
  function stubLocalRuntime(installed: boolean, memoryBytes = 16 * 1024 ** 3): void {
    vi.doMock("@snapotter/ai", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@snapotter/ai")>()),
      getOcrRuntimeCapability: () => (installed ? LOCAL_RUNTIME : LOCAL_MISSING),
      selectOcrRuntimeTarget: () => OCR_TARGET,
      getOcrRuntimeEffectiveMemoryBytes: () => memoryBytes,
    }));
  }

  /** Make the manifest ask for 8 GiB before it lets Accurate OCR install here. */
  function requireOcrMemory(): void {
    writeFileSync(
      join(tempDir, "feature-manifest.json"),
      JSON.stringify({
        bundles: {
          ocr: { models: [], targets: { [OCR_TARGET]: { minimumMemoryBytes: 8 * 1024 ** 3 } } },
        },
      }),
    );
  }

  /**
   * A runtime that was activated on this host's data volume but cannot run:
   * the descriptor file is real, the verdict on it is stubbed (#6522).
   */
  function stubUnusableLocalRuntime(
    verdict: { status: "invalid" | "incompatible"; reason: string },
    host: { target?: string | null; memoryBytes?: number | Error } = {},
  ): void {
    const memory = host.memoryBytes ?? 16 * 1024 ** 3;
    const active = join(tempDir, "ai", "v3", "active");
    mkdirSync(active, { recursive: true });
    writeFileSync(join(active, "ocr.json"), "{}");
    vi.doMock("@snapotter/ai", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@snapotter/ai")>()),
      getOcrRuntimeCapability: () => ({ ...LOCAL_MISSING, ...verdict }),
      selectOcrRuntimeTarget: () => (host.target === undefined ? OCR_TARGET : host.target),
      getOcrRuntimeEffectiveMemoryBytes: () => {
        if (memory instanceof Error) throw memory;
        return memory;
      },
    }));
  }

  async function load(worker: WorkerState = "no-runtime", options?: { probe?: boolean }) {
    if (worker === "runtime") ocrRuntime = WORKER_RUNTIME;
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const capability = await import("../../../apps/api/src/lib/ocr-capability.js");
    const featureStatus = await import("../../../apps/api/src/lib/feature-status.js");
    bridge.resetRemoteAiStateForTests();
    featureStatus.invalidateCache();
    if (worker === "down") for (const close of closers.splice(0)) await close();
    if (options?.probe !== false) await bridge.refreshRemoteAiCapabilities({ force: true });
    const ocrState = () => featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    return { capability, featureStatus, ocrState };
  }

  it("refuses when the worker has no runtime and fallback is off, even with a runtime here", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(true);
    const { capability, featureStatus, ocrState } = await load("no-runtime");

    expect(capability.readOcrCapability()).toMatchObject({
      available: false,
      reason: "remote-runtime-missing",
    });
    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-bundle-missing");
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    // The local install itself is still there for the installer and preload.
    expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(true);
    expect(featureStatus.isLocalFeatureInstalled("ocr")).toBe(true);
    expect(featureStatus.featureGateErrorFields("ocr")).toEqual({
      compatibilityReason: "remote-bundle-missing",
      guidance: expect.stringContaining("AI_REMOTE_FALLBACK=local"),
    });

    expect(ocrState()).toMatchObject({
      status: "error",
      error: expect.stringMatching(/remote AI worker.*Accurate OCR.*AI_REMOTE_FALLBACK=none/),
      compatibility: "compatible",
      compatibilityReason: "remote-bundle-missing",
      installedVersion: "9.9.9",
      availableQualities: ["fast"],
    });
  });

  it("keeps the OCR tools themselves available, since Fast OCR needs no pack", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(true);
    const { featureStatus } = await load("no-runtime");

    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    expect(featureStatus.isToolInstalled("ocr")).toBe(true);
    expect(featureStatus.isToolInstalled("ocr-pdf")).toBe(true);
    expect(featureStatus.getFirstMissingBundleForTool("ocr")).toBeNull();
  });

  it("runs here when the worker has no runtime and fallback is on", async () => {
    stubLocalRuntime(true);
    const { capability, featureStatus, ocrState } = await load("no-runtime");

    expect(capability.readOcrCapability()).toMatchObject({ available: true });
    expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
    expect(featureStatus.featureGateErrorFields("ocr")).toEqual({});
    expect(ocrState()).toMatchObject({
      status: "installed",
      error: null,
      installedVersion: "9.9.9",
      localInstalledVersion: "9.9.9",
      remoteInstalled: false,
      remoteInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      healthyGeneration: "gen-local",
      availableQualities: ["fast", "balanced", "best"],
    });
  });

  it("names the worker when neither side has a runtime and fallback is off", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(false);
    const { featureStatus, ocrState } = await load("no-runtime");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-bundle-missing");
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    expect(ocrState()).toMatchObject({
      status: "not_installed",
      error: expect.stringMatching(/remote AI worker.*Accurate OCR.*AI_REMOTE_FALLBACK=none/),
      installedVersion: null,
      availableQualities: ["fast"],
    });
  });

  it("reads as an ordinary missing pack when neither side has a runtime and fallback is on", async () => {
    stubLocalRuntime(false);
    const { featureStatus, ocrState } = await load("no-runtime");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("not-installed");
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    expect(featureStatus.featureGateErrorFields("ocr")).toEqual({});
    expect(ocrState()).toMatchObject({
      status: "not_installed",
      error: null,
      availableQualities: ["fast"],
    });
  });

  it("runs here when the worker is down and fallback is on", async () => {
    stubLocalRuntime(true);
    const { featureStatus, ocrState } = await load("down");

    expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
    expect(ocrState()).toMatchObject({
      status: "installed",
      error: null,
      availableQualities: ["fast", "balanced", "best"],
    });
  });

  it("reports the outage when the worker is down and fallback is off, even with a runtime here", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(true);
    const { featureStatus, ocrState } = await load("down");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unreachable");
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(true);
    expect(featureStatus.featureGateErrorFields("ocr")).toEqual({
      compatibilityReason: "remote-unreachable",
      guidance: expect.stringMatching(/unreachable.*AI_REMOTE_URL and AI_REMOTE_TOKEN/),
    });
    expect(ocrState()).toMatchObject({
      status: "error",
      error: expect.stringMatching(/remote AI worker is unreachable/),
      compatibility: "compatible",
      compatibilityReason: "remote-unreachable",
      availableQualities: ["fast"],
    });
  });

  it.each<Fallback>(["local", "none"])(
    "reports the outage, not a missing pack, when the worker is down and nothing is installed here (fallback %s)",
    async (fallback) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      stubLocalRuntime(false);
      const { capability, featureStatus, ocrState } = await load("down");

      expect(capability.readOcrCapability()).toMatchObject({
        available: false,
        reason: "remote-unreachable",
      });
      expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unreachable");
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
      expect(ocrState()).toMatchObject({
        status: "not_installed",
        error: expect.stringMatching(/remote AI worker is unreachable/),
        // With fallback on, installing the pack locally still works; only an
        // explicit no-fallback refusal blocks the download.
        compatibilityReason: fallback === "none" ? "remote-unreachable" : "descriptor-missing",
        availableQualities: ["fast"],
      });
    },
  );

  it("keeps this host's own OCR incompatibility ahead of a worker outage", async () => {
    vi.doMock("@snapotter/ai", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@snapotter/ai")>()),
      getOcrRuntimeCapability: () => ({
        ...LOCAL_MISSING,
        reason: "unsupported-host",
      }),
      selectOcrRuntimeTarget: () => OCR_TARGET,
      getOcrRuntimeEffectiveMemoryBytes: () => 16 * 1024 ** 3,
    }));
    const { ocrState } = await load("down");

    expect(ocrState()).toMatchObject({
      status: "not_installed",
      error: expect.stringMatching(/remote AI worker is unreachable/),
      compatibility: "incompatible",
      compatibilityReason: "unsupported-host",
    });
  });

  it("reports the worker outage beside a descriptor-invalid OCR runtime with fallback off (#6549)", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubUnusableLocalRuntime({ status: "invalid", reason: "descriptor-invalid" });
    const { featureStatus, ocrState } = await load("down");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unreachable");
    expect(ocrState()).toMatchObject({
      status: "error",
      error: "OCR runtime descriptor is invalid",
      compatibility: "invalid",
      compatibilityReason: "remote-unreachable",
      availableQualities: ["fast"],
    });
  });

  it("reports the worker outage beside an incompatible OCR runtime with fallback off (#6549)", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubUnusableLocalRuntime({ status: "incompatible", reason: "unsupported-host" });
    const { ocrState } = await load("down");

    expect(ocrState()).toMatchObject({
      status: "error",
      error: "OCR accurate runtime is not supported on this host",
      compatibility: "incompatible",
      compatibilityReason: "remote-unreachable",
      availableQualities: ["fast"],
    });
  });

  it("keeps a reachable worker's OCR runtime reason ahead of an invalid local runtime (#6549)", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubUnusableLocalRuntime({ status: "invalid", reason: "descriptor-invalid" });
    ocrRuntime = { ...WORKER_RUNTIME, snapotterVersion: "0.0.1" };
    const { ocrState } = await load("no-runtime");

    expect(ocrState()).toMatchObject({
      status: "error",
      error: "OCR runtime descriptor is invalid",
      compatibility: "incompatible",
      compatibilityReason: "remote-ocr-version-mismatch",
      availableQualities: ["fast"],
    });
  });

  it.each<Fallback>(["local", "none"])(
    "counts the worker's runtime as installed whatever this host has (fallback %s)",
    async (fallback) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      stubLocalRuntime(false);
      const { featureStatus, ocrState } = await load("runtime");

      expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
      expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(false);
      expect(ocrState()).toMatchObject({
        status: "installed",
        error: null,
        installedVersion: "1.2.3",
        localInstalledVersion: null,
        localInstallPresent: false,
        localInstallBlocked: false,
        remoteInstalled: true,
        remoteInstalledVersion: "1.2.3",
        healthyGeneration: "gen-remote",
        availableQualities: ["fast", "balanced"],
      });
    },
  );

  it.each<Fallback>(["local", "none"])(
    "stays installed when this host and the worker both have a runtime (fallback %s)",
    async (fallback) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      stubLocalRuntime(true);
      const { featureStatus, ocrState } = await load("runtime");

      expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
      expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(true);
      expect(ocrState()).toMatchObject({
        status: "installed",
        error: null,
        installedVersion: "1.2.3",
        localInstalledVersion: "9.9.9",
        localInstallPresent: true,
        localInstallBlocked: false,
        remoteInstalled: true,
        remoteInstalledVersion: "1.2.3",
        compatibility: "compatible",
        compatibilityReason: null,
        missingDownloadBytes: 0,
        healthyGeneration: "gen-remote",
        availableQualities: ["fast", "balanced"],
      });
    },
  );

  it.each([
    ["descriptor-invalid", "invalid"],
    ["artifact-incompatible", "incompatible"],
  ] as const)(
    "reports a local runtime that cannot run (%s) beside a usable worker runtime (#6522)",
    async (reason, status) => {
      stubUnusableLocalRuntime({ status, reason });
      const { featureStatus, ocrState } = await load("runtime");

      expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(false);
      expect(ocrState()).toMatchObject({
        status: "installed",
        error: null,
        installedVersion: "1.2.3",
        localInstalledVersion: null,
        localInstallPresent: true,
        localInstallBlocked: false,
        remoteInstalled: true,
        healthyGeneration: "gen-remote",
      });
    },
  );

  it("marks a new local install blocked when this host has no OCR target (#6522)", async () => {
    stubUnusableLocalRuntime(
      { status: "incompatible", reason: "unsupported-host" },
      { target: null },
    );
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({
      status: "installed",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: true,
      remoteInstalled: true,
    });
  });

  it.each(["insufficient-memory", "memory-capacity-unknown"] as const)(
    "marks a new local install blocked when the runtime here reports %s (#6522)",
    async (reason) => {
      stubUnusableLocalRuntime({ status: "incompatible", reason });
      const { ocrState } = await load("runtime");

      expect(ocrState()).toMatchObject({
        status: "installed",
        localInstallPresent: true,
        localInstallBlocked: true,
      });
    },
  );

  it("marks a new local install blocked when the manifest asks for more memory than this host has (#6522)", async () => {
    requireOcrMemory();
    stubUnusableLocalRuntime(
      { status: "invalid", reason: "descriptor-invalid" },
      { memoryBytes: 4 * 1024 ** 3 },
    );
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({
      status: "installed",
      localInstallPresent: true,
      localInstallBlocked: true,
    });
  });

  it("marks a reinstall of a healthy local runtime blocked once the manifest outgrows this host (#6522)", async () => {
    requireOcrMemory();
    stubLocalRuntime(true, 4 * 1024 ** 3);
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({
      status: "installed",
      localInstalledVersion: "9.9.9",
      localInstallPresent: true,
      localInstallBlocked: true,
    });
  });

  it("marks a new local install blocked when the manifest needs a memory limit that cannot be read (#6522)", async () => {
    requireOcrMemory();
    stubUnusableLocalRuntime(
      { status: "invalid", reason: "descriptor-invalid" },
      { memoryBytes: new Error("cgroup limit unreadable") },
    );
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({ localInstallPresent: true, localInstallBlocked: true });
  });

  it("leaves a new local install open when no memory minimum applies, whatever the limit reads (#6522)", async () => {
    stubUnusableLocalRuntime(
      { status: "invalid", reason: "descriptor-invalid" },
      { memoryBytes: new Error("cgroup limit unreadable") },
    );
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({ localInstallPresent: true, localInstallBlocked: false });
  });

  it("marks a new local install blocked when the OCR trust store cannot be read (#6522)", async () => {
    vi.stubEnv("SNAPOTTER_OCR_RUNTIME_TRUST_STORE", join(tempDir, "no-trust-store.json"));
    stubUnusableLocalRuntime({ status: "invalid", reason: "descriptor-invalid" });
    const { ocrState } = await load("runtime");

    expect(ocrState()).toMatchObject({
      status: "installed",
      localInstallPresent: true,
      localInstallBlocked: true,
    });
  });

  it("reports a broken local runtime as present when no worker is configured (#6522)", async () => {
    vi.stubEnv("AI_REMOTE_URL", "");
    stubUnusableLocalRuntime({ status: "invalid", reason: "descriptor-invalid" });
    const { ocrState } = await load("no-runtime");

    expect(ocrState()).toMatchObject({
      status: "error",
      localInstalledVersion: null,
      localInstallPresent: true,
      localInstallBlocked: false,
      remoteInstalled: false,
    });
  });

  it("keeps a queued local install ahead of a usable worker runtime", async () => {
    stubLocalRuntime(false);
    const { featureStatus, ocrState } = await load("runtime");
    const queue = await import("../../../apps/api/src/lib/feature-install-queue.js");
    queue.enqueue({ bundleId: "ocr", jobId: "job-queued-ocr", mutationEpoch: "initial" });
    try {
      expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
      expect(ocrState()).toMatchObject({
        status: "queued",
        error: null,
        installedVersion: "1.2.3",
        localInstalledVersion: null,
        remoteInstalled: true,
        remoteInstalledVersion: "1.2.3",
        healthyGeneration: "gen-remote",
        availableQualities: ["fast", "balanced"],
      });
    } finally {
      queue.resetQueueState();
    }
  });

  it("keeps a failed local install ahead of a usable worker runtime", async () => {
    stubLocalRuntime(false);
    const { featureStatus, ocrState } = await load("runtime");
    featureStatus.setInstallProgress("ocr", null, "pack download failed");

    expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
    expect(ocrState()).toMatchObject({
      status: "error",
      error: "pack download failed",
      installedVersion: "1.2.3",
      localInstalledVersion: null,
      remoteInstalled: true,
      remoteInstalledVersion: "1.2.3",
      healthyGeneration: "gen-remote",
      availableQualities: ["fast", "balanced"],
    });
  });

  it("treats a worker runtime built for another SnapOtter version as no runtime", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(true);
    ocrRuntime = { ...WORKER_RUNTIME, snapotterVersion: "0.0.1" };
    const { featureStatus, ocrState } = await load("no-runtime");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-bundle-missing");
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    expect(ocrState()).toMatchObject({ status: "error", availableQualities: ["fast"] });
  });

  it("answers from this host until the worker has been probed", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(true);
    const { capability, featureStatus, ocrState } = await load("no-runtime", { probe: false });

    expect(capability.readOcrCapability()).toMatchObject({ available: true });
    expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
    expect(ocrState()).toMatchObject({
      status: "installed",
      error: null,
      availableQualities: ["fast", "balanced", "best"],
    });
  });

  it("keeps a failed local install's error ahead of the worker outage", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    stubLocalRuntime(false);
    const { featureStatus, ocrState } = await load("down");
    featureStatus.setInstallProgress("ocr", null, "pack download failed");

    expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unreachable");
    expect(ocrState()).toMatchObject({
      status: "error",
      error: "pack download failed",
      compatibilityReason: "remote-unreachable",
      availableQualities: ["fast"],
    });
  });

  it.each<WorkerState>(["no-runtime", "down"])(
    "reports the worker refusal beside a failed OCR install with fallback off (worker %s)",
    async (worker) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", "none");
      stubLocalRuntime(false);
      const { featureStatus, ocrState } = await load(worker);
      featureStatus.setInstallProgress("ocr", null, "pack download failed");

      expect(ocrState()).toMatchObject({
        status: "error",
        error: "pack download failed",
        // The worker has no runtime and fallback is off, so the gate reason
        // outranks the worker's own runtime verdict and hides Retry.
        compatibility: worker === "no-runtime" ? "incompatible" : "compatible",
        compatibilityReason:
          worker === "no-runtime" ? "remote-bundle-missing" : "remote-unreachable",
        availableQualities: ["fast"],
      });
    },
  );

  it.each([true, false])(
    "answers from this host alone when no worker is configured (runtime here: %s)",
    async (installed) => {
      vi.stubEnv("AI_REMOTE_URL", "");
      vi.stubEnv("AI_REMOTE_FALLBACK", "none");
      stubLocalRuntime(installed);
      const { featureStatus, ocrState } = await load("no-runtime");

      expect(featureStatus.getFeatureGateReason("ocr")).toBe(installed ? null : "not-installed");
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(installed);
      expect(ocrState()).toMatchObject({
        status: installed ? "installed" : "not_installed",
        error: null,
        availableQualities: installed ? ["fast", "balanced", "best"] : ["fast"],
      });
    },
  );

  // The one row where the gate and the ingress view differ on purpose: ingress
  // admits the job and the dispatcher raises the worker outage as its own 503.
  const DISPATCHER_OWNS_REFUSAL = "down/none/true";

  const rows: Array<[WorkerState, Fallback, boolean]> = [];
  for (const worker of ["runtime", "no-runtime", "down"] as const) {
    for (const fallback of ["local", "none"] as const) {
      for (const installed of [true, false]) rows.push([worker, fallback, installed]);
    }
  }

  it.each(rows)(
    "agrees with readOcrCapability (worker %s, fallback %s, runtime here: %s)",
    async (worker, fallback, installed) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      stubLocalRuntime(installed);
      const { capability, featureStatus } = await load(worker);

      const gateAllows = featureStatus.isFeatureInstalled("ocr");
      const ingressAllows = capability.readOcrCapability().available;
      if (`${worker}/${fallback}/${installed}` === DISPATCHER_OWNS_REFUSAL) {
        expect({ gateAllows, ingressAllows }).toEqual({ gateAllows: false, ingressAllows: true });
        return;
      }
      expect(gateAllows).toBe(ingressAllows);
    },
  );
});
