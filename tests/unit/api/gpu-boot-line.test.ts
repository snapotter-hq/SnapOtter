import { describe, expect, it } from "vitest";
import { gpuBootLine } from "../../../apps/api/src/lib/gpu-boot-line.js";

describe("gpuBootLine", () => {
  it("reports the hardware without claiming CUDA is in use", () => {
    // Fresh GPU deployment: passthrough works, but no torch/ONNX runtime is
    // installed until the first AI bundle, and the sidecar has not started.
    const line = gpuBootLine(true);
    expect(line).toContain("GPU hardware detected");
    expect(line).toContain("first AI tool request");
    expect(line).not.toContain("No GPU detected");
    expect(line).not.toContain("will use CUDA acceleration");
  });

  it("keeps the plain no-GPU warning for hosts without a GPU", () => {
    expect(gpuBootLine(false)).toBe("[WARN] No GPU detected -- AI tools will use CPU (slower)");
  });

  it("says the override forces CPU instead of promising CUDA after a bundle install (#4501)", () => {
    const line = gpuBootLine(false, true);
    expect(line).toContain("disabled by SNAPOTTER_GPU or CUDA_VISIBLE_DEVICES");
    expect(line).toContain("will use CPU");
    expect(line).not.toContain("uses CUDA");
    expect(line).not.toContain("No GPU detected");
  });
});
