import { describe, expect, it } from "vitest";
import { gifFrameCount } from "../../../apps/api/src/routes/tools/video-to-gif.js";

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
