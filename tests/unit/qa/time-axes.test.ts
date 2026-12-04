/**
 * QA settings lanes derive time axes from the schema and used to hand the
 * container start offsets past the end of the fixture, which it rightly
 * refuses (#4704). These cases pin the clamp that keeps the axes inside the
 * file without dropping the non-zero start from the matrix.
 */

import { describe, expect, it } from "vitest";
import type { PictAxis } from "../../helpers/zod-pict.js";
import {
  clampStartAxesToDuration,
  probeMediaDurationS,
  START_AXIS_KEYS,
} from "../../qa/lib/time-axes.js";

const videoToGifAxes: PictAxis[] = [
  { key: "fps", values: [1, 16, 30, null] },
  { key: "width", values: [64, 672, 1280, null] },
  { key: "startS", values: [0, 50, 100, null] },
  { key: "durationS", values: [1, 30.5, 60, null] },
];

function axis(axes: PictAxis[], key: string): PictAxis {
  const found = axes.find((entry) => entry.key === key);
  if (!found) throw new Error(`missing axis ${key}`);
  return found;
}

describe("clampStartAxesToDuration", () => {
  it("replaces start offsets past a 30 s fixture", () => {
    const axes = clampStartAxesToDuration(videoToGifAxes, 30.111328);
    expect(axis(axes, "startS").values).toEqual([0, 7.528, 7.528, null]);
    for (const value of axis(axes, "startS").values) {
      if (typeof value === "number") expect(value).toBeLessThan(30.111328);
    }
  });

  it("keeps the clamp in the first quarter of a short fixture", () => {
    const axes = clampStartAxesToDuration(videoToGifAxes, 1);
    expect(axis(axes, "startS").values).toEqual([0, 0.25, 0.25, null]);
  });

  it("leaves values already inside the fixture untouched", () => {
    const axes = clampStartAxesToDuration([{ key: "startS", values: [0, 0.25, null] }], 30.111328);
    expect(axes).toEqual([{ key: "startS", values: [0, 0.25, null] }]);
  });

  it("clamps cutStartS as well as startS", () => {
    const axes = clampStartAxesToDuration(
      [
        { key: "startS", values: [0, 50] },
        { key: "cutStartS", values: [0, 50] },
      ],
      1,
    );
    expect(axis(axes, "startS").values).toEqual([0, 0.25]);
    expect(axis(axes, "cutStartS").values).toEqual([0, 0.25]);
  });

  it("does not treat lengths or pixel coordinates as start offsets", () => {
    const axes = clampStartAxesToDuration(
      [
        { key: "durationS", values: [1, 60] },
        { key: "x", values: [0, 50, 100] },
        { key: "y", values: [0, 50, 100] },
      ],
      1,
    );
    expect(axis(axes, "durationS").values).toEqual([1, 60]);
    expect(axis(axes, "x").values).toEqual([0, 50, 100]);
    expect(axis(axes, "y").values).toEqual([0, 50, 100]);
  });

  it("returns the axes unchanged when the duration is unknown", () => {
    for (const duration of [null, 0, -1, Number.NaN]) {
      expect(clampStartAxesToDuration(videoToGifAxes, duration)).toEqual(videoToGifAxes);
    }
  });

  it("only names start offsets for clamping", () => {
    expect([...START_AXIS_KEYS]).toEqual(["startS", "cutStartS"]);
  });
});

describe("probeMediaDurationS", () => {
  it("returns null for a path that is not readable media", async () => {
    await expect(probeMediaDurationS("/nonexistent/i4704.mp4")).resolves.toBeNull();
  });
});
