import { applyMatrix, type EditObject, pdfjsViewportTransform, type Rect } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { alignOffsets, distributeOffsets } from "../../../apps/web/src/lib/pdf-editor/align.js";
import { objectBounds, rotatedCorners } from "../../../apps/web/src/lib/pdf-editor/hit-test.js";
import {
  displayDeltaToU,
  objectCaps,
  resizeRect,
  rotationFromDrag,
  scaleObject,
  translateObject,
  uToDisplay,
} from "../../../apps/web/src/lib/pdf-editor/object-transform.js";
import {
  fallbackPageTransform,
  overlayMatrices,
} from "../../../apps/web/src/lib/pdf-editor/page-geometry.js";
import {
  clampDelta,
  snapMove,
  snapTargets,
  snapValue,
} from "../../../apps/web/src/lib/pdf-editor/snapping.js";

const P = "p1";
const whiteout = (id: string, rect: Rect) =>
  ({ id, pageId: P, type: "whiteout", rect, color: "#ffffff" }) as EditObject;
const image = (id: string, rect: Rect, rotation: number) =>
  ({
    id,
    pageId: P,
    type: "image",
    rect,
    rotation,
    assetId: "a1",
    opacity: 1,
    crop: null,
    role: "image",
  }) as EditObject;

function close(r: Rect | null, expected: Rect) {
  expect(r).not.toBeNull();
  for (const key of ["x0", "y0", "x1", "y1"] as const) {
    expect(r?.[key]).toBeCloseTo(expected[key], 6);
  }
}

describe("objectCaps", () => {
  it("lets boxes rotate freely, stamps by quarter turns, and pins span edits", () => {
    expect(objectCaps(image("i", { x0: 0, y0: 0, x1: 1, y1: 1 }, 0)).rotate).toBe("free");
    expect(
      objectCaps({
        id: "s",
        pageId: P,
        type: "stamp",
        rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
        rotation: 0,
        stamp: { kind: "preset", name: "Draft" },
      } as EditObject).rotate,
    ).toBe("quarter");
    expect(objectCaps({ type: "textEdit" } as EditObject).movable).toBe(false);
    expect(objectCaps({ type: "note" } as EditObject).resizable).toBe(false);
    expect(objectCaps({ type: "annotDelete" } as EditObject).selectable).toBe(false);
  });
});

describe("translateObject and scaleObject", () => {
  it("moves every kind of geometry", () => {
    const moved = translateObject(
      {
        id: "i",
        pageId: P,
        type: "ink",
        strokes: [[{ x: 1, y: 2 }]],
        color: "#000000",
        width: 1,
        opacity: 1,
      } as EditObject,
      10,
      20,
    );
    expect(moved.type === "ink" && moved.strokes[0][0]).toEqual({ x: 11, y: 22 });
    const box = translateObject(whiteout("w", { x0: 0, y0: 0, x1: 5, y1: 5 }), 1, 2);
    expect(box.type === "whiteout" && box.rect).toEqual({ x0: 1, y0: 2, x1: 6, y1: 7 });
  });

  it("scales a turned box about an anchor, keeping its angle", () => {
    const turned = image("i", { x0: 0, y0: 0, x1: 100, y1: 20 }, 90);
    const scaled = scaleObject(turned, { x: 0, y: 0 }, 2, 1);
    // Centre (50, 10) -> (100, 10). Turned a quarter, the box's height lies
    // along x, so x's factor doubles the height: 100 x 40 about (100, 10).
    expect(scaled.type === "image" && scaled.rect).toEqual({ x0: 50, y0: -10, x1: 150, y1: 30 });
    expect(scaled.type === "image" && scaled.rotation).toBe(90);
  });
});

describe("resizeRect", () => {
  const r = { x0: 100, y0: 100, x1: 200, y1: 150 };

  it("drags a corner with the opposite corner fixed", () => {
    close(resizeRect(r, 0, "se", { x: 260, y: 170 }), { x0: 100, y0: 100, x1: 260, y1: 170 });
    close(resizeRect(r, 0, "nw", { x: 90, y: 80 }), { x0: 90, y0: 80, x1: 200, y1: 150 });
  });

  it("moves only one side from an edge handle", () => {
    close(resizeRect(r, 0, "e", { x: 300, y: 999 }), { x0: 100, y0: 100, x1: 300, y1: 150 });
  });

  it("stops at the minimum size instead of flipping", () => {
    close(resizeRect(r, 0, "e", { x: 0, y: 125 }, { minSize: 4 }), {
      x0: 100,
      y0: 100,
      x1: 104,
      y1: 150,
    });
  });

  it("keeps the aspect ratio with Shift", () => {
    close(resizeRect(r, 0, "se", { x: 300, y: 160 }, { keepAspect: true }), {
      x0: 100,
      y0: 100,
      x1: 300,
      y1: 200,
    });
  });

  it("keeps the fixed corner of a turned box in place", () => {
    const rotation = 30;
    const before = rotatedCorners(r, rotation);
    // The se handle sits at corner index 2; drag it outward along the box's own diagonal.
    const p = { x: before[2].x + 20, y: before[2].y + 20 };
    const next = resizeRect(r, rotation, "se", p);
    const after = rotatedCorners(next, rotation);
    expect(after[0].x).toBeCloseTo(before[0].x, 6);
    expect(after[0].y).toBeCloseTo(before[0].y, 6);
  });
});

describe("rotationFromDrag", () => {
  const c = { x: 0, y: 0 };
  it("adds the angle swept around the centre, clockwise positive", () => {
    expect(rotationFromDrag(c, { x: 0, y: -10 }, { x: 10, y: 0 }, 0, null)).toBeCloseTo(90);
    expect(rotationFromDrag(c, { x: 0, y: -10 }, { x: -10, y: -10 }, 0, null)).toBeCloseTo(315);
  });

  it("rounds to the step, and clicks onto quarter turns when free", () => {
    expect(rotationFromDrag(c, { x: 10, y: 0 }, { x: 10, y: 3 }, 0, 15)).toBe(15);
    expect(rotationFromDrag(c, { x: 10, y: 0 }, { x: 0.5, y: 10 }, 0, null)).toBe(90);
    expect(rotationFromDrag(c, { x: 10, y: 0 }, { x: 10, y: 6 }, 0, 90)).toBe(0);
  });
});

describe("displayed directions", () => {
  const view: [number, number, number, number] = [0, 0, 612, 792];
  it("match the pdf.js viewport for every page rotation", () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const { uToViewport } = overlayMatrices(
        fallbackPageTransform(view),
        pdfjsViewportTransform(view, 1, rotation),
      );
      const origin = applyMatrix(uToViewport, { x: 0, y: 0 });
      const step = applyMatrix(uToViewport, { x: 5, y: 7 });
      const shown = uToDisplay({ x: 5, y: 7 }, rotation);
      expect(step.x - origin.x).toBeCloseTo(shown.x);
      expect(step.y - origin.y).toBeCloseTo(shown.y);
      // An arrow key to the right moves the object right on screen.
      const nudge = displayDeltaToU(1, 0, rotation);
      const moved = applyMatrix(uToViewport, nudge);
      expect(moved.x - origin.x).toBeCloseTo(1);
      expect(moved.y - origin.y).toBeCloseTo(0);
    }
  });
});

describe("snapping", () => {
  const page = { x0: 0, y0: 0, x1: 600, y1: 800 };

  it("snaps the nearest edge or centre on each axis", () => {
    const targets = snapTargets(page, [{ x0: 400, y0: 400, x1: 500, y1: 450 }]);
    const snap = snapMove({ x0: 197, y0: 402, x1: 297, y1: 452 }, targets, 4);
    // Centre x 247 is not near anything; left 197 is not either; right 297 is 3 off 300.
    expect(snap.dx).toBe(3);
    expect(snap.guides.x).toBe(300);
    expect(snap.dy).toBe(-2);
    expect(snap.guides.y).toBe(400);
  });

  it("leaves an axis alone when nothing is in reach", () => {
    const snap = snapMove({ x0: 50, y0: 50, x1: 60, y1: 60 }, snapTargets(page, []), 4);
    expect(snap).toEqual({ dx: 0, dy: 0, guides: { x: null, y: null } });
  });

  it("snaps one dragged edge", () => {
    expect(snapValue(598, [0, 300, 600], 4)).toEqual({ value: 600, guide: 600 });
    expect(snapValue(590, [0, 300, 600], 4)).toEqual({ value: 590, guide: null });
  });

  it("keeps a moved box on the page", () => {
    expect(clampDelta({ x0: 10, y0: 10, x1: 60, y1: 60 }, -50, 900, page)).toEqual({
      dx: -10,
      dy: 740,
    });
  });
});

describe("align and distribute", () => {
  const a = whiteout("a", { x0: 0, y0: 0, x1: 10, y1: 10 });
  const b = whiteout("b", { x0: 50, y0: 20, x1: 70, y1: 40 });
  const c = whiteout("c", { x0: 200, y0: 5, x1: 210, y1: 15 });

  it("aligns left edges and leaves objects already in place out", () => {
    const offsets = alignOffsets([a, b, c], "left", 0);
    expect(offsets.has("a")).toBe(false);
    expect(offsets.get("b")).toEqual({ x: -50, y: 0 });
    expect(offsets.get("c")).toEqual({ x: -200, y: 0 });
  });

  it("aligns to the displayed left on a page turned 90 degrees", () => {
    // Shown turned clockwise, U-space +y points left, so the displayed left is the largest y.
    const offsets = alignOffsets([a, b], "left", 90);
    const moved = translateObject(a, offsets.get("a")?.x ?? 0, offsets.get("a")?.y ?? 0);
    expect(objectBounds(moved)?.y1).toBeCloseTo(40);
    expect(offsets.has("b")).toBe(false);
  });

  it("distributes with even gaps, ends fixed", () => {
    const offsets = distributeOffsets([a, b, c], "horizontal", 0);
    // Span 0..210, sizes 10 + 20 + 10, two gaps of 85: b starts at 95.
    expect(offsets.get("b")).toEqual({ x: 45, y: 0 });
    expect(offsets.has("a")).toBe(false);
    expect(offsets.has("c")).toBe(false);
    expect(distributeOffsets([a, b], "horizontal", 0).size).toBe(0);
  });
});
