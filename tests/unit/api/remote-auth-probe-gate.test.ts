import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #6466: a worker that answers 401 or 403 was cached as unreachable, so
// the gate admitted a job for the local fallback that the bridge then refused
// with ai-remote-unauthorized.

const OCR_TARGET = "linux-amd64-cpu-py312";

const LOCAL_OCR_RUNTIME = {
  available: true,
  status: "ready",
  qualities: ["balanced", "best"],
  providers: ["CPUExecutionProvider"],
  installedLanguages: [],
  searchablePdf: true,
  descriptor: { generation: "gen-local", artifact: { target: OCR_TARGET, version: "9.9.9" } },
};

/** What the fake worker answers every request with. */
type WorkerAnswer = 200 | 401 | 403;

describe("remote AI worker that rejects the token (#6466)", () => {
  let tempDir: string;
  let answer: WorkerAnswer;
  let closeWorker: (() => Promise<void>) | null;

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-remote-auth-gate-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    const manifestPath = join(tempDir, "feature-manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ bundles: {} }));
    answer = 401;

    const server = createServer((req, res) => {
      // Drain the upload first, or the refusal reads as a dropped connection.
      req.resume();
      req.on("end", () => {
        if (answer !== 200) {
          res.writeHead(answer, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        if (req.url !== "/v1/capabilities") {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            profile: "ai",
            bundles: { "background-removal": {} },
            installedBundles: ["background-removal"],
            gpu: true,
            gpuFrameworks: { torch: false, onnx: true, ctranslate2: false },
          }),
        );
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    closeWorker = () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    vi.stubEnv("DATA_DIR", tempDir);
    vi.stubEnv("FEATURE_MANIFEST_PATH", manifestPath);
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("AI_REMOTE_TOKEN", `wrong-${randomUUID()}`);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    vi.resetModules();
  });

  afterEach(async () => {
    await closeWorker?.();
    closeWorker = null;
    vi.restoreAllMocks();
    vi.doUnmock("@snapotter/ai");
    vi.doUnmock("../../../apps/api/src/lib/cpu-features.js");
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(tempDir, { recursive: true, force: true });
  });

  /** No test host has an Accurate OCR pack, so the local runtime is stubbed in. */
  function stubLocalOcrRuntime(): void {
    vi.doMock("@snapotter/ai", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@snapotter/ai")>()),
      getOcrRuntimeCapability: () => LOCAL_OCR_RUNTIME,
      selectOcrRuntimeTarget: () => OCR_TARGET,
      getOcrRuntimeEffectiveMemoryBytes: () => 16 * 1024 ** 3,
    }));
  }

  async function load() {
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const capability = await import("../../../apps/api/src/lib/ocr-capability.js");
    const featureStatus = await import("../../../apps/api/src/lib/feature-status.js");
    bridge.resetRemoteAiStateForTests();
    featureStatus.invalidateCache();
    const state = (id: string) =>
      featureStatus.getFeatureStates().find((bundle) => bundle.id === id);
    return { bridge, capability, featureStatus, state };
  }

  /** Fails the test if the bridge hands the job to this host. */
  function watchLocalRuns(bridge: typeof import("../../../packages/ai/src/bridge.js")) {
    const prototype = bridge.PythonDispatcher.prototype as unknown as {
      runPerRequest: () => Promise<{ stdout: string; stderr: string }>;
      dispatcherRun: () => Promise<{ stdout: string; stderr: string }> | null;
    };
    const local = { stdout: JSON.stringify({ success: true }), stderr: "" };
    return [
      vi.spyOn(prototype, "runPerRequest").mockResolvedValue(local),
      vi.spyOn(prototype, "dispatcherRun").mockReturnValue(null),
    ];
  }

  function removeBackground(bridge: typeof import("../../../packages/ai/src/bridge.js")) {
    const inputPath = join(tempDir, "in.png");
    writeFileSync(inputPath, Buffer.from("fake"));
    return bridge.runPythonWithProgress("remove_bg.py", [
      inputPath,
      join(tempDir, "out.png"),
      "{}",
    ]);
  }

  for (const status of [401, 403] as const) {
    it(`refuses a locally installed bundle after a ${status} probe, as the bridge does`, async () => {
      answer = status;
      const { bridge, featureStatus, state } = await load();
      featureStatus.markInstalled("background-removal", "1.0.0", []);
      const caps = await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(caps).toMatchObject({ reachable: false, failure: "unauthorized" });
      expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unauthorized");
      expect(featureStatus.isFeatureInstalled("background-removal")).toBe(false);
      expect(featureStatus.isToolInstalled("remove-background")).toBe(false);
      expect(featureStatus.getFirstMissingBundleForTool("remove-background")).toBe(
        "background-removal",
      );
      // The install itself is untouched, for the installer and preload.
      expect(featureStatus.isLocalFeatureInstalled("background-removal")).toBe(true);
      expect(featureStatus.isFeatureInstalled("background-removal", { includeRemote: false })).toBe(
        true,
      );

      const fields = featureStatus.featureGateErrorFields("background-removal");
      expect(fields.compatibilityReason).toBe("remote-unauthorized");
      expect(fields.guidance).toContain("AI_REMOTE_TOKEN");
      expect(fields.guidance).not.toMatch(/unreachable/i);

      expect(state("background-removal")).toMatchObject({
        status: "error",
        compatibilityReason: "remote-unauthorized",
        error: expect.stringContaining("AI_REMOTE_TOKEN"),
      });

      const localRuns = watchLocalRuns(bridge);
      await expect(removeBackground(bridge)).rejects.toMatchObject({
        code: "ai-remote-unauthorized",
        statusCode: 502,
      });
      for (const run of localRuns) expect(run).not.toHaveBeenCalled();
    });
  }

  it("names the token, not an outage, when the bundle is not installed here either", async () => {
    const { bridge, featureStatus, state } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unauthorized");
    expect(featureStatus.featureGateErrorFields("background-removal")).toEqual({
      compatibilityReason: "remote-unauthorized",
      guidance: expect.stringContaining("AI_REMOTE_TOKEN"),
    });
    expect(state("background-removal")).toMatchObject({
      status: "not_installed",
      compatibilityReason: "remote-unauthorized",
      error: expect.stringContaining("AI_REMOTE_TOKEN"),
    });
  });

  it("refuses with fallback off too", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unauthorized");
    expect(featureStatus.isToolInstalled("remove-background")).toBe(false);
  });

  it("still falls back to the local bundle when the worker is down", async () => {
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await closeWorker?.();
    const caps = await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(caps).toMatchObject({ reachable: false, failure: "unreachable" });
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
    expect(featureStatus.isToolInstalled("remove-background")).toBe(true);
  });

  it("clears the refusal once the worker accepts the token", async () => {
    const { bridge, featureStatus, state } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });
    expect(featureStatus.isToolInstalled("remove-background")).toBe(false);

    answer = 200;
    const caps = await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(caps?.reachable).toBe(true);
    expect(caps?.failure).toBeUndefined();
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
    expect(featureStatus.isToolInstalled("remove-background")).toBe(true);
    expect(state("background-removal")).toMatchObject({ status: "installed", error: null });
  });

  it("records a rejection that arrives mid-run, so the next request is refused at the gate", async () => {
    answer = 200;
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });
    expect(featureStatus.isToolInstalled("remove-background")).toBe(true);

    answer = 401;
    const localRuns = watchLocalRuns(bridge);
    await expect(removeBackground(bridge)).rejects.toMatchObject({
      code: "ai-remote-unauthorized",
    });
    for (const run of localRuns) expect(run).not.toHaveBeenCalled();

    expect(bridge.getRemoteAiCapabilities()).toMatchObject({
      reachable: false,
      failure: "unauthorized",
    });
    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unauthorized");
    expect(featureStatus.isToolInstalled("remove-background")).toBe(false);
  });

  // The run above can meet its 401 on the preflight probe instead, on a slow
  // host. These pin the answer to a job request itself.
  describe("a job response", () => {
    async function answerJobWith(statusCode: number) {
      answer = 200;
      const { bridge } = await load();
      const client = await import("../../../packages/ai/src/remote-client.js");
      await bridge.refreshRemoteAiCapabilities({ force: true });
      expect(bridge.getRemoteAiCapabilities()?.reachable).toBe(true);
      const config = client.resolveRemoteAiConfig();
      if (!config) throw new Error("AI_REMOTE_URL is not set");
      const check = () =>
        client.assertRemoteResponseOk(config, {
          statusCode,
          contentType: "application/json",
          body: Buffer.from(JSON.stringify({ error: "refused" })),
        });
      return { bridge, client, check };
    }

    for (const status of [401, 403]) {
      it(`caches a ${status} as a rejected token`, async () => {
        const { bridge, check } = await answerJobWith(status);

        expect(check).toThrowError(
          expect.objectContaining({ code: "ai-remote-unauthorized", statusCode: 502 }),
        );
        expect(bridge.getRemoteAiCapabilities()).toMatchObject({
          reachable: false,
          failure: "unauthorized",
        });
      });
    }

    it("caches a gateway error as an outage, which local fallback may cover", async () => {
      const { bridge, client, check } = await answerJobWith(502);

      expect(check).toThrowError(client.RemoteAiUnreachableError);
      expect(bridge.getRemoteAiCapabilities()).toMatchObject({
        reachable: false,
        failure: "unreachable",
      });
    });
  });

  describe("Accurate OCR", () => {
    it("refuses the accurate tiers at ingress while Fast OCR keeps working", async () => {
      stubLocalOcrRuntime();
      const { bridge, capability, featureStatus, state } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const view = capability.readOcrCapability();
      expect(view).toMatchObject({ available: false, reason: "remote-unauthorized" });
      expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unauthorized");
      expect(featureStatus.isToolInstalled("ocr")).toBe(true);
      expect(featureStatus.isToolInstalled("ocr-pdf")).toBe(true);
      expect(state("ocr")).toMatchObject({
        status: "error",
        compatibilityReason: "remote-unauthorized",
        error: expect.stringContaining("AI_REMOTE_TOKEN"),
        availableQualities: ["fast"],
      });

      expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toEqual({
        ok: false,
        code: "FEATURE_NOT_INSTALLED",
        reason: "remote-unauthorized",
        requestedQuality: "best",
        guidance: expect.stringContaining("AI_REMOTE_TOKEN"),
      });
      expect(capability.resolveOcrIngressSettings("ocr", { quality: "fast" })).toMatchObject({
        ok: true,
      });
      // With no tier asked for, the job runs on the tier that still works.
      expect(capability.resolveOcrIngressSettings("ocr-pdf", {})).toMatchObject({
        ok: true,
        settings: { quality: "fast" },
      });
    });

    it("refuses the accurate tiers with fallback off too", async () => {
      vi.stubEnv("AI_REMOTE_FALLBACK", "none");
      stubLocalOcrRuntime();
      const { bridge, capability, featureStatus } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(capability.readOcrCapability()).toMatchObject({
        available: false,
        reason: "remote-unauthorized",
      });
      expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unauthorized");
      expect(capability.resolveOcrIngressSettings("ocr", { quality: "fast" })).toMatchObject({
        ok: true,
      });
    });

    it("answers a job that outlived the token with the bridge's code", async () => {
      stubLocalOcrRuntime();
      const { bridge, capability } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const err = capability.ocrRuntimeUnavailable("best", capability.readOcrCapability());

      expect(err).toMatchObject({ statusCode: 502, code: "ai-remote-unauthorized" });
      expect(err.details).toContain("AI_REMOTE_TOKEN");
    });

    it("still runs on the local runtime when the worker is down", async () => {
      stubLocalOcrRuntime();
      const { bridge, capability, featureStatus } = await load();
      await closeWorker?.();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(capability.readOcrCapability()).toMatchObject({ available: true });
      expect(featureStatus.getFeatureGateReason("ocr")).toBeNull();
    });
  });

  // Issue #6526: the feature state only looked at the worker when this host
  // had nothing wrong with it, so a rejected token went unreported beside a
  // local fault and the UI offered a Retry or Repair that could not help.
  describe("beside a fault on this host (#6526)", () => {
    const OCR_MISSING = {
      available: false,
      status: "missing",
      reason: "descriptor-missing",
      qualities: [],
      providers: [],
    };

    function writeManifest(bundles: Record<string, unknown>): void {
      writeFileSync(join(tempDir, "feature-manifest.json"), JSON.stringify({ bundles }));
    }

    function stubOcrRuntime(
      verdict: Record<string, unknown>,
      host: { target?: string | null; memoryBytes?: number } = {},
    ): void {
      vi.doMock("@snapotter/ai", async (importOriginal) => ({
        ...(await importOriginal<typeof import("@snapotter/ai")>()),
        getOcrRuntimeCapability: () => ({ ...OCR_MISSING, ...verdict }),
        selectOcrRuntimeTarget: () => (host.target === undefined ? OCR_TARGET : host.target),
        getOcrRuntimeEffectiveMemoryBytes: () => host.memoryBytes ?? 16 * 1024 ** 3,
      }));
    }

    function stubCpuWithoutAvx(): void {
      vi.doMock("../../../apps/api/src/lib/cpu-features.js", () => ({ hostLacksAvx: () => true }));
    }

    it("names the token when the local bundle's models fail verification", async () => {
      writeManifest({ "background-removal": { models: [{ path: "rembg/gone.onnx" }] } });
      const { bridge, featureStatus, state } = await load();
      featureStatus.markInstalled("background-removal", "1.0.0", []);
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unauthorized");
      expect(state("background-removal")).toMatchObject({
        status: "error",
        // What is wrong here stays readable; the reason says what blocks jobs.
        error: "Missing model file: rembg/gone.onnx",
        compatibilityReason: "remote-unauthorized",
      });
    });

    it("names the token when a local install failed", async () => {
      const { bridge, featureStatus, state } = await load();
      featureStatus.setInstallProgress("background-removal", null, "pack download failed");
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(state("background-removal")).toMatchObject({
        status: "error",
        error: "pack download failed",
        compatibilityReason: "remote-unauthorized",
      });
    });

    it("names the token on a CPU that cannot run the bundle itself", async () => {
      stubCpuWithoutAvx();
      writeManifest({ "background-removal": { models: [], requiresAvx: true } });
      const { bridge, state } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(state("background-removal")).toMatchObject({
        status: "not_installed",
        error: expect.stringContaining("AI_REMOTE_TOKEN"),
        // Still true of this host, so nothing offers a local install.
        compatibility: "incompatible",
        compatibilityReason: "remote-unauthorized",
        localInstallBlocked: true,
      });
    });

    it("names the token on a CPU that cannot run a bundle whose install failed", async () => {
      stubCpuWithoutAvx();
      writeManifest({ "background-removal": { models: [], requiresAvx: true } });
      const { bridge, featureStatus, state } = await load();
      featureStatus.setInstallProgress("background-removal", null, "pack download failed");
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(state("background-removal")).toMatchObject({
        status: "error",
        error: "pack download failed",
        compatibility: "incompatible",
        compatibilityReason: "remote-unauthorized",
      });
    });

    it("leaves an install that is still queued alone", async () => {
      const { bridge, state } = await load();
      const queue = await import("../../../apps/api/src/lib/feature-install-queue.js");
      queue.enqueue({
        bundleId: "background-removal",
        jobId: "job-queued-bg",
        mutationEpoch: "initial",
      });
      try {
        await bridge.refreshRemoteAiCapabilities({ force: true });

        const queued = state("background-removal");
        expect(queued).toMatchObject({ status: "queued", error: null });
        expect(queued?.compatibilityReason).toBeUndefined();
      } finally {
        queue.resetQueueState();
      }
    });

    it("keeps a failed install retryable when the worker is only down", async () => {
      const { bridge, featureStatus, state } = await load();
      featureStatus.setInstallProgress("background-removal", null, "pack download failed");
      await closeWorker?.();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const failed = state("background-removal");
      expect(failed).toMatchObject({ status: "error", error: "pack download failed" });
      expect(failed?.compatibilityReason).toBeUndefined();
    });

    it("keeps the CPU reason when the worker is only down", async () => {
      // With the fallback off the outage is a gate reason too, and it must not
      // displace the host's own the way a rejected token does.
      vi.stubEnv("AI_REMOTE_FALLBACK", "none");
      stubCpuWithoutAvx();
      writeManifest({ "background-removal": { models: [], requiresAvx: true } });
      const { bridge, state } = await load();
      await closeWorker?.();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(state("background-removal")).toMatchObject({
        status: "not_installed",
        compatibility: "incompatible",
        compatibilityReason: "cpu-no-avx",
      });
    });

    it("names the token beside a failed install with the local fallback off", async () => {
      vi.stubEnv("AI_REMOTE_FALLBACK", "none");
      const { bridge, featureStatus, state } = await load();
      featureStatus.setInstallProgress("background-removal", null, "pack download failed");
      await bridge.refreshRemoteAiCapabilities({ force: true });

      expect(state("background-removal")).toMatchObject({
        status: "error",
        error: "pack download failed",
        compatibilityReason: "remote-unauthorized",
      });
    });

    it("reports this host's fault alone once the worker accepts the token", async () => {
      writeManifest({ "background-removal": { models: [{ path: "rembg/gone.onnx" }] } });
      const { bridge, featureStatus, state } = await load();
      featureStatus.markInstalled("background-removal", "1.0.0", []);
      await bridge.refreshRemoteAiCapabilities({ force: true });
      expect(state("background-removal")?.compatibilityReason).toBe("remote-unauthorized");

      answer = 200;
      await bridge.refreshRemoteAiCapabilities({ force: true });
      featureStatus.invalidateCache();

      const repaired = state("background-removal");
      expect(repaired).toMatchObject({
        status: "error",
        error: "Missing model file: rembg/gone.onnx",
      });
      expect(repaired?.compatibilityReason).toBeUndefined();
    });

    // Issue #6540: with AI_REMOTE_FALLBACK=none this host never runs an AI job
    // itself, so a failed local install must not advertise Retry or Repair when
    // the worker cannot serve the bundle either.
    describe("failed install with no local fallback (#6540)", () => {
      it("reports a reachable worker that lacks the bundle beside a failed install", async () => {
        vi.stubEnv("AI_REMOTE_FALLBACK", "none");
        answer = 200;
        const { bridge, featureStatus, state } = await load();
        featureStatus.setInstallProgress("face-detection", null, "pack download failed");
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(featureStatus.getFeatureGateReason("face-detection")).toBe("remote-bundle-missing");
        expect(state("face-detection")).toMatchObject({
          status: "error",
          error: "pack download failed",
          compatibilityReason: "remote-bundle-missing",
        });
      });

      it("reports an unreachable worker beside a failed install", async () => {
        vi.stubEnv("AI_REMOTE_FALLBACK", "none");
        const { bridge, featureStatus, state } = await load();
        featureStatus.setInstallProgress("face-detection", null, "pack download failed");
        await closeWorker?.();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(featureStatus.getFeatureGateReason("face-detection")).toBe("remote-unreachable");
        expect(state("face-detection")).toMatchObject({
          status: "error",
          error: "pack download failed",
          compatibilityReason: "remote-unreachable",
        });
      });

      it("reports a missing worker bundle beside an installed bundle whose models fail", async () => {
        vi.stubEnv("AI_REMOTE_FALLBACK", "none");
        answer = 200;
        writeManifest({ "face-detection": { models: [{ path: "gfpgan/gone.onnx" }] } });
        const { bridge, featureStatus, state } = await load();
        featureStatus.markInstalled("face-detection", "1.0.0", []);
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("face-detection")).toMatchObject({
          status: "error",
          error: "Missing model file: gfpgan/gone.onnx",
          compatibilityReason: "remote-bundle-missing",
        });
      });

      it("keeps a failed install retryable when the worker lacks the bundle and fallback is on", async () => {
        answer = 200;
        const { bridge, featureStatus, state } = await load();
        featureStatus.setInstallProgress("face-detection", null, "pack download failed");
        await bridge.refreshRemoteAiCapabilities({ force: true });

        const failed = state("face-detection");
        expect(failed).toMatchObject({ status: "error", error: "pack download failed" });
        expect(failed?.compatibilityReason).toBeUndefined();
      });
    });

    describe("Accurate OCR", () => {
      it("names the token when the local runtime's descriptor is invalid", async () => {
        stubOcrRuntime({ status: "invalid", reason: "descriptor-invalid" });
        const { bridge, featureStatus, state } = await load();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(featureStatus.getFeatureGateReason("ocr")).toBe("remote-unauthorized");
        expect(state("ocr")).toMatchObject({
          status: "error",
          error: "OCR runtime descriptor is invalid",
          compatibility: "invalid",
          compatibilityReason: "remote-unauthorized",
          availableQualities: ["fast"],
        });
      });

      it("names the token when the local runtime was built for another host", async () => {
        stubOcrRuntime({ status: "incompatible", reason: "artifact-incompatible" });
        const { bridge, state } = await load();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("ocr")).toMatchObject({
          status: "error",
          error: expect.stringContaining("OCR runtime artifact is incompatible"),
          compatibilityReason: "remote-unauthorized",
        });
      });

      it("names the token when a local install failed", async () => {
        stubOcrRuntime({});
        const { bridge, featureStatus, state } = await load();
        featureStatus.setInstallProgress("ocr", null, "pack download failed");
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("ocr")).toMatchObject({
          status: "error",
          error: "pack download failed",
          compatibilityReason: "remote-unauthorized",
          availableQualities: ["fast"],
        });
      });

      it("names the token on a host with no runtime target", async () => {
        stubOcrRuntime({ reason: "unsupported-host" }, { target: null });
        const { bridge, state } = await load();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("ocr")).toMatchObject({
          status: "not_installed",
          error: expect.stringContaining("AI_REMOTE_TOKEN"),
          compatibility: "incompatible",
          compatibilityReason: "remote-unauthorized",
          localInstallBlocked: true,
        });
      });

      it("names the token on a host with too little memory for a local runtime", async () => {
        writeManifest({
          ocr: { models: [], targets: { [OCR_TARGET]: { minimumMemoryBytes: 8 * 1024 ** 3 } } },
        });
        stubOcrRuntime({}, { memoryBytes: 4 * 1024 ** 3 });
        const { bridge, state } = await load();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("ocr")).toMatchObject({
          status: "not_installed",
          error: expect.stringContaining("requires 8 GiB configured memory"),
          compatibility: "incompatible",
          compatibilityReason: "remote-unauthorized",
        });
      });

      it("keeps this host's own reason when the worker is only down", async () => {
        stubOcrRuntime({ status: "invalid", reason: "descriptor-invalid" });
        const { bridge, state } = await load();
        await closeWorker?.();
        await bridge.refreshRemoteAiCapabilities({ force: true });

        expect(state("ocr")).toMatchObject({
          status: "error",
          error: "OCR runtime descriptor is invalid",
          compatibility: "invalid",
          compatibilityReason: "descriptor-invalid",
        });
      });
    });
  });
});
