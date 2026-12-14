// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DEFAULT_TEXT_CURVE, textCurvePath } from "@/components/editor/common/text-curve";
import type { TextCurve } from "@/types/editor";

type PathInfo = {
  start: { x: number; y: number };
  end: { x: number; y: number };
  radius: number;
  largeArc: number;
  sweep: number;
};

/** Read the single-arc path the module emits, so assertions can talk geometry. */
function parsePath(data: string): PathInfo {
  const match =
    /^M ([\d.-]+) ([\d.-]+) A ([\d.-]+) ([\d.-]+) 0 ([01]) ([01]) ([\d.-]+) ([\d.-]+)$/.exec(data);
  if (!match) throw new Error(`Unexpected path data: ${data}`);
  return {
    start: { x: Number(match[1]), y: Number(match[2]) },
    end: { x: Number(match[7]), y: Number(match[8]) },
    radius: Number(match[3]),
    largeArc: Number(match[5]),
    sweep: Number(match[6]),
  };
}

function curve(overrides: Partial<TextCurve> = {}): TextCurve {
  return { ...DEFAULT_TEXT_CURVE, ...overrides };
}

describe("textCurvePath", () => {
  it("draws a half circle over the top with the text reading left to right", () => {
    // Over the top: the arc starts at the left point, peaks at the top, and
    // ends at the right point, so its bounding box is width x height = 2r x r.
    const path = textCurvePath(curve({ radius: 200, angle: 180, startOffset: 0 }));
    const parsed = parsePath(path.data);

    expect(path.width).toBe(400);
    expect(path.height).toBe(200);
    expect(parsed.radius).toBe(200);
    expect(parsed.sweep).toBe(1);
    expect(parsed.largeArc).toBe(0);
    expect(parsed.start).toEqual({ x: 0, y: 0 });
    expect(parsed.end).toEqual({ x: 400, y: 0 });
  });

  it("draws under the bottom with the opposite sweep flag, which keeps glyphs upright", () => {
    // Under the bottom: same endpoints, but the path travels through the lower
    // half, so the sweep flag is 0 and the glyph tops point at the center.
    const path = textCurvePath(curve({ radius: 200, angle: 180, direction: "down" }));
    const parsed = parsePath(path.data);

    expect(path.width).toBe(400);
    expect(path.height).toBe(200);
    expect(parsed.sweep).toBe(0);
    expect(parsed.start).toEqual({ x: 0, y: 0 });
    expect(parsed.end).toEqual({ x: 400, y: 0 });
  });

  it("wraps a full circle instead of collapsing to a point", () => {
    const path = textCurvePath(curve({ radius: 100, angle: 360 }));
    const parsed = parsePath(path.data);

    // Start and end can never coincide in one SVG arc segment, so the sweep
    // stops just short of a full turn.
    expect(parsed.start).not.toEqual(parsed.end);
    expect(path.width).toBe(200);
    expect(path.height).toBe(200);
    expect(parsed.largeArc).toBe(1);
  });

  it("keeps a smaller arc when the angle is small", () => {
    const path = textCurvePath(curve({ radius: 200, angle: 90 }));
    const parsed = parsePath(path.data);

    // A 90 degree top arc spans from the upper-left diagonal to the top-right
    // diagonal, so it is 2r * cos(45) wide and r * (1 - cos(45)) tall.
    expect(path.width).toBeCloseTo(282.843, 2);
    expect(path.height).toBeCloseTo(58.579, 2);
    expect(parsed.largeArc).toBe(0);
  });

  it("moves the first glyph along the arc with startOffset", () => {
    const plain = textCurvePath(curve({ radius: 200, startOffset: 0 }));
    const offset = textCurvePath(curve({ radius: 200, startOffset: 50 }));

    expect(offset.data).not.toBe(plain.data);
    // The path begins further along the same circle: its left end moves down
    // from the leftmost point, so the arc keeps its width and gains height.
    expect(offset.width).toBe(plain.width);
    expect(offset.height).toBeGreaterThan(plain.height);
    expect(parsePath(offset.data).radius).toBe(200);
  });

  it("clamps values the UI cannot produce but a saved project could", () => {
    const path = textCurvePath(
      curve({ radius: 0, angle: 0, startOffset: -40, direction: "sideways" as never }),
    );
    const parsed = parsePath(path.data);

    expect(parsed.radius).toBe(10);
    expect(path.width).toBeGreaterThan(0);
    expect(path.data).not.toContain("NaN");
    // An invalid direction falls back to the top arc.
    expect(parsed.sweep).toBe(1);
    // A negative offset is treated as zero rather than shifting backwards.
    expect(path).toEqual(textCurvePath(curve({ radius: 10, angle: 1, direction: "up" })));
  });

  it("keeps every coordinate finite for huge offsets", () => {
    const path = textCurvePath(curve({ radius: 5000, angle: 200, startOffset: 900_000 }));

    expect(path.data).not.toContain("NaN");
    expect(path.data).not.toContain("Infinity");
    expect(path.width).toBeGreaterThan(0);
  });
});
