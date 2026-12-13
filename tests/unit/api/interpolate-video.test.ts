import { describe, expect, it } from "vitest";
import {
  interpolationTargetFps,
  MINTERPOLATE_PRESETS,
  minterpolateFilter,
} from "../../../apps/api/src/routes/tools/interpolate-video.js";

const base = {
  mode: "fps" as const,
  fps: 60,
  multiplier: 2 as const,
  quality: "standard" as const,
};

describe("interpolationTargetFps", () => {
  it("uses the absolute target in fps mode", () => {
    expect(interpolationTargetFps({ ...base, fps: 120 }, 30)).toBe(120);
  });

  it("multiplies the source rate and rounds to three decimals", () => {
    expect(interpolationTargetFps({ ...base, mode: "multiplier" }, 29.97002997)).toBe(59.94);
    expect(interpolationTargetFps({ ...base, mode: "multiplier", multiplier: 4 }, 8)).toBe(32);
  });

  it("refuses a multiplier when the source rate is unknown", () => {
    expect(() => interpolationTargetFps({ ...base, mode: "multiplier" }, undefined)).toThrowError(
      /Could not read the source frame rate/,
    );
    try {
      interpolationTargetFps({ ...base, mode: "multiplier" }, undefined);
    } catch (error) {
      expect((error as { code?: string }).code).toBe("SOURCE_FPS_UNKNOWN");
    }
  });
});

describe("minterpolateFilter", () => {
  it("writes the target rate before the preset options", () => {
    const filter = minterpolateFilter(60, "standard");
    expect(filter.startsWith("minterpolate=fps=60:")).toBe(true);
    for (const [key, value] of Object.entries(MINTERPOLATE_PRESETS.standard)) {
      expect(filter).toContain(`${key}=${value}`);
    }
  });

  it("switches the high preset to the wider search and adaptive compensation", () => {
    const filter = minterpolateFilter(120, "high");
    expect(filter).toContain("mc_mode=aobmc");
    expect(filter).toContain("me=umh");
    expect(filter).toContain("search_param=64");
    expect(filter).toContain("vsbmc=1");
  });

  it("keeps motion compensated interpolation in both presets", () => {
    for (const quality of ["standard", "high"] as const) {
      expect(minterpolateFilter(60, quality)).toContain("mi_mode=mci");
    }
  });
});
