import { clampRegionBlockSize } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { clampRegionBlockSize as apiClampRegionBlockSize } from "../../../apps/api/src/lib/pixelate-region.js";

describe("clampRegionBlockSize", () => {
  it("keeps a block that already leaves a grid", () => {
    expect(clampRegionBlockSize(12, 200, 160)).toBe(12);
    expect(clampRegionBlockSize(20, 200, 160)).toBe(20);
  });

  it("caps a block wider than half the region so the grid stays 2x2", () => {
    expect(clampRegionBlockSize(128, 60, 50)).toBe(25);
    expect(clampRegionBlockSize(128, 40, 40)).toBe(20);
    expect(clampRegionBlockSize(12, 10, 10)).toBe(5);
  });

  it("never goes below the minimum block", () => {
    expect(clampRegionBlockSize(12, 2, 2)).toBe(2);
    expect(clampRegionBlockSize(2, 1, 1)).toBe(2);
  });

  it("is the same clamp the API route imports", () => {
    expect(apiClampRegionBlockSize).toBe(clampRegionBlockSize);
  });
});
