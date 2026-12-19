import { describe, expect, it } from "vitest";
import { gifFrameCount, gifWindowS } from "../../../apps/api/src/routes/tools/video-to-gif.js";

describe("gifFrameCount", () => {
  it("is duration times fps for whole frame counts", () => {
    expect(gifFrameCount(5, 12)).toBe(60);
    expect(gifFrameCount(0.5, 8)).toBe(4);
  });

  it("does not add a frame for float noise", () => {
    expect(gifFrameCount(0.1, 30)).toBe(3);
  });

  it("rounds a partial frame up", () => {
    expect(gifFrameCount(0.3, 12)).toBe(4);
  });

  it("never asks for fewer than one frame (#6010)", () => {
    expect(gifFrameCount(0.001, 22)).toBe(1);
    expect(gifFrameCount(Number.MIN_VALUE, 1)).toBe(1);
  });
});

describe("gifWindowS", () => {
  it("keeps the requested duration when the clip runs past it", () => {
    expect(gifWindowS(1, 2, 10)).toBe(2);
  });

  it("stops at the end of the source so the end padding never shows (#6275)", () => {
    expect(gifWindowS(0, 5, 1)).toBe(1);
    expect(gifWindowS(0.95, 5, 1)).toBeCloseTo(0.05);
  });

  it("leaves the request alone when the source duration is unknown", () => {
    expect(gifWindowS(3, 4, null)).toBe(4);
  });

  it("still asks for one frame at the very end of the clip", () => {
    expect(gifFrameCount(gifWindowS(0.95, 5, 1), 1)).toBe(1);
  });
});
