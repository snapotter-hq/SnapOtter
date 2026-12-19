import { describe, expect, it } from "vitest";
import {
  defaultPixelateBlockSize,
  PIXELATE_BLOCK_SIZE_FLOOR,
  PIXELATE_BLOCK_SIZE_MAX,
} from "@/lib/pixelate-defaults";

describe("defaultPixelateBlockSize", () => {
  it("keeps the 12 px floor for small images", () => {
    expect(defaultPixelateBlockSize({ w: 400, h: 300 })).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
    expect(defaultPixelateBlockSize({ w: 800, h: 600 })).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
  });

  it("scales with the long edge of a large image", () => {
    // 4000 / 300 rounds to 13, the case #5734 reported.
    expect(defaultPixelateBlockSize({ w: 4000, h: 3000 })).toBe(13);
    expect(defaultPixelateBlockSize({ w: 9000, h: 100 })).toBe(30);
  });

  it("never exceeds the slider maximum", () => {
    expect(defaultPixelateBlockSize({ w: 100_000, h: 100 })).toBe(PIXELATE_BLOCK_SIZE_MAX);
  });

  it("falls back to the floor when the dimensions are missing or invalid", () => {
    expect(defaultPixelateBlockSize(null)).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
    expect(defaultPixelateBlockSize(undefined)).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
    expect(defaultPixelateBlockSize({ w: 0, h: 0 })).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
    expect(defaultPixelateBlockSize({ w: Number.NaN, h: 100 })).toBe(PIXELATE_BLOCK_SIZE_FLOOR);
  });
});
