import type { Rect } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { rotatedCorners } from "../../../apps/web/src/lib/pdf-editor/hit-test.js";
import { uToDisplay } from "../../../apps/web/src/lib/pdf-editor/object-transform.js";
import {
  cropImageEdge,
  fitWithin,
  isFullCrop,
  isSizingDrag,
  keepOnPage,
  placePicture,
  turnedBounds,
  uncropImage,
  uprightBoxAt,
  uprightBoxFromDrag,
} from "../../../apps/web/src/lib/pdf-editor/placement.js";

const LETTER: Rect = { x0: 0, y0: 0, x1: 612, y1: 792 };
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

function expectRect(actual: Rect, expected: Rect) {
  close(actual.x0, expected.x0);
  close(actual.y0, expected.y0);
  close(actual.x1, expected.x1);
  close(actual.y1, expected.y1);
}

describe("uprightBoxAt", () => {
  it("puts the top-left corner at the anchor on an unrotated page", () => {
    const box = uprightBoxAt({ x: 100, y: 100 }, { width: 200, height: 40 }, 0, LETTER);
    expect(box.rotation).toBe(0);
    expectRect(box.rect, { x0: 100, y0: 100, x1: 300, y1: 140 });
  });

  it("turns the box upright on a page rotated 90 degrees, top-left still at the anchor", () => {
    const box = uprightBoxAt({ x: 300, y: 300 }, { width: 200, height: 40 }, 90, LETTER);
    expect(box.rotation).toBe(270);
    // The box's own top-left corner, turned, lands on the anchor...
    const [tl, tr] = rotatedCorners(box.rect, box.rotation);
    close(tl.x, 300);
    close(tl.y, 300);
    // ...and its top edge runs left to right on the displayed page.
    const edge = uToDisplay({ x: tr.x - tl.x, y: tr.y - tl.y }, 90);
    close(edge.x, 200);
    close(edge.y, 0);
  });

  it("keeps the box on the page near an edge", () => {
    const box = uprightBoxAt({ x: 550, y: 780 }, { width: 200, height: 40 }, 0, LETTER);
    expectRect(box.rect, { x0: 412, y0: 752, x1: 612, y1: 792 });
  });
});

describe("uprightBoxFromDrag", () => {
  it("takes the dragged box on an unrotated page", () => {
    const box = uprightBoxFromDrag({ x: 300, y: 200 }, { x: 100, y: 100 }, 0);
    expectRect(box.rect, { x0: 100, y0: 100, x1: 300, y1: 200 });
    expect(box.rotation).toBe(0);
  });

  it("swaps the sides of a quarter-turned box so it covers the drag", () => {
    const box = uprightBoxFromDrag({ x: 100, y: 100 }, { x: 200, y: 400 }, 90);
    expect(box.rotation).toBe(270);
    expectRect(turnedBounds(box.rect, box.rotation), { x0: 100, y0: 100, x1: 200, y1: 400 });
    expect(box.rect.x1 - box.rect.x0).toBeCloseTo(300);
  });

  it("tells a click from a sizing drag", () => {
    expect(isSizingDrag({ x: 0, y: 0 }, { x: 2, y: 30 })).toBe(false);
    expect(isSizingDrag({ x: 0, y: 0 }, { x: 20, y: 30 })).toBe(true);
  });
});

describe("pictures", () => {
  it("fits within half the page keeping proportions, never enlarging", () => {
    expect(fitWithin({ width: 100, height: 50 }, { width: 306, height: 396 })).toEqual({
      width: 100,
      height: 50,
    });
    const big = placePicture({ width: 2000, height: 1000 }, { x: 306, y: 396 }, LETTER, 0);
    expectRect(big.rect, { x0: 153, y0: 319.5, x1: 459, y1: 472.5 });
  });

  it("centres a picture at the drop point and keeps it on the page", () => {
    const placed = placePicture({ width: 200, height: 150 }, { x: 10, y: 10 }, LETTER, 0);
    expectRect(placed.rect, { x0: 0, y0: 0, x1: 200, y1: 150 });
  });

  it("fits a picture inside a target box, centred, upright on rotated pages", () => {
    const target = { x0: 100, y0: 100, x1: 300, y1: 140 };
    const flat = placePicture({ width: 400, height: 100 }, { x: 0, y: 0 }, LETTER, 0, { target });
    expectRect(flat.rect, { x0: 120, y0: 100, x1: 280, y1: 140 });
    // On a page turned 90 degrees, the field's 40 pt U-width is the reader's height.
    const tall = { x0: 100, y0: 100, x1: 140, y1: 300 };
    const turned = placePicture({ width: 400, height: 100 }, { x: 0, y: 0 }, LETTER, 90, {
      target: tall,
    });
    expect(turned.rotation).toBe(270);
    expectRect(turnedBounds(turned.rect, turned.rotation), { x0: 100, y0: 120, x1: 140, y1: 280 });
  });

  it("shifts a turned box by its covered area", () => {
    const placed = keepOnPage(
      { rect: { x0: -100, y0: 100, x1: 0, y1: 120 }, rotation: 90 },
      LETTER,
    );
    expect(turnedBounds(placed.rect, placed.rotation).x0).toBeCloseTo(0);
  });
});

describe("cropImageEdge", () => {
  const image = { rect: { x0: 100, y0: 100, x1: 300, y1: 200 }, rotation: 0, crop: null };

  it("pulling the left edge in hides that part of the source and shrinks the box", () => {
    const out = cropImageEdge(image, "w", { x: 50, y: 0 });
    expectRect(out.rect, { x0: 150, y0: 100, x1: 300, y1: 200 });
    expect(out.crop.x0).toBeCloseTo(0.25);
    expect(out.crop.x1).toBe(1);
  });

  it("pushing out shows more only up to the source edge", () => {
    const cropped = cropImageEdge(image, "se", { x: -100, y: -50 });
    expectRect(cropped.rect, { x0: 100, y0: 100, x1: 200, y1: 150 });
    expect(cropped.crop).toMatchObject({ x1: 0.5, y1: 0.5 });
    const back = cropImageEdge({ ...image, ...cropped }, "e", { x: 500, y: 0 });
    expect(back.crop.x1).toBe(1);
    expectRect(back.rect, { x0: 100, y0: 100, x1: 300, y1: 150 });
  });

  it("keeps the opposite edge in place on a turned image", () => {
    const turned = { ...image, rotation: 90 };
    const before = rotatedCorners(turned.rect, 90);
    // Local +x points down the page at 90 degrees: pull the east edge in by 40 pt.
    const out = cropImageEdge(turned, "e", { x: 0, y: -40 });
    const after = rotatedCorners(out.rect, 90);
    // The west edge (corners 0 and 3) stays put.
    close(after[0].x, before[0].x);
    close(after[0].y, before[0].y);
    close(after[3].x, before[3].x);
    close(after[3].y, before[3].y);
    expect(out.crop.x1).toBeCloseTo(0.8);
  });

  it("never crops away the whole image", () => {
    const out = cropImageEdge(image, "w", { x: 1000, y: 0 });
    expect(out.crop.x1 - out.crop.x0).toBeGreaterThan(0);
    expect(out.rect.x1 - out.rect.x0).toBeGreaterThan(0);
  });

  it("undoes a crop around the part still shown, also when turned", () => {
    for (const rotation of [0, 30, 90]) {
      const start = { ...image, rotation };
      const cropped = cropImageEdge(start, "nw", { x: 40, y: 20 });
      const back = uncropImage({ ...start, ...cropped });
      expect(back.crop).toBeNull();
      expectRect(back.rect, start.rect);
    }
  });

  it("knows a full crop", () => {
    expect(isFullCrop(null)).toBe(true);
    expect(isFullCrop({ x0: 0, y0: 0, x1: 1, y1: 1 })).toBe(true);
    expect(isFullCrop({ x0: 0.1, y0: 0, x1: 1, y1: 1 })).toBe(false);
  });
});
