import { describe, expect, it } from "vitest";
import {
  MIN_BOX,
  moveRect,
  pointToFraction,
  rectFromDrag,
  resizeRect,
} from "@/lib/pdf-draw-geometry";

describe("rectFromDrag", () => {
  it("normalizes a drag in any direction", () => {
    expect(rectFromDrag({ x: 0.5, y: 0.6 }, { x: 0.2, y: 0.1 })).toEqual({
      x: 0.2,
      y: 0.1,
      w: 0.3,
      h: 0.5,
    });
  });
  it("keeps the box on the page", () => {
    const r = rectFromDrag({ x: 0.9, y: 0.9 }, { x: 1.4, y: 1.4 });
    expect(r.x + r.w).toBeLessThanOrEqual(1);
    expect(r.y + r.h).toBeLessThanOrEqual(1);
  });
});

describe("moveRect / resizeRect", () => {
  const rect = { x: 0.4, y: 0.4, w: 0.2, h: 0.1 };
  it("moves by the delta", () => {
    const moved = moveRect(rect, 0.1, -0.1);
    expect(moved.x).toBeCloseTo(0.5);
    expect(moved.y).toBeCloseTo(0.3);
  });
  it("stops at the page edges", () => {
    const far = moveRect(rect, 5, 5);
    expect(far.x).toBeCloseTo(0.8);
    expect(far.y).toBeCloseTo(0.9);
    expect(moveRect(rect, -5, -5)).toMatchObject({ x: 0, y: 0 });
  });
  it("resizes from the corner, never below the minimum nor past the edge", () => {
    const grown = resizeRect(rect, 0.1, 0.1);
    expect(grown.w).toBeCloseTo(0.3);
    expect(grown.h).toBeCloseTo(0.2);
    expect(resizeRect(rect, -5, -5)).toMatchObject({ w: MIN_BOX, h: MIN_BOX });
    const maxed = resizeRect(rect, 5, 5);
    expect(maxed.w).toBeCloseTo(0.6);
    expect(maxed.h).toBeCloseTo(0.6);
  });
});

describe("pointToFraction", () => {
  const bounds = { left: 100, top: 50, width: 400, height: 200 };
  it("maps a client point to page fractions", () => {
    expect(pointToFraction(300, 150, bounds)).toEqual({ x: 0.5, y: 0.5 });
  });
  it("clamps points outside the page", () => {
    expect(pointToFraction(0, 1000, bounds)).toEqual({ x: 0, y: 1 });
  });
  it("survives an unlaid-out (zero-size) element", () => {
    expect(pointToFraction(10, 10, { left: 0, top: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
  });
});
