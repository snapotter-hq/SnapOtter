import { gpuDisabledByEnv, nvidiaDeviceVisible } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const only =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path);

describe("nvidiaDeviceVisible (#4449)", () => {
  it("sees native NVIDIA device nodes, including a container given only GPU 1", () => {
    expect(nvidiaDeviceVisible(only("/dev/nvidiactl", "/dev/nvidia1"))).toBe(true);
    expect(nvidiaDeviceVisible(only("/dev/nvidia0"))).toBe(true);
  });

  it.each([
    ["a WSL distro", "/usr/lib/wsl/lib/libcuda.so.1"],
    ["a container from the toolkit's legacy hook", "/usr/lib/x86_64-linux-gnu/libcuda.so.1"],
    ["a container from a CDI spec", "/usr/bin/nvidia-smi"],
  ])("sees an NVIDIA GPU under WSL2 in %s", (_layout, marker) => {
    expect(nvidiaDeviceVisible(only("/dev/dxg", marker))).toBe(true);
  });

  it("does not count /dev/dxg without an NVIDIA driver file", () => {
    // An Intel or AMD GPU, or an NVIDIA driver too old for CUDA on WSL, with
    // /usr/lib/wsl mounted in, next to the compat libcuda the image always ships.
    expect(
      nvidiaDeviceVisible(
        only("/dev/dxg", "/usr/lib/wsl/lib/libdxcore.so", "/usr/local/cuda/compat/libcuda.so.1"),
      ),
    ).toBe(false);
  });

  it("does not count an NVIDIA driver file without /dev/dxg", () => {
    expect(
      nvidiaDeviceVisible(
        only(
          "/usr/lib/wsl/lib/libcuda.so.1",
          "/usr/lib/x86_64-linux-gnu/libcuda.so.1",
          "/usr/bin/nvidia-smi",
        ),
      ),
    ).toBe(false);
  });

  it("is false with no GPU at all", () => {
    expect(nvidiaDeviceVisible(only())).toBe(false);
  });
});

describe("gpuDisabledByEnv (#4501)", () => {
  it("leaves GPU use on when neither variable is set", () => {
    expect(gpuDisabledByEnv({})).toBe(false);
    expect(gpuDisabledByEnv({ SNAPOTTER_GPU: undefined, CUDA_VISIBLE_DEVICES: undefined })).toBe(
      false,
    );
  });

  it.each(["0", "false", "no", " FALSE ", " 0 ", "0 ", " No "])(
    "turns GPU use off for SNAPOTTER_GPU=%j",
    (value) => {
      expect(gpuDisabledByEnv({ SNAPOTTER_GPU: value })).toBe(true);
    },
  );

  it.each(["1", "true", "yes", "", "  "])("leaves GPU use on for SNAPOTTER_GPU=%j", (value) => {
    expect(gpuDisabledByEnv({ SNAPOTTER_GPU: value })).toBe(false);
  });

  it.each(["", " ", "-1", "none", " NONE "])(
    "turns GPU use off for CUDA_VISIBLE_DEVICES=%j",
    (value) => {
      expect(gpuDisabledByEnv({ CUDA_VISIBLE_DEVICES: value })).toBe(true);
    },
  );

  it.each(["0", "0,1", "GPU-4d3c", " 2 "])(
    "leaves GPU use on for CUDA_VISIBLE_DEVICES=%j",
    (value) => {
      expect(gpuDisabledByEnv({ CUDA_VISIBLE_DEVICES: value })).toBe(false);
    },
  );

  it("lets either override turn GPU use off", () => {
    expect(gpuDisabledByEnv({ SNAPOTTER_GPU: "1", CUDA_VISIBLE_DEVICES: "-1" })).toBe(true);
    expect(gpuDisabledByEnv({ SNAPOTTER_GPU: "0", CUDA_VISIBLE_DEVICES: "0" })).toBe(true);
  });
});
