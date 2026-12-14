/**
 * Per-tool unavailable reason for transparency-fixer on CPU hosts whose
 * container memory limit can never meet the HR matting gate (#4808).
 */
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  const os = process.getBuiltinModule("node:os");
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const dataDir = path.join(os.tmpdir(), `snapotter-tf-gate-${process.pid}-${Date.now()}`);
  process.env.DATA_DIR = dataDir;
  const realManifest = path.join(import.meta.dirname, "../../../docker/feature-manifest.json");
  fs.mkdirSync(dataDir, { recursive: true });
  const manifestPath = path.join(dataDir, "feature-manifest.json");
  fs.copyFileSync(realManifest, manifestPath);
  process.env.FEATURE_MANIFEST_PATH = manifestPath;
  return {
    dataDir,
    gpuMayBeAvailable: vi.fn<(framework?: string) => boolean>(() => false),
    containerMemoryLimitBytes: vi.fn<() => number | null>(() => null),
  };
});

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {},
  pool: {},
  closeDb: async () => {},
  schema: {},
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  requireAuth: () => ({ id: "user-1", username: "user", role: "user" }),
}));

vi.mock("../../../apps/api/src/permissions.js", () => ({
  requirePermission: () => async () => ({ id: "user-1", username: "user", role: "user" }),
}));

vi.mock("../../../apps/api/src/lib/hq-memory-gate.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/hq-memory-gate.js")>();
  return {
    ...actual,
    containerMemoryLimitBytes: hoisted.containerMemoryLimitBytes,
  };
});

vi.mock("@snapotter/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@snapotter/ai")>();
  return {
    ...actual,
    selectOcrRuntimeTarget: () => "linux-amd64-cpu-py312" as const,
    getOcrRuntimeEffectiveMemoryBytes: () => 8 * 1024 ** 3,
    gpuMayBeAvailable: hoisted.gpuMayBeAvailable,
  };
});

import { getToolUnavailableReasons } from "../../../apps/api/src/lib/feature-status.js";
import { HR_MATTING_CPU_ESTIMATE_BYTES } from "../../../apps/api/src/lib/hq-memory-gate.js";
import { registerFeatureRoutes } from "../../../apps/api/src/routes/features.js";

const GIB = 1024 ** 3;

let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify();
  await registerFeatureRoutes(app);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  const fs = process.getBuiltinModule("node:fs");
  fs.rmSync(hoisted.dataDir, { recursive: true, force: true });
});

beforeEach(() => {
  hoisted.gpuMayBeAvailable.mockReturnValue(false);
  hoisted.containerMemoryLimitBytes.mockReturnValue(null);
});

describe("getToolUnavailableReasons", () => {
  it("marks transparency-fixer unavailable on a CPU host with a 12 GiB container limit", () => {
    hoisted.gpuMayBeAvailable.mockReturnValue(false);
    hoisted.containerMemoryLimitBytes.mockReturnValue(12 * GIB);

    expect(getToolUnavailableReasons()).toEqual({
      "transparency-fixer": {
        reason: "insufficient-memory",
        requiredMemoryBytes: HR_MATTING_CPU_ESTIMATE_BYTES,
        limitBytes: 12 * GIB,
      },
    });
  });

  it("leaves transparency-fixer available when a GPU may be available for onnx", () => {
    hoisted.gpuMayBeAvailable.mockImplementation((fw) => fw === "onnx");
    hoisted.containerMemoryLimitBytes.mockReturnValue(12 * GIB);

    expect(getToolUnavailableReasons()).toEqual({});
  });

  it("leaves transparency-fixer available when container limit is unlimited or meets the threshold", () => {
    hoisted.gpuMayBeAvailable.mockReturnValue(false);
    hoisted.containerMemoryLimitBytes.mockReturnValue(null);
    expect(getToolUnavailableReasons()).toEqual({});

    hoisted.containerMemoryLimitBytes.mockReturnValue(HR_MATTING_CPU_ESTIMATE_BYTES);
    expect(getToolUnavailableReasons()).toEqual({});
  });
});

describe("GET /api/v1/features toolUnavailableReasons & onnxCpuOnly", () => {
  it("reports toolUnavailableReasons and onnxCpuOnly=true on a 12 GiB CPU host", async () => {
    hoisted.gpuMayBeAvailable.mockReturnValue(false);
    hoisted.containerMemoryLimitBytes.mockReturnValue(12 * GIB);

    const res = await app.inject({ method: "GET", url: "/api/v1/features" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.onnxCpuOnly).toBe(true);
    expect(body.toolUnavailableReasons).toEqual({
      "transparency-fixer": {
        reason: "insufficient-memory",
        requiredMemoryBytes: HR_MATTING_CPU_ESTIMATE_BYTES,
        limitBytes: 12 * GIB,
      },
    });
  });

  it("reports onnxCpuOnly=true and empty toolUnavailableReasons on a 24 GiB CPU host", async () => {
    hoisted.gpuMayBeAvailable.mockReturnValue(false);
    hoisted.containerMemoryLimitBytes.mockReturnValue(24 * GIB);

    const res = await app.inject({ method: "GET", url: "/api/v1/features" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.onnxCpuOnly).toBe(true);
    expect(body.toolUnavailableReasons).toEqual({});
  });

  it("reports onnxCpuOnly=false and empty toolUnavailableReasons when onnx GPU is available", async () => {
    hoisted.gpuMayBeAvailable.mockImplementation((fw) => fw === "onnx");
    hoisted.containerMemoryLimitBytes.mockReturnValue(12 * GIB);

    const res = await app.inject({ method: "GET", url: "/api/v1/features" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.onnxCpuOnly).toBe(false);
    expect(body.toolUnavailableReasons).toEqual({});
  });
});
