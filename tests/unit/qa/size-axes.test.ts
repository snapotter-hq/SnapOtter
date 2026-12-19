/**
 * The settings lane derives `content-aware-resize` size axes from its schema,
 * which has no idea the source is a 640x426 fixture. A requested 8192 side is
 * more than the engine's 2x enlargement ceiling, and a 1-pixel side beside an
 * enlarged one panics caire. Both were counted as harness failures (#5415).
 * These cases pin the clamp that keeps the matrix a set of real runs.
 */

import { describe, expect, it } from "vitest";
import { CONTENT_AWARE_MAX_ENLARGE_RATIO } from "../../../packages/shared/src/content-aware-limits.js";
import type { PictAxis } from "../../helpers/zod-pict.js";
import {
  clampSizeAxesToSource,
  MIN_SIZE_SOURCE_RATIO,
  SIZE_AXIS_KEYS,
} from "../../qa/lib/size-axes.js";

const source = { width: 640, height: 426 };

function axis(axes: PictAxis[], key: string): PictAxis {
  const found = axes.find((entry) => entry.key === key);
  if (!found) throw new Error(`missing axis ${key}`);
  return found;
}

const axes: PictAxis[] = [
  { key: "width", values: [1, 8192, 16383, null] },
  { key: "height", values: [1, 8192, 16383, null] },
  { key: "protectFaces", values: [true, false, null] },
  { key: "square", values: [true, false, null] },
];

describe("clampSizeAxesToSource", () => {
  it("caps width and height at the engine's ratio of the source", () => {
    const clamped = clampSizeAxesToSource(axes, source);
    expect(axis(clamped, "width").values).toEqual([
      Math.floor(640 * MIN_SIZE_SOURCE_RATIO),
      Math.floor(640 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      Math.floor(640 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      null,
    ]);
    expect(axis(clamped, "height").values).toEqual([
      Math.floor(426 * MIN_SIZE_SOURCE_RATIO),
      Math.floor(426 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      Math.floor(426 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      null,
    ]);
  });

  it("lifts a one-pixel side to the floor so the engine is not handed a degenerate target", () => {
    const clamped = clampSizeAxesToSource(axes, source);
    expect(axis(clamped, "width").values[0]).toBeGreaterThan(1);
    expect(axis(clamped, "height").values[0]).toBeGreaterThan(1);
  });

  it("keeps every value inside the safe band", () => {
    const clamped = clampSizeAxesToSource(axes, source);
    for (const key of ["width", "height"]) {
      const side = key === "width" ? source.width : source.height;
      const min = Math.max(1, Math.floor(side * MIN_SIZE_SOURCE_RATIO));
      const max = Math.floor(side * 2);
      for (const value of axis(clamped, key).values) {
        if (typeof value !== "number") continue;
        expect(value).toBeGreaterThanOrEqual(min);
        expect(value).toBeLessThanOrEqual(max);
      }
    }
  });

  it("leaves values already inside the band untouched", () => {
    const inside: PictAxis[] = [{ key: "width", values: [160, 320, 640, null] }];
    expect(clampSizeAxesToSource(inside, source)).toEqual(inside);
  });

  it("does not treat unrelated axes as size axes", () => {
    const clamped = clampSizeAxesToSource(axes, source);
    expect(axis(clamped, "protectFaces").values).toEqual([true, false, null]);
    expect(axis(clamped, "square").values).toEqual([true, false, null]);
  });

  it("returns the axes unchanged when the source size is unknown", () => {
    for (const bad of [null, { width: 0, height: 100 }, { width: 100, height: 0 }]) {
      expect(clampSizeAxesToSource(axes, bad)).toEqual(axes);
    }
  });

  it("names only width and height for clamping", () => {
    expect([...SIZE_AXIS_KEYS]).toEqual(["width", "height"]);
  });
});
