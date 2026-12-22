import { describe, expect, it } from "vitest";
import {
  catmullRomPath,
  cloudArcs,
  cloudPath,
  constrainAngle,
  constrainSquare,
  dashName,
  eraseStrokes,
  INK_PRESET_DEFAULTS,
  inkStyle,
  inkStylePatch,
  segmentDistance,
  shapeKind,
  shapeStyle,
  signedArea,
  simplifyRdp,
  strokeTouched,
} from "@/lib/pdf-editor/draw";

const pt = (x: number, y: number) => ({ x, y });

describe("simplifyRdp", () => {
  it("keeps the ends and drops points within the tolerance of the line", () => {
    const line = Array.from({ length: 50 }, (_, i) => pt(i, i % 2 === 0 ? 0 : 0.2));
    const out = simplifyRdp(line, 0.5);
    expect(out).toEqual([line[0], line[49]]);
  });

  it("keeps a corner that sticks out further than the tolerance", () => {
    const out = simplifyRdp([pt(0, 0), pt(5, 0.1), pt(10, 0), pt(10.1, 5), pt(10, 10)], 0.5);
    expect(out).toEqual([pt(0, 0), pt(10, 0), pt(10, 10)]);
  });

  it("leaves one or two points alone", () => {
    expect(simplifyRdp([pt(1, 1)], 0.5)).toEqual([pt(1, 1)]);
    expect(simplifyRdp([pt(1, 1), pt(2, 2)], 0.5)).toEqual([pt(1, 1), pt(2, 2)]);
  });

  it("copes with a very long stroke without overflowing the stack", () => {
    const stroke = Array.from({ length: 200_000 }, (_, i) => pt(i, Math.sin(i / 50) * 20));
    expect(simplifyRdp(stroke, 0.5).length).toBeLessThan(stroke.length);
  });

  it("keeps every simplified point within the tolerance of the original path", () => {
    const stroke = Array.from({ length: 400 }, (_, i) => pt(i / 2, Math.sin(i / 20) * 30));
    const out = simplifyRdp(stroke, 0.5);
    const dropped = stroke.filter((p) => !out.includes(p));
    for (const p of dropped) {
      let best = Number.POSITIVE_INFINITY;
      for (let i = 1; i < out.length; i++) {
        best = Math.min(best, segmentDistance(p, p, out[i - 1], out[i]));
      }
      expect(best).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });
});

describe("catmullRomPath", () => {
  it("is empty without points and a dot for one point", () => {
    expect(catmullRomPath([])).toBe("");
    expect(catmullRomPath([pt(3, 4)])).toBe("M3 4l0 0");
  });

  it("draws two points as a straight line", () => {
    expect(catmullRomPath([pt(0, 0), pt(10, 5)])).toBe("M0 0L10 5");
  });

  it("passes through every point with one cubic per segment", () => {
    const d = catmullRomPath([pt(0, 0), pt(10, 10), pt(20, 0), pt(30, 10)]);
    expect(d.match(/C/g)).toHaveLength(3);
    for (const end of ["10 10", "20 0", "30 10"]) expect(d).toContain(` ${end}`);
  });

  it("makes the first control point follow the neighbouring points", () => {
    // Segment (10,10)->(20,0), neighbours (0,0) and (30,10): c1 = p1 + (p2 - p0)/6.
    const d = catmullRomPath([pt(0, 0), pt(10, 10), pt(20, 0), pt(30, 10)]);
    expect(d).toContain("C13.333 10 ");
  });
});

describe("eraser hit test", () => {
  const stroke = [pt(0, 0), pt(100, 0)];

  it("touches a stroke the pointer passes over", () => {
    expect(strokeTouched(stroke, pt(50, -5), pt(50, 5), 1, 2)).toBe(true);
  });

  it("allows the reach and half the stroke width", () => {
    expect(strokeTouched(stroke, pt(50, 8), pt(60, 8), 5, 6)).toBe(true);
    expect(strokeTouched(stroke, pt(50, 8.5), pt(60, 8.5), 5, 6)).toBe(false);
  });

  it("catches a fast move that jumps across a stroke between events", () => {
    expect(strokeTouched(stroke, pt(50, -40), pt(50, 40), 1, 1)).toBe(true);
  });

  it("treats a single point stroke as a dot", () => {
    expect(strokeTouched([pt(10, 10)], pt(12, 10), pt(14, 10), 3, 1)).toBe(true);
    expect(strokeTouched([pt(10, 10)], pt(30, 10), pt(34, 10), 3, 1)).toBe(false);
  });

  it("removes whole strokes only and keeps the others in order", () => {
    const keep = [pt(0, 50), pt(100, 50)];
    const other = [pt(0, 90), pt(100, 90)];
    const left = eraseStrokes([stroke, keep, other], pt(50, -3), pt(50, 3), 2, 1);
    expect(left).toEqual([keep, other]);
  });

  it("leaves nothing when every stroke is touched", () => {
    expect(eraseStrokes([stroke], pt(0, -5), pt(0, 5), 1, 1)).toEqual([]);
  });
});

describe("segmentDistance", () => {
  it("is zero for crossing segments and the gap for parallel ones", () => {
    expect(segmentDistance(pt(0, 0), pt(10, 10), pt(0, 10), pt(10, 0))).toBe(0);
    expect(segmentDistance(pt(0, 0), pt(10, 0), pt(0, 4), pt(10, 4))).toBe(4);
  });
});

describe("constraints", () => {
  it("makes a square on the longer side in the drag direction", () => {
    expect(constrainSquare(pt(10, 10), pt(50, 30))).toEqual(pt(50, 50));
    expect(constrainSquare(pt(10, 10), pt(-10, 15))).toEqual(pt(-10, 30));
  });

  it("snaps a line to the nearest 45 degrees and keeps its length", () => {
    const flat = constrainAngle(pt(0, 0), pt(100, 10));
    expect(flat.x).toBeCloseTo(Math.hypot(100, 10), 6);
    expect(flat.y).toBeCloseTo(0, 6);
    const diagonal = constrainAngle(pt(0, 0), pt(40, 50));
    expect(diagonal.x).toBeCloseTo(diagonal.y, 6);
    const up = constrainAngle(pt(10, 10), pt(12, -60));
    expect(up.x).toBeCloseTo(10, 6);
    expect(up.y).toBeLessThan(10);
  });
});

describe("cloud", () => {
  const clockwise = [pt(0, 0), pt(60, 0), pt(60, 60), pt(0, 60)];
  const counter = [...clockwise].reverse();

  it("cuts each edge into arcs of about the arc length and closes the path", () => {
    expect(cloudArcs(clockwise, 12)).toHaveLength(20);
    const d = cloudPath(clockwise, 12);
    expect(d.startsWith("M0 0A")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
    expect(d.match(/A/g)).toHaveLength(20);
  });

  it("ends every edge on its corner", () => {
    const ends = cloudArcs(clockwise, 12).map((a) => a.to);
    for (const corner of [pt(60, 0), pt(60, 60), pt(0, 60), pt(0, 0)]) {
      expect(
        ends.some((p) => Math.abs(p.x - corner.x) < 1e-9 && Math.abs(p.y - corner.y) < 1e-9),
      ).toBe(true);
    }
  });

  it("bulges outward whichever way the polygon winds", () => {
    expect(signedArea(clockwise)).toBeGreaterThan(0);
    expect(signedArea(counter)).toBeLessThan(0);
    const cw = new Set(cloudArcs(clockwise).map((a) => a.sweep));
    const ccw = new Set(cloudArcs(counter).map((a) => a.sweep));
    expect([...cw]).toEqual([0]);
    expect([...ccw]).toEqual([1]);
  });

  it("is empty below three points", () => {
    expect(cloudPath([pt(0, 0), pt(1, 1)])).toBe("");
  });
});

describe("tool styles", () => {
  it("starts with the pen and remembers a change per preset", () => {
    expect(inkStyle({})).toEqual({ preset: "pen", ...INK_PRESET_DEFAULTS.pen });
    const options = { ...inkStylePatch({}, { width: 5 }) };
    expect(inkStyle(options).width).toBe(5);
    const highlighter = { ...options, inkPreset: "highlighter" };
    expect(inkStyle(highlighter)).toEqual({
      preset: "highlighter",
      ...INK_PRESET_DEFAULTS.highlighter,
    });
    expect(inkStyle(highlighter).opacity).toBe(0.4);
  });

  it("reads the shape kind and style with defaults", () => {
    expect(shapeKind({})).toBe("rect");
    expect(shapeKind({ shapeKind: "cloud" })).toBe("cloud");
    expect(shapeKind({ shapeKind: "bogus" })).toBe("rect");
    expect(shapeStyle({ shapeStyle: { width: 6 } }).width).toBe(6);
    expect(shapeStyle({}).fill).toBeNull();
  });

  it("names a dash array", () => {
    expect(dashName(null)).toBe("solid");
    expect(dashName([6, 4])).toBe("dashed");
    expect(dashName([1, 3])).toBe("dotted");
    expect(dashName([9, 9])).toBe("solid");
  });
});
