import { type EditObject, emptyEditDocument, type PageRef, type Rect } from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  countObjectsOutside,
  cropFromMargins,
  cropsForTargets,
  displayOrigin,
  dragRect,
  hasKnownPageSize,
  isFullRect,
  MIN_CROP_PT,
  marginsDisplayToU,
  marginsOf,
  marginsUToDisplay,
  moveRect,
  parsePageRange,
  ptToUnit,
  rectToDisplayFrame,
  resizeRect,
  scopeTargetIds,
  touchesCrop,
  unitToPt,
  visibleRect,
} from "../../../apps/web/src/lib/pdf-editor/crop.js";
import { setPageCropBoxes } from "../../../apps/web/src/lib/pdf-editor/doc-commands.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const LETTER = { width: 612, height: 792 };
const A5 = { width: 420, height: 595 };

describe("margins and crop boxes", () => {
  it("round-trips margins through a crop", () => {
    const crop = cropFromMargins({ top: 10, right: 20, bottom: 30, left: 40 }, LETTER);
    expect(crop).toEqual({ x0: 40, y0: 10, x1: 592, y1: 762 });
    expect(marginsOf(crop, LETTER)).toEqual({ top: 10, right: 20, bottom: 30, left: 40 });
  });

  it("scales margins down together rather than leave less than the minimum", () => {
    const crop = cropFromMargins({ top: 0, right: 400, bottom: 0, left: 400 }, LETTER);
    expect(crop.x1 - crop.x0).toBeCloseTo(MIN_CROP_PT, 1);
    expect(crop.x0).toBeCloseTo(crop.x1 - MIN_CROP_PT, 1);
    expect(crop.x0).toBeCloseTo(594 / 2, 1);
    expect(crop.y0).toBe(0);
    expect(crop.y1).toBe(792);
  });

  it("ignores negative margins", () => {
    expect(cropFromMargins({ top: -5, right: 0, bottom: 0, left: 0 }, LETTER)).toEqual({
      x0: 0,
      y0: 0,
      x1: 612,
      y1: 792,
    });
  });

  it("treats a crop covering the page as no crop", () => {
    expect(isFullRect({ x0: 0, y0: 0, x1: 612, y1: 792 }, LETTER)).toBe(true);
    expect(isFullRect({ x0: 1, y0: 0, x1: 612, y1: 792 }, LETTER)).toBe(false);
  });

  it("shows the part of the crop inside the page, or the whole page for a degenerate box", () => {
    expect(visibleRect({ x0: -50, y0: 10, x1: 300, y1: 900 }, LETTER)).toEqual({
      x0: 0,
      y0: 10,
      x1: 300,
      y1: 792,
    });
    expect(visibleRect({ x0: 700, y0: 0, x1: 800, y1: 100 }, LETTER)).toEqual({
      x0: 0,
      y0: 0,
      x1: 612,
      y1: 792,
    });
    expect(visibleRect(null, A5)).toEqual({ x0: 0, y0: 0, x1: 420, y1: 595 });
  });
});

describe("display and U margins across rotation", () => {
  const shown = { top: 1, right: 2, bottom: 3, left: 4 };

  it.each([0, 90, 180, 270] as const)("round-trips at %i degrees", (rotation) => {
    expect(marginsUToDisplay(marginsDisplayToU(shown, rotation), rotation)).toEqual(shown);
  });

  it("maps the displayed top to the left of a page turned 90 degrees clockwise", () => {
    expect(marginsDisplayToU(shown, 90)).toEqual({ left: 1, top: 2, right: 3, bottom: 4 });
  });

  it("maps the displayed top to the right of a page turned 270 degrees", () => {
    expect(marginsDisplayToU(shown, 270)).toEqual({ right: 1, bottom: 2, left: 3, top: 4 });
  });

  it("swaps top with bottom and left with right at 180", () => {
    expect(marginsDisplayToU(shown, 180)).toEqual({ bottom: 1, left: 2, top: 3, right: 4 });
  });

  it("places a crop in the displayed frame of a rotated page", () => {
    // Crop of the left 100 points of a 612 x 792 page; turned 90 degrees clockwise
    // that strip is the top 100 points of a 792 x 612 display.
    const strip = { x0: 0, y0: 0, x1: 100, y1: 792 };
    expect(rectToDisplayFrame(strip, LETTER, 90)).toEqual({ x0: 0, y0: 0, x1: 792, y1: 100 });
    expect(rectToDisplayFrame(strip, LETTER, 270)).toEqual({ x0: 0, y0: 512, x1: 792, y1: 612 });
    expect(rectToDisplayFrame(strip, LETTER, 180)).toEqual({
      x0: 512,
      y0: 0,
      x1: 612,
      y1: 792,
    });
  });
});

describe("cropsForTargets", () => {
  const letter = { id: "a", size: LETTER, rotation: 0 as const };
  const a5 = { id: "b", size: A5, rotation: 0 as const };
  const turned = { id: "c", size: LETTER, rotation: 90 as const };
  const crop: Rect = { x0: 50, y0: 40, x1: 562, y1: 732 };

  it("gives the reference page the crop itself", () => {
    const result = cropsForTargets({ page: letter, crop }, [letter]);
    expect(result.get("a")).toEqual(crop);
  });

  it("applies the same margins to a page of another size, not the same rectangle", () => {
    const result = cropsForTargets({ page: letter, crop }, [letter, a5]);
    expect(result.get("b")).toEqual({ x0: 50, y0: 40, x1: 420 - 50, y1: 595 - 60 });
  });

  it("measures margins as displayed, so a turned page keeps its screen margins", () => {
    // The reference trims 40 at the displayed top. On the page shown turned 90
    // degrees clockwise the displayed top is the unrotated left edge.
    const topOnly: Rect = { x0: 0, y0: 40, x1: 612, y1: 792 };
    const result = cropsForTargets({ page: letter, crop: topOnly }, [letter, turned]);
    expect(result.get("c")).toEqual({ x0: 40, y0: 0, x1: 612, y1: 792 });
  });

  it("clamps margins that would swallow a smaller page", () => {
    const heavy: Rect = { x0: 250, y0: 0, x1: 362, y1: 792 };
    const result = cropsForTargets({ page: letter, crop: heavy }, [letter, a5]);
    const small = result.get("b") as Rect;
    expect(small.x1 - small.x0).toBeGreaterThanOrEqual(MIN_CROP_PT - 0.01);
    expect(small.x0).toBeGreaterThanOrEqual(0);
    expect(small.x1).toBeLessThanOrEqual(420);
  });

  it("returns null for a page whose result is the whole page", () => {
    const none: Rect = { x0: 0, y0: 0, x1: 612, y1: 792 };
    expect(cropsForTargets({ page: letter, crop: none }, [letter, a5]).get("b")).toBeNull();
  });

  it("leaves pages that are not targets out of the result", () => {
    expect(cropsForTargets({ page: letter, crop }, [a5]).has("a")).toBe(false);
  });
});

describe("page ranges", () => {
  it("parses single pages and ranges, sorted and unique", () => {
    expect(parsePageRange("3, 1-2, 2", 5)).toEqual([0, 1, 2]);
    expect(parsePageRange(" 5 ", 5)).toEqual([4]);
  });

  it.each(["", "  ", "0", "6", "3-2", "a", "1-", "1,,x", "1-2-3"])("rejects %j", (text) => {
    expect(parsePageRange(text, 5)).toBeNull();
  });

  it("resolves scopes to page ids", () => {
    const pages = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(scopeTargetIds("page", pages, "b", "")).toEqual(["b"]);
    expect(scopeTargetIds("all", pages, "b", "")).toEqual(["a", "b", "c"]);
    expect(scopeTargetIds("range", pages, "b", "1, 3")).toEqual(["a", "c"]);
    expect(scopeTargetIds("range", pages, "b", "9")).toBeNull();
  });
});

describe("units", () => {
  it("converts points to millimetres and inches and back", () => {
    expect(ptToUnit(72, "in")).toBe(1);
    expect(ptToUnit(72, "mm")).toBe(25.4);
    expect(ptToUnit(10, "pt")).toBe(10);
    expect(unitToPt(25.4, "mm")).toBeCloseTo(72, 6);
    expect(unitToPt(0.5, "in")).toBe(36);
  });
});

describe("pointer geometry", () => {
  const bounds: Rect = { x0: 0, y0: 0, x1: 400, y1: 600 };

  it("drags a rectangle in any direction and clamps it to the page", () => {
    expect(dragRect({ x: 300, y: 300 }, { x: 100, y: 50 }, bounds)).toEqual({
      x0: 100,
      y0: 50,
      x1: 300,
      y1: 300,
    });
    expect(dragRect({ x: 100, y: 100 }, { x: 900, y: -20 }, bounds)).toEqual({
      x0: 100,
      y0: 0,
      x1: 400,
      y1: 100,
    });
  });

  it("keeps an aspect ratio while dragging", () => {
    const r = dragRect({ x: 0, y: 0 }, { x: 200, y: 50 }, bounds, 400 / 600);
    expect((r.x1 - r.x0) / (r.y1 - r.y0)).toBeCloseTo(400 / 600, 6);
    const edge = dragRect({ x: 0, y: 0 }, { x: 900, y: 900 }, bounds, 400 / 600);
    expect(edge.x1).toBeLessThanOrEqual(400);
    expect(edge.y1).toBeLessThanOrEqual(600);
  });

  it("moves a rectangle without leaving the page", () => {
    const rect = { x0: 100, y0: 100, x1: 200, y1: 250 };
    expect(moveRect(rect, 50, -500, bounds)).toEqual({ x0: 150, y0: 0, x1: 250, y1: 150 });
    expect(moveRect(rect, 999, 999, bounds)).toEqual({ x0: 300, y0: 450, x1: 400, y1: 600 });
  });

  const start: Rect = { x0: 100, y0: 100, x1: 300, y1: 400 };

  it("resizes from an edge or a corner and stops at the page and the minimum", () => {
    expect(resizeRect(start, "e", { x: 350, y: 0 }, bounds, 20)).toEqual({
      ...start,
      x1: 350,
    });
    expect(resizeRect(start, "w", { x: 290, y: 0 }, bounds, 20).x0).toBe(280);
    expect(resizeRect(start, "n", { x: 0, y: -50 }, bounds, 20).y0).toBe(0);
    const corner = resizeRect(start, "se", { x: 900, y: 900 }, bounds, 20);
    expect(corner).toEqual({ x0: 100, y0: 100, x1: 400, y1: 600 });
    const nw = resizeRect(start, "nw", { x: 299, y: 399 }, bounds, 20);
    expect(nw).toEqual({ x0: 280, y0: 380, x1: 300, y1: 400 });
  });

  it("keeps the proportions of the start rectangle with shift", () => {
    const ratio = (r: Rect) => (r.x1 - r.x0) / (r.y1 - r.y0);
    for (const handle of ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const) {
      const r = resizeRect(start, handle, { x: 250, y: 250 }, bounds, 20, true);
      expect(ratio(r), handle).toBeCloseTo(ratio(start), 6);
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.x1).toBeLessThanOrEqual(400);
      expect(r.y0).toBeGreaterThanOrEqual(0);
      expect(r.y1).toBeLessThanOrEqual(600);
    }
  });

  it("anchors the opposite corner when a corner keeps proportions", () => {
    const r = resizeRect(start, "se", { x: 380, y: 200 }, bounds, 20, true);
    expect(r.x0).toBe(100);
    expect(r.y0).toBe(100);
  });
});

describe("setPageCropBoxes", () => {
  const pages: PageRef[] = ["p1", "p2", "p3"].map((id, index) => ({
    id,
    kind: "source" as const,
    source: "base",
    index,
    rotate: 0 as const,
    cropBox: null,
  }));
  const doc = emptyEditDocument(pages);
  const box: Rect = { x0: 10, y0: 20, x1: 300, y1: 400 };

  it("crops several pages in one undoable step", () => {
    const command = setPageCropBoxes(
      doc,
      new Map([
        ["p1", box],
        ["p3", box],
      ]),
    );
    expect(command).not.toBeNull();
    const after = command?.apply(doc);
    expect(after?.pages.map((p) => p.cropBox)).toEqual([box, null, box]);
    const undone = command?.revert(after as typeof doc);
    expect(undone?.pages.map((p) => p.cropBox)).toEqual([null, null, null]);
  });

  it("clears a crop with null and ignores unknown pages", () => {
    const cropped = setPageCropBoxes(doc, new Map([["p2", box]]))?.apply(doc) as typeof doc;
    const cleared = setPageCropBoxes(
      cropped,
      new Map<string, Rect | null>([
        ["p2", null],
        ["nope", null],
      ]),
    )?.apply(cropped);
    expect(cleared?.pages[1].cropBox).toBeNull();
  });

  it("does nothing when no crop changes", () => {
    expect(setPageCropBoxes(doc, new Map([["p1", null]]))).toBeNull();
    const cropped = setPageCropBoxes(doc, new Map([["p1", box]]))?.apply(doc) as typeof doc;
    expect(setPageCropBoxes(cropped, new Map([["p1", { ...box }]]))).toBeNull();
  });

  it("keeps the page's objects and rotation", () => {
    const turned = {
      ...doc,
      pages: doc.pages.map((p) => (p.id === "p1" ? ({ ...p, rotate: 90 } as PageRef) : p)),
    };
    const after = setPageCropBoxes(turned, new Map([["p1", box]]))?.apply(turned);
    expect(after?.pages[0]).toMatchObject({ rotate: 90, cropBox: box });
  });
});

describe("store.cropPages", () => {
  beforeEach(() => {
    usePdfEditorStore.getState().closeSession();
    usePdfEditorStore.getState().openSession({
      session: { id: "s", filename: "a.pdf", fileId: null },
      inspectDocument: null,
      pages: [0, 1].map((index) => ({
        id: `pg${index}`,
        kind: "source" as const,
        source: "base",
        index,
        rotate: 0 as const,
        cropBox: null,
      })),
    });
  });

  it("undoes and redoes a multi-page crop as one step", () => {
    const box = { x0: 5, y0: 5, x1: 200, y1: 300 };
    const s = usePdfEditorStore.getState;
    s().cropPages(
      new Map([
        ["pg0", box],
        ["pg1", box],
      ]),
    );
    expect(s().doc.pages.map((p) => p.cropBox)).toEqual([box, box]);
    expect(s().dirty).toBe(true);
    s().undo();
    expect(s().doc.pages.map((p) => p.cropBox)).toEqual([null, null]);
    s().redo();
    expect(s().doc.pages.map((p) => p.cropBox)).toEqual([box, box]);
  });
});

describe("hidden content", () => {
  const whiteout = (id: string, rect: Rect) =>
    ({ id, pageId: "p", type: "whiteout", rect, color: "#ffffff" }) as EditObject;
  const visible: Rect = { x0: 100, y0: 100, x1: 300, y1: 300 };

  it("counts objects wholly outside the crop, not ones that overlap it", () => {
    const objects = [
      whiteout("in", { x0: 120, y0: 120, x1: 160, y1: 160 }),
      whiteout("edge", { x0: 280, y0: 280, x1: 400, y1: 400 }),
      whiteout("out", { x0: 0, y0: 0, x1: 50, y1: 50 }),
      whiteout("far", { x0: 500, y0: 500, x1: 520, y1: 520 }),
    ];
    expect(countObjectsOutside(objects, visible)).toBe(2);
    expect(countObjectsOutside([], visible)).toBe(0);
  });

  it("says whether a match box touches the crop", () => {
    const hit: Rect = { x0: 10, y0: 10, x1: 40, y1: 20 };
    expect(touchesCrop(hit, null, LETTER)).toBe(true);
    expect(touchesCrop(hit, visible, LETTER)).toBe(false);
    expect(touchesCrop({ x0: 90, y0: 90, x1: 110, y1: 110 }, visible, LETTER)).toBe(true);
  });

  it("knows a source page's size only once its document loaded", () => {
    const ref = {
      id: "a",
      kind: "source",
      source: "base",
      index: 0,
      rotate: 0,
      cropBox: null,
    } as PageRef;
    expect(hasKnownPageSize(ref, new Map())).toBe(false);
    const loaded = new Map([["base", { pages: [{ view: [0, 0, 100, 100] as const }] }]]);
    expect(hasKnownPageSize(ref, loaded)).toBe(true);
    expect(
      hasKnownPageSize({ ...ref, kind: "blank", width: 10, height: 10 } as never, new Map()),
    ).toBe(true);
  });

  it("finds where a crop starts in the page as displayed", () => {
    expect(displayOrigin(null, LETTER, 90)).toEqual({ x: 0, y: 0 });
    expect(displayOrigin(visible, LETTER, 0)).toEqual({ x: 100, y: 100 });
    // Turned 90 degrees clockwise: unrotated y becomes displayed x counted from the right.
    expect(displayOrigin(visible, LETTER, 90)).toEqual({ x: 792 - 300, y: 100 });
    expect(displayOrigin(visible, LETTER, 180)).toEqual({ x: 612 - 300, y: 792 - 300 });
  });
});
