import { describe, expect, it } from "vitest";
import {
  eventClientPoint,
  isTapGesture,
  rotatedBoundingBox,
  toNormalizedRect,
} from "@/lib/sign-geometry";

describe("sign-geometry", () => {
  it("normalizes a pixel rect against the render size", () => {
    expect(toNormalizedRect({ x: 50, y: 100, w: 25, h: 10 }, 100, 200)).toEqual({
      x: 0.5,
      y: 0.5,
      w: 0.25,
      h: 0.05,
    });
  });

  it("bounding box of an unrotated rect is unchanged", () => {
    expect(rotatedBoundingBox(40, 20, 0)).toEqual({ w: 40, h: 20 });
  });

  it("bounding box of a 90deg rotation swaps w/h", () => {
    const b = rotatedBoundingBox(40, 20, 90);
    expect(b.w).toBeCloseTo(20, 5);
    expect(b.h).toBeCloseTo(40, 5);
  });

  it("bounding box grows for a 45deg rotation", () => {
    const b = rotatedBoundingBox(40, 20, 45);
    expect(b.w).toBeCloseTo((40 + 20) / Math.SQRT2, 5);
    expect(b.h).toBeCloseTo((40 + 20) / Math.SQRT2, 5);
  });
});

describe("eventClientPoint", () => {
  it("reads a mouse event's client position", () => {
    expect(eventClientPoint({ clientX: 12, clientY: 34 })).toEqual({ x: 12, y: 34 });
  });

  it("reads the finger that lifted from changedTouches", () => {
    const evt = { changedTouches: [{ clientX: 20, clientY: 40 }], touches: [] };
    expect(eventClientPoint(evt)).toEqual({ x: 20, y: 40 });
  });

  it("falls back to touches when changedTouches is empty", () => {
    const evt = { changedTouches: [], touches: [{ clientX: 7, clientY: 8 }] };
    expect(eventClientPoint(evt)).toEqual({ x: 7, y: 8 });
  });

  it("returns null when the event carries no position", () => {
    expect(eventClientPoint({})).toBeNull();
  });
});

describe("isTapGesture", () => {
  it("treats a still pointer as a tap", () => {
    expect(isTapGesture({ x: 100, y: 100 }, { x: 100, y: 100 }, 10)).toBe(true);
  });

  it("allows a little jitter under the slop", () => {
    expect(isTapGesture({ x: 100, y: 100 }, { x: 103, y: 104 }, 10)).toBe(true);
  });

  it("treats a pointer that panned the page as not a tap", () => {
    expect(isTapGesture({ x: 100, y: 100 }, { x: 100, y: 260 }, 10)).toBe(false);
  });

  it("measures diagonally, not per axis", () => {
    // 8px right and 8px down is 11.3px away: over a 10px slop.
    expect(isTapGesture({ x: 0, y: 0 }, { x: 8, y: 8 }, 10)).toBe(false);
  });

  it("keeps the old behaviour when a gesture has no recorded start", () => {
    expect(isTapGesture(null, { x: 4, y: 4 }, 10)).toBe(true);
    expect(isTapGesture({ x: 4, y: 4 }, null, 10)).toBe(true);
  });
});
