import { describe, expect, it } from "vitest";
import {
  anchorAt,
  CSS_UNITS,
  computeLayout,
  currentPageIndex,
  fitZoom,
  renderWindow,
  rotatedSize,
  scrollForAnchor,
  uYToViewOffset,
  viewOffsetToUY,
  wheelZoomFactor,
  zoomStep,
} from "../../../apps/web/src/lib/pdf-editor/viewport-math.js";

const LETTER = { width: 612, height: 792 };
const OPTS = { gap: 16, padding: 24 };

describe("rotatedSize", () => {
  it("swaps width and height for quarter turns only", () => {
    expect(rotatedSize(612, 792, 0)).toEqual({ width: 612, height: 792 });
    expect(rotatedSize(612, 792, 90)).toEqual({ width: 792, height: 612 });
    expect(rotatedSize(612, 792, 180)).toEqual({ width: 612, height: 792 });
    expect(rotatedSize(612, 792, 270)).toEqual({ width: 792, height: 612 });
    expect(rotatedSize(612, 792, -90)).toEqual({ width: 792, height: 612 });
  });
});

describe("computeLayout", () => {
  it("stacks pages with a gap, centres them, and pads the content", () => {
    const layout = computeLayout([LETTER, LETTER], 1, 2000, OPTS);
    const w = 612 * CSS_UNITS;
    const h = 792 * CSS_UNITS;
    expect(layout.pages[0]).toEqual({ top: 24, left: (2000 - w) / 2, width: w, height: h });
    expect(layout.pages[1].top).toBeCloseTo(24 + h + 16);
    expect(layout.height).toBeCloseTo(24 + h + 16 + h + 24);
    expect(layout.width).toBe(2000);
  });

  it("widens the content past the container for a page wider than it, never clipping the left edge", () => {
    const layout = computeLayout([LETTER, { width: 1224, height: 792 }], 1, 400, OPTS);
    const wide = 1224 * CSS_UNITS;
    expect(layout.width).toBeCloseTo(wide + 48);
    expect(layout.pages[1].left).toBeCloseTo(24);
    expect(layout.pages[0].left).toBeGreaterThan(24);
  });

  it("handles an empty document", () => {
    const layout = computeLayout([], 1, 800, OPTS);
    expect(layout.pages).toEqual([]);
    expect(layout.height).toBe(48);
  });
});

describe("fitZoom", () => {
  it("fits the page width inside the padding", () => {
    const zoom = fitZoom("width", LETTER, { width: 1000, height: 600 }, 24);
    expect(612 * CSS_UNITS * zoom).toBeCloseTo(1000 - 48);
  });

  it("fits the whole page, limited by the tighter side", () => {
    const zoom = fitZoom("page", LETTER, { width: 1000, height: 600 }, 24);
    expect(792 * CSS_UNITS * zoom).toBeCloseTo(600 - 48);
  });

  it("never returns zero or a negative zoom for a tiny container", () => {
    expect(fitZoom("width", LETTER, { width: 10, height: 10 }, 24)).toBeGreaterThan(0);
  });
});

describe("zoom anchoring", () => {
  it("keeps the point under the cursor fixed across a zoom change", () => {
    const sizes = [LETTER, LETTER, LETTER];
    const before = computeLayout(sizes, 1, 1200, OPTS);
    const cursor = { x: 700, y: 300 };
    const scroll = { left: 0, top: 900 };
    const anchor = anchorAt(before, scroll.left, scroll.top, cursor.x, cursor.y);
    const after = computeLayout(sizes, 2.5, 1200, OPTS);
    const next = scrollForAnchor(after, anchor, cursor.x, cursor.y);

    // The document point under the cursor before and after must be the same.
    const pageBefore = before.pages[anchor.pageIndex];
    const pageAfter = after.pages[anchor.pageIndex];
    const docXBefore = (scroll.left + cursor.x - pageBefore.left) / before.scale;
    const docYBefore = (scroll.top + cursor.y - pageBefore.top) / before.scale;
    const docXAfter = (next.left + cursor.x - pageAfter.left) / after.scale;
    const docYAfter = (next.top + cursor.y - pageAfter.top) / after.scale;
    expect(docXAfter).toBeCloseTo(docXBefore, 6);
    expect(docYAfter).toBeCloseTo(docYBefore, 6);
  });

  it("anchors to the nearest page when the cursor is in a gap", () => {
    const layout = computeLayout([LETTER, LETTER], 1, 1200, OPTS);
    const gapY = layout.pages[0].top + layout.pages[0].height + 8;
    const anchor = anchorAt(layout, 0, 0, 600, gapY);
    expect([0, 1]).toContain(anchor.pageIndex);
    const back = scrollForAnchor(layout, anchor, 600, gapY);
    expect(back.top).toBeCloseTo(0, 6);
  });

  it("round-trips at the same zoom", () => {
    const layout = computeLayout([LETTER, LETTER], 1.3, 900, OPTS);
    const anchor = anchorAt(layout, 40, 1234, 321, 222);
    const back = scrollForAnchor(layout, anchor, 321, 222);
    expect(back.left).toBeCloseTo(40, 6);
    expect(back.top).toBeCloseTo(1234, 6);
  });
});

describe("zoomStep", () => {
  it("walks the preset ladder up and down", () => {
    expect(zoomStep(1, 1)).toBe(1.1);
    expect(zoomStep(1, -1)).toBe(0.9);
    expect(zoomStep(1.05, 1)).toBe(1.1);
    expect(zoomStep(1.05, -1)).toBe(1);
  });

  it("stops at the ends", () => {
    expect(zoomStep(8, 1)).toBe(8);
    expect(zoomStep(0.1, -1)).toBe(0.1);
  });
});

describe("wheelZoomFactor", () => {
  it("zooms in for a negative delta and out for a positive one", () => {
    expect(wheelZoomFactor(-100, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, 0)).toBeLessThan(1);
  });

  it("treats line deltas as larger than pixel deltas and caps one event", () => {
    expect(wheelZoomFactor(-3, 1)).toBeGreaterThan(wheelZoomFactor(-3, 0));
    expect(wheelZoomFactor(-100_000, 0)).toBeLessThanOrEqual(2);
    expect(wheelZoomFactor(100_000, 0)).toBeGreaterThanOrEqual(0.5);
  });
});

describe("currentPageIndex", () => {
  const layout = computeLayout([LETTER, LETTER, LETTER, LETTER], 1, 1200, OPTS);

  it("is the first page at the top", () => {
    expect(currentPageIndex(layout, 0, 800)).toBe(0);
  });

  it("is the page covering most of the viewport", () => {
    const p2 = layout.pages[2];
    expect(currentPageIndex(layout, p2.top - 50, 800)).toBe(2);
  });

  it("is the last page when scrolled to the end", () => {
    expect(currentPageIndex(layout, layout.height - 800, 800)).toBe(3);
  });

  it("is 0 for an empty layout", () => {
    expect(currentPageIndex(computeLayout([], 1, 100, OPTS), 0, 100)).toBe(0);
  });
});

describe("renderWindow", () => {
  it("widens the visible pages by the overscan and clamps to the document", () => {
    expect(renderWindow([4, 5], 10, 1)).toEqual({ from: 3, to: 6 });
    expect(renderWindow([0], 10, 1)).toEqual({ from: 0, to: 1 });
    expect(renderWindow([9], 10, 1)).toEqual({ from: 8, to: 9 });
  });

  it("spans gaps in the visible set", () => {
    expect(renderWindow(new Set([2, 7]), 10, 1)).toEqual({ from: 1, to: 8 });
  });

  it("is null when nothing is visible", () => {
    expect(renderWindow([], 10, 1)).toBeNull();
  });
});

describe("bookmark positions", () => {
  // A crop (U-space) of a Letter page, shown at 150% (2 px per point).
  const box = { x0: 0, y0: 100, x1: 612, y1: 600 };
  const scale = 2;

  it("reads the U-space y at the top of the view from the visible box", () => {
    expect(viewOffsetToUY(80, scale, 0, box)).toBe(140);
    expect(viewOffsetToUY(-20, scale, 0, box)).toBe(100);
    expect(viewOffsetToUY(5000, scale, 0, box)).toBe(600);
    // Upside down, the top of the view is the bottom of the page in U-space.
    expect(viewOffsetToUY(80, scale, 180, box)).toBe(560);
    // A quarter turn scrolls along U-space x: the bookmark keeps the page top.
    expect(viewOffsetToUY(80, scale, 90, box)).toBe(100);
    expect(viewOffsetToUY(80, scale, 270, box)).toBe(100);
  });

  it("turns a U-space y back into the same view offset", () => {
    expect(uYToViewOffset(140, scale, 0, box)).toBe(80);
    expect(uYToViewOffset(560, scale, 180, box)).toBe(80);
    expect(uYToViewOffset(20, scale, 0, box)).toBe(0);
    expect(uYToViewOffset(140, scale, 90, box)).toBe(0);
  });
});
