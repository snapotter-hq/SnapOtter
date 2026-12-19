import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const { hwAccelStatusMock } = vi.hoisted(() => ({ hwAccelStatusMock: vi.fn() }));

vi.mock("@snapotter/media-engine", () => ({ hwAccelStatus: hwAccelStatusMock }));

import { mediaHealth } from "../../../apps/api/src/lib/media-health.js";

const baseStatus = {
  requested: null,
  recognized: false,
  active: [],
  missing: [],
  unusable: [],
  unmapped: [],
  probeError: null,
};

describe("mediaHealth", () => {
  it("reports the hardware encoders that ran a trial encode", () => {
    hwAccelStatusMock.mockReturnValue({
      ...baseStatus,
      requested: "nvenc",
      recognized: true,
      active: ["h264_nvenc", "hevc_nvenc"],
      unmapped: ["av1"],
    });

    expect(mediaHealth()).toEqual({
      requested: "nvenc",
      recognized: true,
      active: ["h264_nvenc", "hevc_nvenc"],
      missing: [],
      unusable: [],
      unmapped: ["av1"],
      probeError: null,
    });
  });

  it("reports a configured family whose encoders cannot run", () => {
    hwAccelStatusMock.mockReturnValue({
      ...baseStatus,
      requested: "vaapi",
      recognized: true,
      unusable: ["h264_vaapi", "hevc_vaapi"],
    });

    expect(mediaHealth()).toEqual({
      requested: "vaapi",
      recognized: true,
      active: [],
      missing: [],
      unusable: ["h264_vaapi", "hevc_vaapi"],
      unmapped: [],
      probeError: null,
    });
  });

  it("reports an unset or unrecognised family without probing", () => {
    hwAccelStatusMock.mockReturnValue({ ...baseStatus, requested: "nonsense" });

    expect(mediaHealth()).toEqual({ ...baseStatus, requested: "nonsense" });
  });

  it("scrubs the resolved ffmpeg path out of probeError", () => {
    hwAccelStatusMock.mockReturnValue({
      ...baseStatus,
      requested: "vaapi",
      recognized: true,
      probeError: "/opt/ffmpeg/bin/ffmpeg -encoders exited code 3",
    });

    const status = mediaHealth();
    expect(status.probeError).toBe("[internal] -encoders exited code 3");
    expect(status.probeError).not.toContain("/opt/ffmpeg");
  });

  it("is included in the admin health response", () => {
    const source = readFileSync(new URL("../../../apps/api/src/index.ts", import.meta.url), "utf8");
    expect(source).toMatch(/\bmedia:\s*mediaHealth\(\)/);
  });
});
