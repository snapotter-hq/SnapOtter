import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #6440: the bundle gate has to decide the way runWithRemoteOffload does,
// and a worker outage must not read as a missing bundle.

interface WorkerServer {
  setBundles(bundles: string[]): void;
  close(): Promise<void>;
}

describe("feature bundle gate with a remote AI worker", () => {
  let tempDir: string;
  let bundles: string[];
  let worker: WorkerServer | null;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "snapotter-bundle-remote-gate-"));
    mkdirSync(join(tempDir, "ai"), { recursive: true });
    const manifestPath = join(tempDir, "feature-manifest.json");
    writeFileSync(manifestPath, JSON.stringify({ bundles: {} }));
    bundles = [];
    worker = null;

    vi.stubEnv("DATA_DIR", tempDir);
    vi.stubEnv("FEATURE_MANIFEST_PATH", manifestPath);
    vi.stubEnv("AI_REMOTE_TOKEN", `bundle-${randomUUID()}`);
    vi.stubEnv("AI_REMOTE_CONNECT_TIMEOUT_MS", "2000");
    vi.stubEnv("AI_REMOTE_FALLBACK", "local");
    vi.resetModules();
  });

  afterEach(async () => {
    await worker?.close();
    worker = null;
    vi.unstubAllEnvs();
    vi.resetModules();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function startWorker(configuredBundles: string[]): Promise<WorkerServer> {
    bundles = configuredBundles;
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
          bundles: Object.fromEntries(bundles.map((id) => [id, {}])),
          installedBundles: bundles,
          gpu: true,
          gpuFrameworks: { torch: false, onnx: true, ctranslate2: false },
        }),
      );
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    vi.stubEnv("AI_REMOTE_URL", `http://127.0.0.1:${port}`);
    vi.resetModules();
    let closed = false;
    const handle: WorkerServer = {
      setBundles(next) {
        bundles = next;
      },
      close() {
        if (closed) return Promise.resolve();
        closed = true;
        return new Promise<void>((done) => {
          server.closeAllConnections();
          server.close(() => done());
        });
      },
    };
    worker = handle;
    return handle;
  }

  async function load() {
    const bridge = await import("../../../packages/ai/src/bridge.js");
    const featureStatus = await import("../../../apps/api/src/lib/feature-status.js");
    bridge.resetRemoteAiStateForTests();
    featureStatus.invalidateCache();
    return { bridge, featureStatus };
  }

  it("refuses a bundle installed only here when the worker lacks it and fallback is none", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    await startWorker(["upscale-enhance"]);
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(false);
    expect(featureStatus.isToolInstalled("remove-background")).toBe(false);
    expect(featureStatus.getFirstMissingBundleForTool("remove-background")).toBe(
      "background-removal",
    );
    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-bundle-missing");
    expect(featureStatus.featureGateErrorFields("background-removal")).toEqual({
      compatibilityReason: "remote-bundle-missing",
      guidance: expect.stringContaining("AI_REMOTE_FALLBACK"),
    });

    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("error");
    expect(state?.error).toMatch(/remote AI worker/i);
    expect(state?.compatibilityReason).toBe("remote-bundle-missing");
  });

  it("reports a worker outage instead of a missing bundle", async () => {
    const server = await startWorker(["upscale-enhance"]);
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });
    expect(featureStatus.isFeatureInstalled("upscale-enhance")).toBe(true);

    await server.close();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("upscale-enhance")).toBe(false);
    expect(featureStatus.isToolInstalled("upscale")).toBe(false);
    expect(featureStatus.getFirstMissingBundleForTool("upscale")).toBe("upscale-enhance");
    expect(featureStatus.getFeatureGateReason("upscale-enhance")).toBe("remote-unreachable");
    expect(featureStatus.featureGateErrorFields("upscale-enhance")).toEqual({
      compatibilityReason: "remote-unreachable",
      guidance: expect.stringContaining("AI_REMOTE_TOKEN"),
    });

    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "upscale-enhance");
    expect(state?.status).toBe("not_installed");
    expect(state?.error).toMatch(/worker.*unreachable/i);
    // Fallback is on, so installing the bundle locally still works.
    expect(state?.compatibilityReason).toBeUndefined();
  });

  it("marks a worker outage as blocking when fallback is off and nothing is installed locally", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    const server = await startWorker(["upscale-enhance"]);
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });
    await server.close();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "upscale-enhance");
    expect(state?.status).toBe("not_installed");
    expect(state?.error).toMatch(/worker.*unreachable/i);
    expect(state?.compatibilityReason).toBe("remote-unreachable");
  });

  it("keeps using a local bundle during an outage when fallback is local", async () => {
    await startWorker([]);
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });
    await worker?.close();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(true);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
    expect(featureStatus.featureGateErrorFields("background-removal")).toEqual({});
    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("installed");
    expect(state?.error).toBeNull();
  });

  it("refuses a local bundle during an outage when fallback is none", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    await startWorker([]);
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });
    await worker?.close();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-unreachable");
    expect(featureStatus.isToolInstalled("remove-background")).toBe(false);
    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("error");
    expect(state?.compatibilityReason).toBe("remote-unreachable");
  });

  it("accepts a bundle the reachable worker has even when this host does not", async () => {
    await startWorker(["background-removal"]);
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(true);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("installed");
    expect(state?.installedVersion).toBe("remote");
    expect(state?.error).toBeNull();
  });

  it("uses the local fallback when the worker answers without the bundle", async () => {
    await startWorker([]);
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(true);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
    expect(featureStatus.featureGateErrorFields("background-removal")).toEqual({});
  });

  it("asks for a local install when neither the worker nor this host has the bundle", async () => {
    await startWorker([]);
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(false);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("not-installed");
    expect(featureStatus.featureGateErrorFields("background-removal")).toEqual({});
    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("not_installed");
    expect(state?.error).toBeNull();
  });

  it("names the worker when neither has the bundle and fallback is none", async () => {
    vi.stubEnv("AI_REMOTE_FALLBACK", "none");
    await startWorker([]);
    const { bridge, featureStatus } = await load();
    await bridge.refreshRemoteAiCapabilities({ force: true });

    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("remote-bundle-missing");
    const state = featureStatus
      .getFeatureStates()
      .find((bundle) => bundle.id === "background-removal");
    expect(state?.status).toBe("not_installed");
    expect(state?.error).toMatch(/remote AI worker/i);
  });

  it("checks every required bundle of a multi-bundle tool against the worker", async () => {
    await startWorker(["background-removal"]);
    const { bridge, featureStatus } = await load();
    featureStatus.markInstalled("face-detection", "1.0.0", []);
    await bridge.refreshRemoteAiCapabilities({ force: true });

    // background-removal comes from the worker, face-detection from this host.
    expect(featureStatus.isToolInstalled("passport-photo")).toBe(true);
    expect(featureStatus.getFirstMissingBundleForTool("passport-photo")).toBeNull();

    featureStatus.markUninstalled("face-detection");
    expect(featureStatus.isToolInstalled("passport-photo")).toBe(false);
    expect(featureStatus.getFirstMissingBundleForTool("passport-photo")).toBe("face-detection");
    expect(featureStatus.getFeatureGateReason("face-detection")).toBe("not-installed");
  });

  it("leaves the gate local when no worker is configured", async () => {
    vi.stubEnv("AI_REMOTE_URL", "");
    const { featureStatus } = await load();

    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(false);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBe("not-installed");
    featureStatus.markInstalled("background-removal", "1.0.0", []);
    expect(featureStatus.isFeatureInstalled("background-removal")).toBe(true);
    expect(featureStatus.getFeatureGateReason("background-removal")).toBeNull();
  });
});
