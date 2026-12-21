import { describe, expect, it } from "vitest";
import { fitTextScale } from "../../../apps/web/src/lib/pdf-editor/text-fit.js";

describe("fitTextScale", () => {
  it("is 1 when the text already fits", () => {
    expect(fitTextScale(() => 30, 200, 40)).toBe(1);
  });

  it("finds the scale at which the rewrapped text fits, like MuPDF's fit_scale", () => {
    // Wrapping keeps the text's area: at width w it is 16000 / w tall.
    const measure = (w: number) => 16_000 / w;
    // Fits when 16000 / (k * 200) <= k * 40, so k = sqrt(2) and the scale is 1 / sqrt(2).
    expect(fitTextScale(measure, 200, 40)).toBeCloseTo(1 / Math.SQRT2, 2);
  });

  it("handles text whose height does not shrink with width (many short lines)", () => {
    // Ten lines of 14 pt: 168 pt tall at any width; the box is 40 pt tall.
    const scale = fitTextScale(() => 168, 200, 40);
    expect(168 * scale).toBeLessThanOrEqual(40.1);
    expect(scale).toBeCloseTo(40 / 168, 2);
  });

  it("never returns zero for an empty or degenerate box", () => {
    expect(fitTextScale(() => 100, 200, 0)).toBeGreaterThan(0);
    expect(fitTextScale(() => 0, 0, 0)).toBe(1);
  });
});
