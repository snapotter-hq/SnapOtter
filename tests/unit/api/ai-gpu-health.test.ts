import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDispatcherStatusMock, isGpuAvailableMock } = vi.hoisted(() => ({
  getDispatcherStatusMock: vi.fn(),
  isGpuAvailableMock: vi.fn(),
}));

vi.mock("@snapotter/ai", () => ({
  getDispatcherStatus: getDispatcherStatusMock,
  isGpuAvailable: isGpuAvailableMock,
}));

import {
  AI_GPU_FALLBACK_WARNING,
  aiGpuHealth,
  publicHealthWarning,
} from "../../../apps/api/src/lib/ai-gpu-health.js";

function dispatcherStatus(overrides: Record<string, unknown> = {}) {
  return {
    running: true,
    ready: true,
    failed: false,
    gpu: true,
    pid: 123,
    consecutiveCrashes: 0,
    consecutiveScriptFailures: 0,
    lastRecycleReason: null,
    device: null,
    gpuExpected: false,
    gpuFallback: false,
    ...overrides,
  };
}

describe("AI GPU health", () => {
  beforeEach(() => {
    isGpuAvailableMock.mockReturnValue(true);
    getDispatcherStatusMock.mockReturnValue(dispatcherStatus());
  });

  it("reports the sidecar's actual execution device beside the driver probe", () => {
    getDispatcherStatusMock.mockReturnValue(
      dispatcherStatus({ device: "cpu", gpuExpected: true, gpuFallback: true }),
    );

    expect(aiGpuHealth()).toEqual({
      gpu: true,
      device: "cpu",
      gpuExpected: true,
      gpuFallback: true,
    });
  });

  it("adds the public health warning only when the sidecar fell back to CPU", () => {
    expect(publicHealthWarning()).toBeUndefined();

    getDispatcherStatusMock.mockReturnValue(
      dispatcherStatus({ device: "cpu", gpuExpected: true, gpuFallback: true }),
    );

    expect(publicHealthWarning()).toBe(AI_GPU_FALLBACK_WARNING);
    expect(AI_GPU_FALLBACK_WARNING).toMatch(/CUDA/);
    expect(AI_GPU_FALLBACK_WARNING).toMatch(/CPU/);
  });

  it("stays quiet on a CPU-only host that never expected CUDA", () => {
    isGpuAvailableMock.mockReturnValue(false);
    getDispatcherStatusMock.mockReturnValue(
      dispatcherStatus({ gpu: false, device: "cpu", gpuExpected: false, gpuFallback: false }),
    );

    expect(aiGpuHealth()).toMatchObject({ device: "cpu", gpuFallback: false });
    expect(publicHealthWarning()).toBeUndefined();
  });

  it("is wired into the public and admin health routes", () => {
    const source = readFileSync(new URL("../../../apps/api/src/index.ts", import.meta.url), "utf8");
    expect(source).toMatch(/publicHealthWarning\(\)/);
    expect(source).toMatch(/\bai:\s*\{[^}]*\baiGpuHealth\(\)/s);
  });
});
