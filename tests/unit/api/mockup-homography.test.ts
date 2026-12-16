import { describe, expect, it } from "vitest";
import {
  applyHomography,
  DegenerateQuadError,
  isConvexQuad,
  type Quad,
  rectQuad,
  solveHomography,
  warpToQuad,
} from "../../../apps/api/src/lib/mockup/homography.js";

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe("solveHomography", () => {
  it("maps a rectangle onto itself as the identity", () => {
    const q = rectQuad(100, 50);
    const h = solveHomography(q, q);
    for (const [x, y] of [
      [0, 0],
      [100, 50],
      [37, 12],
    ]) {
      const p = applyHomography(h, x, y);
      close(p.x, x);
      close(p.y, y);
    }
  });

  it("sends each source corner exactly onto its destination corner", () => {
    const src = rectQuad(640, 480);
    const dst: Quad = [
      { x: 120, y: 80 },
      { x: 700, y: 40 },
      { x: 760, y: 560 },
      { x: 90, y: 610 },
    ];
    const h = solveHomography(src, dst);
    src.forEach((s, i) => {
      const p = applyHomography(h, s.x, s.y);
      close(p.x, dst[i].x, 1e-6);
      close(p.y, dst[i].y, 1e-6);
    });
  });

  it("foreshortens toward the narrow edge of a trapezoid", () => {
    const dst: Quad = [
      { x: 25, y: 0 },
      { x: 75, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const p = applyHomography(solveHomography(rectQuad(100, 100), dst), 50, 50);
    close(p.x, 50);
    // The wide edge is nearer the viewer, so the source midline sits closer to the far edge.
    close(p.y, 100 / 3);
  });

  it("rejects collinear, concave and bow-tie quads", () => {
    const line: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ];
    const concave: Quad = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 100 },
    ];
    const bowtie: Quad = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ];
    for (const bad of [line, concave, bowtie]) {
      expect(isConvexQuad(bad)).toBe(false);
      expect(() => solveHomography(rectQuad(10, 10), bad)).toThrow(DegenerateQuadError);
    }
  });

  it("rejects a non-finite corner", () => {
    const bad: Quad = [
      { x: 0, y: 0 },
      { x: Number.NaN, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(() => solveHomography(rectQuad(10, 10), bad)).toThrow(DegenerateQuadError);
  });
});

describe("warpToQuad", () => {
  function solid(w: number, h: number, rgba: [number, number, number, number]) {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
    return { data, width: w, height: h };
  }

  it("fills an axis-aligned quad and leaves the outside transparent", () => {
    const out = warpToQuad(
      solid(20, 20, [200, 10, 30, 255]),
      [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 30, y: 30 },
        { x: 10, y: 30 },
      ],
      40,
      40,
    );
    expect(out).not.toBeNull();
    const at = (x: number, y: number) => {
      const o = ((y - (out?.top ?? 0)) * (out?.width ?? 0) + (x - (out?.left ?? 0))) * 4;
      return Array.from(out?.data.slice(o, o + 4) ?? []);
    };
    expect(at(20, 20)).toEqual([200, 10, 30, 255]);
    expect(at(10, 10)).toEqual([200, 10, 30, 255]);
    expect(at(29, 29)).toEqual([200, 10, 30, 255]);
  });

  it("covers a skewed quad partially along its slanted edge", () => {
    const out = warpToQuad(
      solid(10, 10, [0, 255, 0, 255]),
      [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 10, y: 20 },
        { x: 0, y: 20 },
      ],
      20,
      20,
    );
    const alphaAt = (x: number, y: number) => out?.data[(y * (out?.width ?? 0) + x) * 4 + 3];
    expect(alphaAt(2, 10)).toBe(255);
    expect(alphaAt(18, 18)).toBe(0);
    const edge = alphaAt(14, 10) ?? 0;
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(255);
  });

  it("returns null when the quad lies outside the canvas", () => {
    const out = warpToQuad(
      solid(4, 4, [1, 2, 3, 255]),
      [
        { x: 100, y: 100 },
        { x: 110, y: 100 },
        { x: 110, y: 110 },
        { x: 100, y: 110 },
      ],
      50,
      50,
    );
    expect(out).toBeNull();
  });
});
