import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_VERSION } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #6351: an API that offloads AI to AI_REMOTE_URL has to gate and report
// Accurate OCR from the worker's runtime, since that is where the job runs.
// Issue #6425: the gate also has to follow the dispatcher when the worker has
// no runtime or does not answer, or ingress accepts a job that cannot run.

function ocrRuntimeBlock(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    available: true,
    protocolVersion: 1,
    generation: "gen-remote",
    artifactVersion: "1.2.3",
    target: "linux-amd64-cpu-py312",
    qualities: ["balanced", "best"],
    providers: ["CUDAExecutionProvider"],
    models: ["pp-ocrv5-server-det"],
    searchablePdf: true,
    snapotterVersion: APP_VERSION,
    ...overrides,
  };
}

const LOCAL_RUNTIME = {
  available: true,
  status: "ready",
  qualities: ["balanced", "best"],
  providers: ["CPUExecutionProvider"],
  installedLanguages: [],
  searchablePdf: true,
  descriptor: {
    generation: "gen-local",
    artifact: {
      version: "3.0.0",
      target: "linux-amd64-cpu-py312",
    },
  },
};

/** No test host has an Accurate OCR pack, so the local answer is stubbed in. */
function installLocalRuntime(): void {
  vi.doMock("@snapotter/ai", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@snapotter/ai")>()),
    getOcrRuntimeCapability: () => LOCAL_RUNTIME,
    getOcrRuntimeEffectiveMemoryBytes: () => 8 * 1024 ** 3,
  }));
}

/** Pin the local host as a Linux container without an OCR pack. */
function installMissingLocalRuntime(): void {
  vi.doMock("@snapotter/ai", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@snapotter/ai")>()),
    getOcrRuntimeCapability: () => ({
      available: false,
      status: "missing",
      reason: "descriptor-missing",
      qualities: [],
      providers: [],
    }),
    getOcrRuntimeEffectiveMemoryBytes: () => 8 * 1024 ** 3,
    selectOcrRuntimeTarget: () => "linux-amd64-cpu-py312",
  }));
}

describe("Accurate OCR capability with a remote AI worker", () => {
  let tempDir: string;
  let ocrRuntime: Record<string, unknown>;
  let workerBundles: Record<string, unknown>;
  let probes: number;
  const closers: Array<() => Promise<void>> = [];

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-ocr-remote-cap-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    ocrRuntime = ocrRuntimeBlock();
    workerBundles = {};
    probes = 0;

    const server = createServer((req, res) => {
      if (req.url !== "/v1/capabilities") {
        res.writeHead(404).end();
        return;
      }
      probes += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          protocolVersion: 1,
          profile: "ai",
          bundles: workerBundles,
          installedBundles: Object.keys(workerBundles),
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
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("AI_REMOTE_TOKEN", `ocr-${randomUUID()}`);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    vi.resetModules();
  });

  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
    vi.doUnmock("@snapotter/ai");
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function load() {
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const capability = await import("../../../apps/api/src/lib/ocr-capability.js");
    const featureStatus = await import("../../../apps/api/src/lib/feature-status.js");
    bridge.resetRemoteAiStateForTests();
    featureStatus.invalidateCache();
    return { bridge, capability, featureStatus };
  }

  it("answers from this host until the worker has been probed, then from the worker", async () => {
    const { capability } = await load();

    // Why this host has no runtime depends on the host (missing on Linux,
    // unsupported elsewhere), so only the refusal itself is pinned.
    expect(capability.readOcrCapability()).toMatchObject({ available: false });
    expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toMatchObject({
      ok: false,
      requestedQuality: "best",
    });

    await expect(capability.refreshOcrCapability()).resolves.toEqual({
      available: true,
      status: "ready",
      qualities: ["balanced", "best"],
      providers: ["CUDAExecutionProvider"],
      installedLanguages: [],
      searchablePdf: true,
    });
    expect(probes).toBe(1);

    expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toEqual({
      ok: true,
      settings: { quality: "best" },
    });
    // With no tier asked for, the best one the worker offers is pinned.
    expect(capability.resolveOcrIngressSettings("ocr-pdf", { outputFormat: "pdf" })).toEqual({
      ok: true,
      settings: { outputFormat: "pdf", quality: "best" },
    });
  });

  it("applies the worker's limits, not a guess, at ingress", async () => {
    ocrRuntime = ocrRuntimeBlock({ qualities: ["balanced"], searchablePdf: false });
    const { capability } = await load();
    await capability.refreshOcrCapability();

    expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toMatchObject({
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "quality-not-supported",
    });
    expect(
      capability.resolveOcrIngressSettings("ocr-pdf", { quality: "balanced", outputFormat: "pdf" }),
    ).toMatchObject({ ok: false, reason: "ocr-pack-update-required" });
    // The worker's pack has no Arabic recognizer.
    expect(
      capability.resolveOcrIngressSettings("ocr", { quality: "balanced", language: "ar" }),
    ).toMatchObject({ ok: false, reason: "language-not-installed" });
  });

  it("falls back to this host's answer when the worker has no usable runtime", async () => {
    ocrRuntime = { available: false, reason: "not-installed" };
    const { capability } = await load();

    const view = await capability.refreshOcrCapability();
    expect(view).toMatchObject({ available: false });
    // Fallback is on, so the refusal is this host's own and not the worker's.
    expect(view).not.toMatchObject({ reason: expect.stringMatching(/^remote-/) });
    expect(probes).toBe(1);
    const refusal = capability.resolveOcrIngressSettings("ocr", { quality: "balanced" });
    expect(refusal).toMatchObject({ ok: false, requestedQuality: "balanced" });
    expect(refusal).not.toHaveProperty("guidance");
  });

  it("refuses up front when the worker has no runtime and local fallback is off (#6425)", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    ocrRuntime = { available: false, reason: "not-installed" };
    installLocalRuntime();
    const { capability } = await load();

    const view = await capability.refreshOcrCapability();
    expect(view).toEqual({
      available: false,
      status: "missing",
      reason: "remote-runtime-missing",
      qualities: [],
      providers: [],
    });
    expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toEqual({
      ok: false,
      code: "FEATURE_NOT_INSTALLED",
      reason: "remote-runtime-missing",
      requestedQuality: "best",
      guidance: expect.stringContaining("AI_REMOTE_FALLBACK"),
    });
    // With no tier asked for, the request settles on the one that still runs.
    expect(capability.resolveOcrIngressSettings("ocr", {})).toEqual({
      ok: true,
      settings: { quality: "fast" },
    });

    const err = capability.ocrRuntimeUnavailable("best", view);
    expect(err).toMatchObject({ statusCode: 503, code: "OCR_RUNTIME_UNAVAILABLE" });
    expect(err.message).toContain("remote-runtime-missing");
    expect(err.details).toContain("AI_REMOTE_FALLBACK");
  });

  it("runs on this host when the worker has no runtime and local fallback is on", async () => {
    ocrRuntime = { available: false, reason: "not-installed" };
    installLocalRuntime();
    const { capability } = await load();

    await expect(capability.refreshOcrCapability()).resolves.toMatchObject({
      available: true,
      providers: ["CPUExecutionProvider"],
    });
    expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toEqual({
      ok: true,
      settings: { quality: "best" },
    });
  });

  it("reads a missing fallback resolver as the default, under a partial module mock", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    ocrRuntime = { available: false, reason: "not-installed" };
    vi.doMock("@snapotter/ai", async (importOriginal) => {
      const { resolveRemoteAiConfig: _omitted, ...rest } =
        await importOriginal<typeof import("@snapotter/ai")>();
      return { ...rest, getOcrRuntimeCapability: () => LOCAL_RUNTIME };
    });
    const { capability } = await load();

    await expect(capability.refreshOcrCapability()).resolves.toMatchObject({
      available: true,
      providers: ["CPUExecutionProvider"],
    });
  });

  it.each(["local", "none"])(
    "names the worker, not a missing pack, when it stops answering (#6425, fallback %s)",
    async (fallback) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      const { bridge, capability } = await load();
      await expect(capability.refreshOcrCapability()).resolves.toMatchObject({ available: true });

      for (const close of closers.splice(0)) await close();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const view = await capability.refreshOcrCapability();
      expect(view).toEqual({
        available: false,
        status: "missing",
        reason: "remote-unreachable",
        qualities: [],
        providers: [],
      });

      const err = capability.ocrRuntimeUnavailable("best", view);
      expect(err).toMatchObject({ statusCode: 503, code: "ai-remote-unreachable" });
      expect(err.message).toMatch(/remote AI worker is unreachable/i);
      expect(err.message).not.toMatch(/descriptor-missing|unsupported-host/);
      expect(err.details).toMatch(/AI_REMOTE_URL and AI_REMOTE_TOKEN/);

      expect(capability.resolveOcrIngressSettings("ocr", { quality: "best" })).toEqual({
        ok: false,
        code: "FEATURE_NOT_INSTALLED",
        reason: "remote-unreachable",
        requestedQuality: "best",
        guidance: expect.stringMatching(/unreachable/i),
      });
    },
  );

  it.each(["local", "none"])(
    "leaves an unreachable worker to the dispatcher when this host has a runtime (fallback %s)",
    async (fallback) => {
      vi.stubEnv("AI_REMOTE_FALLBACK", fallback);
      installLocalRuntime();
      const { bridge, capability } = await load();

      for (const close of closers.splice(0)) await close();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      // Fallback "local" runs the job here. Fallback "none" has runOcrRuntime
      // raise its own 503 for the worker, which already reads correctly.
      await expect(capability.refreshOcrCapability()).resolves.toMatchObject({
        available: true,
        providers: ["CPUExecutionProvider"],
      });
    },
  );

  it("does not probe when no worker is configured", async () => {
    vi.stubEnv("AI_REMOTE_URL", "");
    const { capability } = await load();

    await expect(capability.refreshOcrCapability()).resolves.toMatchObject({ available: false });
    expect(probes).toBe(0);
  });

  it("reports OCR installed on the worker without claiming a local install", async () => {
    const { bridge, featureStatus } = await load();

    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
    expect(featureStatus.isFeatureInstalled("ocr", { includeRemote: false })).toBe(false);
    expect(featureStatus.isLocalFeatureInstalled("ocr")).toBe(false);
    expect(featureStatus.isToolInstalled("ocr")).toBe(true);

    const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    expect(ocr).toMatchObject({
      status: "installed",
      installedVersion: "1.2.3",
      compatibility: "compatible",
      compatibilityReason: null,
      missingDownloadBytes: 0,
      healthyGeneration: "gen-remote",
      availableQualities: ["fast", "balanced", "best"],
    });
  });

  it.each([
    ["another SnapOtter version", { snapotterVersion: "0.0.1-other" }],
    ["another runtime protocol", { protocolVersion: 2 }],
  ])(
    "reports the worker's OCR runtime as incompatible when it was built for %s",
    async (_label, override) => {
      ocrRuntime = ocrRuntimeBlock(override);
      workerBundles = { "upscale-enhance": {} };
      installMissingLocalRuntime();
      const { bridge, featureStatus } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
      expect(ocr).toMatchObject({
        compatibility: "incompatible",
        compatibilityReason: "remote-ocr-version-mismatch",
      });
      expect(ocr?.status).not.toBe("installed");
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
      // The mismatch is about the OCR runtime only; the worker and its other
      // bundles stay usable.
      expect(featureStatus.isFeatureInstalled("upscale-enhance")).toBe(true);
      const upscale = featureStatus
        .getFeatureStates()
        .find((bundle) => bundle.id === "upscale-enhance");
      expect(upscale?.status).toBe("installed");
      expect(upscale?.error).toBeNull();
    },
  );

  it.each(["not-installed", "invalid-runtime", "unsupported-host", "probe-failed"])(
    "surfaces the worker's OCR runtime reason %s when this host has no runtime",
    async (reason) => {
      ocrRuntime = { available: false, reason };
      installMissingLocalRuntime();
      const { bridge, featureStatus } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
      expect(ocr).toMatchObject({
        compatibility: "incompatible",
        compatibilityReason: reason,
      });
      expect(ocr?.status).not.toBe("installed");
      expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    },
  );

  it("keeps the host's own OCR runtime ahead of an incompatible worker runtime", async () => {
    ocrRuntime = ocrRuntimeBlock({ snapotterVersion: "0.0.1-other" });
    installLocalRuntime();
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    expect(ocr).toMatchObject({
      status: "installed",
      compatibility: "compatible",
      compatibilityReason: null,
    });
    expect(featureStatus.isFeatureInstalled("ocr")).toBe(true);
  });

  it("keeps worker version fields bounded in the OCR feature response and log", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      ocrRuntime = ocrRuntimeBlock({
        snapotterVersion: "v".repeat(5_000),
        protocolVersion: "9".repeat(5_000),
      });
      installMissingLocalRuntime();
      const { bridge, featureStatus } = await load();
      await bridge.refreshRemoteAiCapabilities({ force: true });

      const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
      expect(ocr).toMatchObject({
        compatibility: "incompatible",
        compatibilityReason: "remote-ocr-version-mismatch",
      });
      expect(JSON.stringify(ocr)).not.toContain("v".repeat(100));
      expect(JSON.stringify(ocr)).not.toContain("9".repeat(100));

      const logged = warning.mock.calls
        .map(([line]) => String(line))
        .find((line) => line.includes("will not be used"));
      expect(logged).toContain(`SnapOtter ${"v".repeat(40)} (protocol ${"9".repeat(40)})`);
      expect(logged?.length).toBeLessThan(500);
    } finally {
      warning.mockRestore();
    }
  });

  it("bounds worker runtime identifiers in the OCR response and feature state", async () => {
    ocrRuntime = ocrRuntimeBlock({
      generation: `gen\u202e\n${"g".repeat(500)}`,
      target: `linux-amd64-cpu-py312\u202e\n${"t".repeat(500)}`,
      providers: [`CUDAExecutionProvider\u202e\n${"p".repeat(500)}`],
    });
    workerBundles = { "upscale-enhance": { version: `2.4.0\u202e\n${"b".repeat(500)}` } };
    installMissingLocalRuntime();
    const { bridge, capability, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    expect(ocr?.healthyGeneration).toBeDefined();
    expect(ocr?.healthyGeneration?.length).toBeLessThanOrEqual(64);
    expect(ocr?.healthyGeneration).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(ocr?.healthyGeneration?.startsWith("gen ")).toBe(true);
    expect(JSON.stringify(ocr)).not.toContain("g".repeat(100));

    const upscale = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "upscale-enhance");
    expect(upscale?.installedVersion?.length).toBeLessThanOrEqual(64);
    expect(upscale?.installedVersion).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(upscale?.installedVersion?.startsWith("2.4.0 ")).toBe(true);
    expect(upscale?.remoteInstalledVersion).toBe(upscale?.installedVersion);

    const view = capability.readOcrCapability();
    expect(view.available).toBe(true);
    if (view.available) {
      expect(view.providers).toHaveLength(1);
      expect(view.providers[0]?.length).toBeLessThanOrEqual(64);
      expect(view.providers[0]).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(view.providers[0]?.startsWith("CUDAExecutionProvider ")).toBe(true);
    }
  });

  it("names the worker's missing runtime without claiming a local generation", async () => {
    ocrRuntime = { available: false, reason: "not-installed" };
    installMissingLocalRuntime();
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    expect(ocr).toMatchObject({
      status: "not_installed",
      compatibility: "incompatible",
      compatibilityReason: "not-installed",
      healthyGeneration: null,
    });
  });
});
