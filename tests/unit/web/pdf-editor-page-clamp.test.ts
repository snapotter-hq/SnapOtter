// @vitest-environment jsdom
import type { EditObject, Rect } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { readingOrder } from "../../../apps/web/src/lib/pdf-editor/align.js";
import { ownsNavigationKeys } from "../../../apps/web/src/lib/pdf-editor/keyboard.js";
import {
  clampScaledRect,
  resizeRect,
} from "../../../apps/web/src/lib/pdf-editor/object-transform.js";
import {
  cascadeOffset,
  clampDelta,
  settleResizedBox,
} from "../../../apps/web/src/lib/pdf-editor/snapping.js";

const page: Rect = { x0: 0, y0: 0, x1: 600, y1: 800 };

describe("clampDelta", () => {
  it("stops a box at the page edge", () => {
    expect(clampDelta({ x0: 10, y0: 10, x1: 60, y1: 60 }, -50, 900, page)).toEqual({
      dx: -10,
      dy: 740,
    });
  });

  it("lets a box larger than the page move freely on that axis", () => {
    expect(clampDelta({ x0: -50, y0: 10, x1: 700, y1: 60 }, 120, 5, page)).toEqual({
      dx: 120,
      dy: 5,
    });
  });

  it("does not pull a box that is already off the page back in", () => {
    const off = { x0: 580, y0: 10, x1: 640, y1: 60 };
    // Moving further out is refused, moving a little in is allowed, no jump.
    expect(clampDelta(off, 5, 0, page).dx).toBe(0);
    expect(clampDelta(off, -3, 0, page).dx).toBe(-3);
  });
});

describe("cascadeOffset", () => {
  it("keeps the offset when the copy fits", () => {
    expect(cascadeOffset({ x0: 10, y0: 10, x1: 60, y1: 60 }, { x: 10, y: 10 }, page)).toEqual({
      x: 10,
      y: 10,
    });
  });

  it("cascades backward on an axis that would leave the page", () => {
    expect(cascadeOffset({ x0: 545, y0: 10, x1: 595, y1: 60 }, { x: 10, y: 10 }, page)).toEqual({
      x: -10,
      y: 10,
    });
  });

  it("clamps when neither direction fits", () => {
    expect(cascadeOffset({ x0: 5, y0: 10, x1: 595, y1: 60 }, { x: 10, y: 0 }, page)).toEqual({
      x: 5,
      y: 0,
    });
  });
});

describe("clampScaledRect", () => {
  it("shrinks an aspect-locked resize uniformly at the page edge", () => {
    const r = { x0: 500, y0: 100, x1: 580, y1: 140 };
    const grown = resizeRect(r, 0, "se", { x: 700, y: 400 }, { keepAspect: true });
    const fitted = clampScaledRect(grown, { x: 500, y: 100 }, page);
    expect(fitted.x1).toBeCloseTo(600);
    expect(fitted.x0).toBeCloseTo(500);
    // Still 2:1.
    expect((fitted.x1 - fitted.x0) / (fitted.y1 - fitted.y0)).toBeCloseTo(2);
  });

  it("leaves a rect inside the page alone", () => {
    const r = { x0: 10, y0: 10, x1: 50, y1: 30 };
    expect(clampScaledRect(r, { x: 10, y: 10 }, page)).toEqual(r);
  });
});

describe("readingOrder", () => {
  const box = (id: string, x: number, y: number) =>
    ({
      id,
      pageId: "p",
      type: "whiteout",
      rect: { x0: x, y0: y, x1: x + 10, y1: y + 10 },
      color: "#ffffff",
    }) as EditObject;

  it("orders top to bottom, then left to right, as displayed", () => {
    const objects = [box("c", 0, 100), box("b", 50, 0), box("a", 0, 1)];
    expect(readingOrder(objects, 0).map((o) => o.id)).toEqual(["a", "b", "c"]);
    // Shown turned 90 degrees, U-space +y runs right to left along a row.
    expect(readingOrder(objects, 90).map((o) => o.id)).toEqual(["c", "a", "b"]);
  });
});

describe("ownsNavigationKeys", () => {
  it("is true inside widgets with their own arrow keys", () => {
    for (const role of ["tab", "listbox", "option", "slider", "menu", "menuitem", "radio"]) {
      const el = document.createElement("div");
      el.setAttribute("role", role);
      const child = document.createElement("span");
      el.appendChild(child);
      expect(ownsNavigationKeys(child)).toBe(true);
    }
  });

  it("is false for the page viewport and plain buttons", () => {
    const section = document.createElement("section");
    expect(ownsNavigationKeys(section)).toBe(false);
    expect(ownsNavigationKeys(document.createElement("button"))).toBe(false);
    expect(ownsNavigationKeys(null)).toBe(false);
  });
});

describe("settleResizedBox", () => {
  const original = { x0: 500, y0: 100, x1: 580, y1: 140 };

  it("keeps the aspect ratio when Shift pushes the box past the page edge", () => {
    const grown = resizeRect(original, 0, "se", { x: 700, y: 400 }, { keepAspect: true });
    const { rect } = settleResizedBox(grown, original, "se", {
      page,
      targets: null,
      threshold: 4,
      keepAspect: true,
    });
    expect(rect.x1).toBeCloseTo(600);
    expect((rect.x1 - rect.x0) / (rect.y1 - rect.y0)).toBeCloseTo(2);
    expect(rect.x0).toBe(500);
    expect(rect.y0).toBe(100);
  });

  it("clamps and snaps the dragged edges on their own without Shift", () => {
    const grown = resizeRect(original, 0, "se", { x: 700, y: 297 });
    const { rect, guides } = settleResizedBox(grown, original, "se", {
      page,
      targets: { xs: [], ys: [300] },
      threshold: 4,
      keepAspect: false,
    });
    expect(rect).toEqual({ x0: 500, y0: 100, x1: 600, y1: 300 });
    expect(guides).toEqual({ x: null, y: 300 });
  });
});
