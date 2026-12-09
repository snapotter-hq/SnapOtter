/**
 * The settings lane derives `content-aware-resize` size axes from its schema,
 * which has no idea the source is a 640x426 fixture. A requested 8192 side is
 * more than the engine's 2x enlargement ceiling, so the route correctly
 * refuses it and the sweep counted a harness mistake as a failure (#5415).
 * These cases pin the clamp that keeps the case a real run.
 */

import { describe, expect, it } from "vitest";
import { CONTENT_AWARE_MAX_ENLARGE_RATIO } from "../../../packages/shared/src/content-aware-limits.js";
import type { PictAxis } from "../../helpers/zod-pict.js";
import { clampEnlargeAxesToSource, ENLARGE_AXIS_KEYS } from "../../qa/lib/size-axes.js";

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

describe("clampEnlargeAxesToSource", () => {
  it("caps width and height at the engine's ratio of the source", () => {
    const clamped = clampEnlargeAxesToSource(axes, source);
    expect(axis(clamped, "width").values).toEqual([
      1,
      Math.floor(640 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      Math.floor(640 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      null,
    ]);
    expect(axis(clamped, "height").values).toEqual([
      1,
      Math.floor(426 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      Math.floor(426 * CONTENT_AWARE_MAX_ENLARGE_RATIO),
      null,
    ]);
  });

  it("keeps every capped value at or below the ceiling", () => {
    const clamped = clampEnlargeAxesToSource(axes, source);
    for (const key of ["width", "height"]) {
      const limit = Math.floor((key === "width" ? source.width : source.height) * 2);
      for (const value of axis(clamped, key).values) {
        if (typeof value === "number") expect(value).toBeLessThanOrEqual(limit);
      }
    }
  });

  it("leaves values already inside the ceiling untouched", () => {
    const inside: PictAxis[] = [{ key: "width", values: [1, 320, 640, null] }];
    expect(clampEnlargeAxesToSource(inside, source)).toEqual(inside);
  });

  it("does not treat unrelated axes as size axes", () => {
    const clamped = clampEnlargeAxesToSource(axes, source);
    expect(axis(clamped, "protectFaces").values).toEqual([true, false, null]);
    expect(axis(clamped, "square").values).toEqual([true, false, null]);
  });

  it("returns the axes unchanged when the source size is unknown", () => {
    for (const bad of [null, { width: 0, height: 100 }, { width: 100, height: 0 }]) {
      expect(clampEnlargeAxesToSource(axes, bad)).toEqual(axes);
    }
  });

  it("names only width and height for clamping", () => {
    expect([...ENLARGE_AXIS_KEYS]).toEqual(["width", "height"]);
  });
});
