import { applyMatrix, type Matrix, pdfjsViewportTransform, type Quad } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  fallbackPageTransform,
  overlayMatrices,
} from "../../../apps/web/src/lib/pdf-editor/page-geometry.js";
import {
  type SelectionFragment,
  type SelectionPage,
  selectionQuads,
} from "../../../apps/web/src/lib/pdf-editor/text-selection.js";

const LETTER: [number, number, number, number] = [0, 0, 612, 792];

/** A page shown at `scale` and `rotation` with its top-left at client (left, top). */
function page(rotation: 0 | 90 | 180 | 270, scale = 1, left = 0, top = 0) {
  const m = overlayMatrices(
    fallbackPageTransform(LETTER),
    pdfjsViewportTransform(LETTER, scale, rotation),
  );
  const frame: SelectionPage = { left, top, viewportToU: m.viewportToU };
  return { frame, uToViewport: m.uToViewport };
}

/** The client rect a U-space box shows as on a page. */
function clientBox(
  uToViewport: Matrix,
  frame: SelectionPage,
  box: { x0: number; y0: number; x1: number; y1: number },
) {
  const a = applyMatrix(uToViewport, { x: box.x0, y: box.y0 });
  const b = applyMatrix(uToViewport, { x: box.x1, y: box.y1 });
  return {
    left: frame.left + Math.min(a.x, b.x),
    top: frame.top + Math.min(a.y, b.y),
    right: frame.left + Math.max(a.x, b.x),
    bottom: frame.top + Math.max(a.y, b.y),
  };
}

function expectQuad(actual: Quad, expected: [number, number][]) {
  actual.forEach((p, i) => {
    expect(p.x).toBeCloseTo(expected[i][0], 2);
    expect(p.y).toBeCloseTo(expected[i][1], 2);
  });
}

const pages = (entries: Record<string, SelectionPage>) => new Map(Object.entries(entries));

describe("selectionQuads", () => {
  it("maps one client rect to a U-space quad in UL, UR, LL, LR order", () => {
    const { frame } = page(0, 2, 100, 50);
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 200, top: 250, right: 400, bottom: 290 }, angle: 0 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expect(result.pageId).toBe("a");
    expect(result.quads).toHaveLength(1);
    expectQuad(result.quads[0], [
      [50, 100],
      [150, 100],
      [50, 120],
      [150, 120],
    ]);
  });

  it("merges rects on the same line into one quad", () => {
    const { frame } = page(0);
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 10, top: 100, right: 60, bottom: 112 }, angle: 0 },
      { pageId: "a", rect: { left: 62, top: 101, right: 120, bottom: 113 }, angle: 0 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expect(result.quads).toHaveLength(1);
    expectQuad(result.quads[0], [
      [10, 100],
      [120, 100],
      [10, 113],
      [120, 113],
    ]);
  });

  it("keeps separate lines and far-apart columns as separate quads, in reading order", () => {
    const { frame } = page(0);
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 10, top: 130, right: 80, bottom: 142 }, angle: 0 },
      { pageId: "a", rect: { left: 10, top: 100, right: 80, bottom: 112 }, angle: 0 },
      { pageId: "a", rect: { left: 300, top: 100, right: 380, bottom: 112 }, angle: 0 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expect(result.quads.map((q) => [q[0].x, q[0].y])).toEqual([
      [10, 100],
      [300, 100],
      [10, 130],
    ]);
  });

  it.each([10, 40])("keeps two columns %ipt apart as separate quads on each line", (gutter) => {
    const { frame } = page(0);
    const left = { from: 72, to: 297 };
    const right = { from: 297 + gutter, to: 297 + gutter + 225 };
    // Each column line is its own text run; a selection runs down both columns.
    const fragments: SelectionFragment[] = [0, 1].flatMap((line) => {
      const top = 100 + line * 14;
      return [
        {
          pageId: "a",
          rect: { left: left.from, top, right: left.to, bottom: top + 12 },
          angle: 0,
          run: `l${line}`,
        },
        {
          pageId: "a",
          rect: { left: right.from, top, right: right.to, bottom: top + 12 },
          angle: 0,
          run: `r${line}`,
        },
      ];
    });
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expect(result.quads).toHaveLength(4);
    for (const q of result.quads) expect(q[1].x - q[0].x).toBeCloseTo(225, 1);
  });

  it("joins word runs a space apart, and pieces of one run across a wider gap", () => {
    const { frame } = page(0);
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 10, top: 100, right: 60, bottom: 112 }, angle: 0, run: 1 },
      { pageId: "a", rect: { left: 63, top: 100, right: 120, bottom: 112 }, angle: 0, run: 2 },
      { pageId: "a", rect: { left: 128, top: 100, right: 160, bottom: 112 }, angle: 0, run: 2 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expect(result.quads).toHaveLength(1);
    expect(result.quads[0][1].x).toBeCloseTo(160);
  });

  it("drops zero-area rects", () => {
    const { frame } = page(0);
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 10, top: 100, right: 10, bottom: 112 }, angle: 0 },
      { pageId: "a", rect: { left: 20, top: 100, right: 40, bottom: 100 }, angle: 0 },
    ];
    expect(selectionQuads(fragments, pages({ a: frame }))).toEqual([]);
  });

  it("splits a selection across pages, one entry per page in selection order", () => {
    const first = page(0, 1, 0, 0).frame;
    const second = page(0, 1, 0, 820).frame;
    const fragments: SelectionFragment[] = [
      { pageId: "p1", rect: { left: 10, top: 700, right: 50, bottom: 712 }, angle: 0 },
      { pageId: "p2", rect: { left: 10, top: 840, right: 50, bottom: 852 }, angle: 0 },
      { pageId: "missing", rect: { left: 10, top: 10, right: 50, bottom: 22 }, angle: 0 },
    ];
    const result = selectionQuads(fragments, pages({ p1: first, p2: second }));
    expect(result.map((r) => r.pageId)).toEqual(["p1", "p2"]);
    expectQuad(result[1].quads[0], [
      [10, 20],
      [50, 20],
      [10, 32],
      [50, 32],
    ]);
  });

  it("follows the text on a page shown turned a quarter: the quad stays upright in U-space", () => {
    const { frame, uToViewport } = page(90, 1.5, 30, 40);
    const word = { x0: 50, y0: 100, x1: 150, y1: 120 };
    const fragments: SelectionFragment[] = [
      // Horizontal text on the page reads downward on screen.
      { pageId: "a", rect: clientBox(uToViewport, frame, word), angle: 90 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expectQuad(result.quads[0], [
      [50, 100],
      [150, 100],
      [50, 120],
      [150, 120],
    ]);
  });

  it("gives text drawn sideways on an upright page a turned quad", () => {
    const { frame } = page(0);
    // A line running up the page (rotated 270 degrees), 60 long and 12 thick.
    const fragments: SelectionFragment[] = [
      { pageId: "a", rect: { left: 100, top: 200, right: 112, bottom: 260 }, angle: 270 },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    // Starts at the bottom, its top edge facing left.
    expectQuad(result.quads[0], [
      [100, 260],
      [100, 200],
      [112, 260],
      [112, 200],
    ]);
  });

  it("recovers the turned box of text at an oblique angle from its bounding rect", () => {
    const { frame } = page(0);
    const length = 100;
    const thick = 10;
    const angle = 30;
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // The line's corners on screen, starting at (200, 300) along +30 degrees.
    const ul = { x: 200, y: 300 };
    const ur = { x: ul.x + length * cos, y: ul.y + length * sin };
    const ll = { x: ul.x - thick * sin, y: ul.y + thick * cos };
    const lr = { x: ur.x - thick * sin, y: ur.y + thick * cos };
    const xs = [ul.x, ur.x, ll.x, lr.x];
    const ys = [ul.y, ur.y, ll.y, lr.y];
    const fragments: SelectionFragment[] = [
      {
        pageId: "a",
        rect: {
          left: Math.min(...xs),
          top: Math.min(...ys),
          right: Math.max(...xs),
          bottom: Math.max(...ys),
        },
        angle,
        thickness: thick,
      },
    ];
    const [result] = selectionQuads(fragments, pages({ a: frame }));
    expectQuad(result.quads[0], [
      [ul.x, ul.y],
      [ur.x, ur.y],
      [ll.x, ll.y],
      [lr.x, lr.y],
    ]);
  });
});
