import { applyMatrix, type EditObject, pdfjsViewportTransform, type Rect } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  hitObject,
  marqueeSelect,
  NOTE_ICON_SIZE,
  objectBounds,
  objectShape,
  tolerance,
  topmostHit,
} from "../../../apps/web/src/lib/pdf-editor/hit-test.js";
import {
  fallbackPageTransform,
  overlayMatrices,
} from "../../../apps/web/src/lib/pdf-editor/page-geometry.js";

const P = "p1";
const font = { family: "noto-sans", bold: false, italic: false };

const textBox = (id: string, rect: Rect, rotation = 0) =>
  ({
    id,
    pageId: P,
    type: "textBox",
    rect,
    rotation,
    text: "Hi",
    font,
    underline: false,
    size: 12,
    color: "#000000",
    align: "left",
    lineHeight: 1.2,
    background: null,
    border: null,
    opacity: 1,
    mode: "content",
  }) as EditObject;

const whiteout = (id: string, rect: Rect) =>
  ({ id, pageId: P, type: "whiteout", rect, color: "#ffffff" }) as EditObject;

const ink = (id: string, strokes: { x: number; y: number }[][], width = 2) =>
  ({
    id,
    pageId: P,
    type: "ink",
    strokes,
    color: "#000000",
    width,
    opacity: 1,
  }) as EditObject;

const note = (id: string, x: number, y: number) =>
  ({
    id,
    pageId: P,
    type: "note",
    point: { x, y },
    color: "#ffd400",
    icon: "Comment",
  }) as EditObject;

const markup = (id: string) =>
  ({
    id,
    pageId: P,
    type: "markup",
    subtype: "highlight",
    color: "#ffff00",
    opacity: 1,
    quads: [
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 100, y: 112 },
        { x: 200, y: 112 },
      ],
    ],
  }) as EditObject;

const polyline = (id: string, closed: boolean) =>
  ({
    id,
    pageId: P,
    type: "shape",
    shape: closed ? "polygon" : "polyline",
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
    color: "#000000",
    fill: null,
    width: 2,
    dash: null,
    opacity: 1,
  }) as EditObject;

const redaction = (id: string) =>
  ({
    id,
    pageId: P,
    type: "redaction",
    rects: [
      { x0: 0, y0: 0, x1: 10, y1: 10 },
      { x0: 50, y0: 50, x1: 60, y1: 60 },
    ],
    fill: "#000000",
    overlayText: "",
  }) as EditObject;

describe("objectBounds", () => {
  it("bounds an unrotated box by its rect", () => {
    expect(objectBounds(whiteout("w", { x0: 10, y0: 20, x1: 110, y1: 70 }))).toEqual({
      x0: 10,
      y0: 20,
      x1: 110,
      y1: 70,
    });
  });

  it("bounds a quarter-turned box by its turned corners", () => {
    const b = objectBounds(textBox("t", { x0: 0, y0: 0, x1: 100, y1: 20 }, 90));
    expect(b?.x0).toBeCloseTo(40);
    expect(b?.x1).toBeCloseTo(60);
    expect(b?.y0).toBeCloseTo(-40);
    expect(b?.y1).toBeCloseTo(60);
  });

  it("pads strokes and paths by half their width", () => {
    expect(
      objectBounds(
        ink(
          "i",
          [
            [
              { x: 10, y: 10 },
              { x: 20, y: 30 },
            ],
          ],
          4,
        ),
      ),
    ).toEqual({
      x0: 8,
      y0: 8,
      x1: 22,
      y1: 32,
    });
  });

  it("bounds a note by its icon and markup by its quads", () => {
    expect(objectBounds(note("n", 50, 60))).toEqual({
      x0: 50,
      y0: 60,
      x1: 50 + NOTE_ICON_SIZE,
      y1: 60 + NOTE_ICON_SIZE,
    });
    expect(objectBounds(markup("m"))).toEqual({ x0: 100, y0: 100, x1: 200, y1: 112 });
    expect(objectBounds(redaction("r"))).toEqual({ x0: 0, y0: 0, x1: 60, y1: 60 });
  });

  it("has no shape for edits of existing annotations", () => {
    expect(
      objectShape({ id: "d", pageId: P, type: "annotDelete", xref: 12 } as EditObject),
    ).toBeNull();
  });
});

describe("hitObject", () => {
  it("hits a turned box inside its turned outline only", () => {
    const box = textBox("t", { x0: 0, y0: 0, x1: 100, y1: 20 }, 90);
    // Turned a quarter about (50, 10), the box spans x 40..60, y -40..60.
    expect(hitObject(box, { x: 50, y: -30 }, 0)).toBe(true);
    expect(hitObject(box, { x: 5, y: 10 }, 0)).toBe(false);
  });

  it("hits strokes within the tolerance plus half the width", () => {
    const stroke = ink("i", [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    ]);
    expect(hitObject(stroke, { x: 50, y: 3.5 }, 2.5)).toBe(true);
    expect(hitObject(stroke, { x: 50, y: 4 }, 2.5)).toBe(false);
    expect(hitObject(stroke, { x: 50, y: 4 }, 3)).toBe(true);
  });

  it("hits a single-point stroke as a dot", () => {
    expect(hitObject(ink("i", [[{ x: 10, y: 10 }]], 2), { x: 11, y: 11 }, 1)).toBe(true);
  });

  it("fills closed paths but only strokes open ones", () => {
    expect(hitObject(polyline("o", false), { x: 80, y: 20 }, 1)).toBe(false);
    expect(hitObject(polyline("c", true), { x: 80, y: 20 }, 1)).toBe(true);
    expect(hitObject(polyline("o", false), { x: 100, y: 50 }, 1)).toBe(true);
  });

  it("hits markup quads, notes and each redaction rect", () => {
    expect(hitObject(markup("m"), { x: 150, y: 106 }, 0)).toBe(true);
    expect(hitObject(markup("m"), { x: 150, y: 120 }, 0)).toBe(false);
    expect(hitObject(note("n", 50, 60), { x: 60, y: 70 }, 0)).toBe(true);
    expect(hitObject(redaction("r"), { x: 55, y: 55 }, 0)).toBe(true);
    expect(hitObject(redaction("r"), { x: 30, y: 30 }, 0)).toBe(false);
  });
});

describe("topmostHit", () => {
  it("returns the last object in array order under the point", () => {
    const below = whiteout("below", { x0: 0, y0: 0, x1: 100, y1: 100 });
    const above = whiteout("above", { x0: 50, y0: 50, x1: 150, y1: 150 });
    expect(topmostHit([below, above], { x: 75, y: 75 }, 0)?.id).toBe("above");
    expect(topmostHit([below, above], { x: 25, y: 25 }, 0)?.id).toBe("below");
    expect(topmostHit([below, above], { x: 300, y: 300 }, 0)).toBeNull();
    expect(topmostHit([below, above], { x: 75, y: 75 }, 0, (o) => o.id !== "above")?.id).toBe(
      "below",
    );
  });

  it("finds the same object from a click on a rotated page", () => {
    // A Letter page shown at 1.5 px/pt and turned 90 degrees.
    const view: [number, number, number, number] = [0, 0, 612, 792];
    const scale = 1.5;
    for (const rotation of [0, 90, 180, 270] as const) {
      const { uToViewport, viewportToU } = overlayMatrices(
        fallbackPageTransform(view),
        pdfjsViewportTransform(view, scale, rotation),
      );
      const stroke = ink("i", [
        [
          { x: 100, y: 500 },
          { x: 300, y: 500 },
        ],
      ]);
      // 3 screen px off the stroke, measured on screen.
      const onScreen = applyMatrix(uToViewport, { x: 200, y: 500 });
      const offset = rotation % 180 === 0 ? { x: 0, y: 3 } : { x: 3, y: 0 };
      const click = applyMatrix(viewportToU, {
        x: onScreen.x + offset.x,
        y: onScreen.y + offset.y,
      });
      const tol = tolerance(4, scale) - 1;
      // 3 px is 2 pt at this scale; the 2 pt wide stroke adds 1 pt of reach.
      expect(topmostHit([stroke], click, tol)?.id).toBe("i");
      expect(topmostHit([stroke], click, 0.5)).toBeNull();
    }
  });
});

describe("marqueeSelect", () => {
  const objects = [
    whiteout("a", { x0: 0, y0: 0, x1: 50, y1: 50 }),
    whiteout("b", { x0: 100, y0: 100, x1: 150, y1: 150 }),
    ink("c", [
      [
        { x: 40, y: 200 },
        { x: 60, y: 220 },
      ],
    ]),
  ];

  it("picks what the marquee touches in intersect mode, in z-order", () => {
    expect(marqueeSelect(objects, { x0: 45, y0: 45, x1: 120, y1: 120 }).map((o) => o.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("picks only what lies wholly inside in contain mode", () => {
    expect(
      marqueeSelect(objects, { x0: -5, y0: -5, x1: 120, y1: 120 }, "contain").map((o) => o.id),
    ).toEqual(["a"]);
  });

  it("skips objects the filter rejects", () => {
    expect(
      marqueeSelect(
        objects,
        { x0: 0, y0: 0, x1: 500, y1: 500 },
        "intersect",
        (o) => o.id !== "b",
      ).map((o) => o.id),
    ).toEqual(["a", "c"]);
  });
});
