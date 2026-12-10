import { describe, expect, it } from "vitest";
import {
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_OUTPUT_PIXELS,
} from "../../../packages/shared/src/constants.js";
import { EXAM_PRESETS, examPresetPixels } from "../../../packages/shared/src/exam-presets.js";

describe("exam preset catalog", () => {
  it("has a unique id per entry", () => {
    const ids = EXAM_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("covers SSC, UPSC, IBPS, NEET and GATE with both a photo and a signature", () => {
    for (const authority of ["SSC", "UPSC", "IBPS", "NEET", "GATE"]) {
      const entries = EXAM_PRESETS.filter((p) => p.authority === authority);
      expect(entries.map((p) => p.kind).sort(), authority).toEqual(["photo", "signature"]);
    }
  });

  it("carries a website source and a last-checked date on every entry", () => {
    for (const preset of EXAM_PRESETS) {
      expect(preset.source.url, preset.id).toMatch(/^https:\/\//);
      expect(preset.source.label.trim(), preset.id).not.toBe("");
      expect(preset.source.lastChecked, preset.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Guards a typo'd year, not the exact day: a spec cannot have been read
      // before the tools existed.
      expect(preset.source.lastChecked >= "2026-01-01", preset.id).toBe(true);
    }
  });

  it("gives every entry a KB band where the floor is below the ceiling", () => {
    for (const preset of EXAM_PRESETS) {
      expect(preset.maxKb, preset.id).toBeGreaterThan(0);
      if (preset.minKb !== undefined) {
        expect(preset.minKb, preset.id).toBeGreaterThanOrEqual(0);
        expect(preset.minKb, preset.id).toBeLessThan(preset.maxKb);
      }
    }
  });

  it("keeps every pixel target inside the resize route's limits", () => {
    for (const preset of EXAM_PRESETS) {
      const pixels = examPresetPixels(preset);
      if (!pixels) continue;
      expect(pixels.width, preset.id).toBeGreaterThan(0);
      expect(pixels.height, preset.id).toBeGreaterThan(0);
      expect(pixels.width, preset.id).toBeLessThanOrEqual(MAX_RESIZE_OUTPUT_DIMENSION);
      expect(pixels.height, preset.id).toBeLessThanOrEqual(MAX_RESIZE_OUTPUT_DIMENSION);
      expect(pixels.width * pixels.height, preset.id).toBeLessThanOrEqual(MAX_RESIZE_OUTPUT_PIXELS);
    }
  });
});

// One row per entry: the published box, the published KB band, and (for a
// physical box) the pixels the panel fills in. These are the numbers an
// applicant is rejected for missing, so they are pinned rather than derived.
describe("exam preset specs", () => {
  const specs: Record<
    string,
    {
      pixels: { width: number; height: number } | null;
      minKb?: number;
      maxKb: number;
    }
  > = {
    "ssc-photo": { pixels: { width: 413, height: 531 }, minKb: 20, maxKb: 50 },
    "ssc-signature": { pixels: { width: 472, height: 236 }, minKb: 10, maxKb: 20 },
    "ibps-photo": { pixels: { width: 200, height: 230 }, minKb: 20, maxKb: 50 },
    "ibps-signature": { pixels: { width: 140, height: 60 }, minKb: 10, maxKb: 20 },
    "upsc-photo": { pixels: null, minKb: 20, maxKb: 200 },
    "upsc-signature": { pixels: { width: 350, height: 350 }, minKb: 20, maxKb: 100 },
    "neet-photo": { pixels: null, minKb: 10, maxKb: 200 },
    "neet-signature": { pixels: null, minKb: 10, maxKb: 100 },
    "gate-photo": { pixels: { width: 413, height: 531 }, minKb: 5, maxKb: 600 },
    "gate-signature": { pixels: { width: 250, height: 80 }, minKb: 3, maxKb: 300 },
    "us-visa-photo": { pixels: { width: 600, height: 600 }, maxKb: 240 },
  };

  it("covers every catalog entry", () => {
    expect(EXAM_PRESETS.map((p) => p.id).sort()).toEqual(Object.keys(specs).sort());
  });

  it.each(Object.entries(specs))("%s", (id, spec) => {
    const preset = EXAM_PRESETS.find((p) => p.id === id);
    expect(preset, id).toBeDefined();
    if (!preset) return;
    expect(examPresetPixels(preset), `${id} pixels`).toEqual(spec.pixels);
    expect(preset.minKb, `${id} floor`).toBe(spec.minKb);
    expect(preset.maxKb, `${id} ceiling`).toBe(spec.maxKb);
  });
});
