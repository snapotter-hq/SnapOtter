import type { Quad } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  markupLinePath,
  markupObjects,
  markupStyle,
  markupStyleKey,
  noteStyle,
} from "../../../apps/web/src/lib/pdf-editor/markup.js";

const quad: Quad = [
  { x: 10, y: 100 },
  { x: 110, y: 100 },
  { x: 10, y: 114 },
  { x: 110, y: 114 },
];

function points(d: string): number[][] {
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

describe("markupStyle", () => {
  it("defaults per subtype and remembers the last style", () => {
    expect(markupStyle({}, "highlight")).toEqual({ color: "#ffd400", opacity: 1 });
    expect(markupStyle({}, "strikeout").color).toBe("#ef4444");
    const options = { [markupStyleKey("underline")]: { color: "#4ade80", opacity: 0.5 } };
    expect(markupStyle(options, "underline")).toEqual({ color: "#4ade80", opacity: 0.5 });
    expect(markupStyle(options, "highlight").color).toBe("#ffd400");
  });

  it("defaults the note style", () => {
    expect(noteStyle({})).toEqual({ color: "#ffd400", icon: "Comment" });
    expect(noteStyle({ noteStyle: { icon: "Key" } }).icon).toBe("Key");
  });
});

describe("markupObjects", () => {
  it("makes one object per page with the style and meta", () => {
    let n = 0;
    const objects = markupObjects(
      [
        { pageId: "a", quads: [quad] },
        { pageId: "b", quads: [quad, quad] },
      ],
      "squiggly",
      { color: "#3b82f6", opacity: 0.8 },
      () => `m${++n}`,
      { contents: "", replies: [], status: "none" },
    );
    expect(objects.map((o) => [o.id, o.pageId, o.quads.length])).toEqual([
      ["m1", "a", 1],
      ["m2", "b", 2],
    ]);
    expect(objects[0]).toMatchObject({
      type: "markup",
      subtype: "squiggly",
      color: "#3b82f6",
      opacity: 0.8,
      meta: { contents: "" },
    });
  });
});

describe("markupLinePath", () => {
  it("draws nothing for a highlight", () => {
    expect(markupLinePath(quad, "highlight")).toBe("");
  });

  it("underlines along the bottom edge and strikes through the middle", () => {
    const under = points(markupLinePath(quad, "underline"));
    expect(under[0][0]).toBeCloseTo(10);
    expect(under[1][0]).toBeCloseTo(110);
    expect(under[0][1]).toBeGreaterThan(112);
    expect(under[0][1]).toBeLessThan(114);
    const strike = points(markupLinePath(quad, "strikeout"));
    expect(strike[0][1]).toBeCloseTo(107.7, 1);
  });

  it("waves the squiggle near the bottom edge along the whole quad", () => {
    const wave = points(markupLinePath(quad, "squiggly"));
    expect(wave.length).toBeGreaterThan(4);
    expect(wave[0][0]).toBeCloseTo(10);
    expect(wave[wave.length - 1][0]).toBeCloseTo(110);
    for (const [, y] of wave) {
      expect(y).toBeGreaterThan(110);
      expect(y).toBeLessThan(114);
    }
  });

  it("follows a turned quad: an underline on text running down sits on its left side", () => {
    const down: Quad = [
      { x: 200, y: 10 },
      { x: 200, y: 110 },
      { x: 186, y: 10 },
      { x: 186, y: 110 },
    ];
    const [a, b] = points(markupLinePath(down, "underline"));
    expect(a[0]).toBeLessThan(188);
    expect(a[1]).toBeCloseTo(10);
    expect(b[1]).toBeCloseTo(110);
  });
});
