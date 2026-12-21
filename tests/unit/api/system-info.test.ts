import { afterEach, describe, expect, it, vi } from "vitest";

const mockExistsSync = vi.hoisted(() => vi.fn());
const mockDeployMode = vi.hoisted(() => vi.fn());

vi.mock("node:fs", () => ({
  existsSync: mockExistsSync,
}));
vi.mock("../../../apps/api/src/lib/deploy-mode.js", () => ({
  deployMode: mockDeployMode,
}));

import { APP_VERSION } from "@snapotter/shared";
import { gatherSystemProperties } from "../../../apps/api/src/lib/system-info.js";

describe("gatherSystemProperties", () => {
  const origArch = process.arch;

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process, "arch", { value: origArch, configurable: true });
    mockExistsSync.mockReset();
    mockDeployMode.mockReset();
    delete process.env.SNAPOTTER_GPU;
    delete process.env.CUDA_VISIBLE_DEVICES;
  });

  it("reports arm64 for an arm64 process", () => {
    Object.defineProperty(process, "arch", { value: "arm64", configurable: true });
    mockDeployMode.mockReturnValue("native");
    mockExistsSync.mockReturnValue(false);
    expect(gatherSystemProperties().arch).toBe("arm64");
  });

  it("reports amd64 for an x64 process", () => {
    Object.defineProperty(process, "arch", { value: "x64", configurable: true });
    mockDeployMode.mockReturnValue("native");
    mockExistsSync.mockReturnValue(false);
    expect(gatherSystemProperties().arch).toBe("amd64");
  });

  it("reports gpu_present true when /dev/nvidia0 exists", () => {
    mockExistsSync.mockImplementation((p: string) => p === "/dev/nvidia0");
    mockDeployMode.mockReturnValue("external");
    expect(gatherSystemProperties().gpu_present).toBe(true);
  });

  it("reports gpu_present false when /dev/nvidia0 is absent", () => {
    mockExistsSync.mockReturnValue(false);
    mockDeployMode.mockReturnValue("external");
    expect(gatherSystemProperties().gpu_present).toBe(false);
  });

  it("reports gpu_present true for an NVIDIA GPU under WSL2 (#4449)", () => {
    // Docker on WSL2 through the toolkit's legacy hook: /dev/dxg and no /dev/nvidia*.
    mockExistsSync.mockImplementation(
      (p: string) => p === "/dev/dxg" || p === "/usr/lib/x86_64-linux-gnu/libcuda.so.1",
    );
    mockDeployMode.mockReturnValue("external");
    expect(gatherSystemProperties().gpu_present).toBe(true);
  });

  it.each(["0", "false", "no", " FALSE ", " 0 "])(
    "reports gpu_present false when /dev/nvidia0 exists but SNAPOTTER_GPU=%j (#4501)",
    (value) => {
      mockExistsSync.mockImplementation((p: string) => p === "/dev/nvidia0");
      mockDeployMode.mockReturnValue("external");
      process.env.SNAPOTTER_GPU = value;
      expect(gatherSystemProperties().gpu_present).toBe(false);
    },
  );

  it.each(["", "-1", "none", " NONE "])(
    "reports gpu_present false when /dev/nvidia0 exists but CUDA_VISIBLE_DEVICES=%j (#4501)",
    (value) => {
      mockExistsSync.mockImplementation((p: string) => p === "/dev/nvidia0");
      mockDeployMode.mockReturnValue("external");
      process.env.CUDA_VISIBLE_DEVICES = value;
      expect(gatherSystemProperties().gpu_present).toBe(false);
    },
  );

  it("carries the app version so release adoption is measurable", () => {
    mockDeployMode.mockReturnValue("embedded");
    mockExistsSync.mockReturnValue(false);
    expect(gatherSystemProperties().app_version).toBe(APP_VERSION);
  });

  it("passes through deploy mode and os platform", () => {
    mockDeployMode.mockReturnValue("embedded");
    mockExistsSync.mockReturnValue(false);
    const props = gatherSystemProperties();
    expect(props.deploy_mode).toBe("embedded");
    expect(props.os_platform).toBe(process.platform);
  });

  it("adds the desktop host facts when running in the desktop app", () => {
    vi.stubEnv("SNAPOTTER_DESKTOP", "1");
    vi.stubEnv("SNAPOTTER_HOST_OS", "darwin");
    vi.stubEnv("SNAPOTTER_HOST_ARCH", "arm64");
    vi.stubEnv("SNAPOTTER_INSTALL_FORMAT", "dmg");
    vi.stubEnv("SNAPOTTER_RUNTIME_BACKEND", "vz-vfkit");
    mockDeployMode.mockReturnValue("desktop");
    mockExistsSync.mockReturnValue(false);
    expect(gatherSystemProperties()).toMatchObject({
      deploy_mode: "desktop",
      host_os: "darwin",
      host_arch: "arm64",
      install_format: "dmg",
      runtime_backend: "vz-vfkit",
    });
  });

  it("adds no desktop keys anywhere else, even if the host variables leak in", () => {
    vi.stubEnv("SNAPOTTER_DESKTOP", undefined);
    vi.stubEnv("SNAPOTTER_HOST_OS", "darwin");
    vi.stubEnv("SNAPOTTER_HOST_RAM_GB", "16");
    mockDeployMode.mockReturnValue("external");
    mockExistsSync.mockReturnValue(false);
    expect(Object.keys(gatherSystemProperties()).sort()).toEqual([
      "app_version",
      "arch",
      "deploy_mode",
      "gpu_present",
      "os_platform",
    ]);
  });
});
