import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP_VERSION } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #6351: an API that offloads AI to AI_REMOTE_URL has to gate and report
// Accurate OCR from the worker's runtime, since that is where the job runs.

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

describe("Accurate OCR capability with a remote AI worker", () => {
  let tempDir: string;
  let ocrRuntime: Record<string, unknown>;
  let probes: number;
  const closers: Array<() => Promise<void>> = [];

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-ocr-remote-cap-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    ocrRuntime = ocrRuntimeBlock();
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
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.stubEnv("AI_REMOTE_TOKEN", `ocr-${randomUUID()}`);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    vi.resetModules();
  });

  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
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

    await expect(capability.refreshOcrCapability()).resolves.toMatchObject({ available: false });
    expect(probes).toBe(1);
    expect(capability.resolveOcrIngressSettings("ocr", { quality: "balanced" })).toMatchObject({
      ok: false,
      requestedQuality: "balanced",
    });
  });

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

  it("leaves the OCR feature state alone when the worker has no runtime", async () => {
    ocrRuntime = { available: false, reason: "not-installed" };
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("ocr")).toBe(false);
    const ocr = featureStatus.getFeatureStates().find((bundle) => bundle.id === "ocr");
    expect(ocr?.status).not.toBe("installed");
    expect(ocr?.healthyGeneration ?? null).toBeNull();
  });
});
