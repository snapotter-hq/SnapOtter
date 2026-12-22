import { editObjectSchema, formatMeasureLabel } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { DEFAULT_SHAPE_STYLE, INK_PRESET_DEFAULTS } from "@/lib/pdf-editor/draw";
import {
  constrainShapePoint,
  inkObject,
  maxPointsFor,
  measureObject,
  minPointsFor,
  shapeObject,
  stampObject,
} from "@/lib/pdf-editor/draw-objects";
import { measureLabelLayout, scaleFromRatio } from "@/lib/pdf-editor/measure";
import {
  dateStampText,
  defaultStampSize,
  stampBox,
  stampChoice,
  textLineSize,
} from "@/lib/pdf-editor/stamps";

const pt = (x: number, y: number) => ({ x, y });
const NOW = new Date("2026-12-22T10:00:00Z");
const page = { x0: 0, y0: 0, x1: 612, y1: 792 };

describe("shapeObject", () => {
  it("builds every shape so the server schema accepts it", () => {
    const corners = [pt(10, 10), pt(110, 60)];
    const path = [pt(0, 0), pt(50, 0), pt(50, 50)];
    const made = [
      shapeObject("a", "p", "rect", corners, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("b", "p", "ellipse", corners, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("c", "p", "line", corners, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("d", "p", "arrow", corners, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("e", "p", "polyline", path, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("f", "p", "polygon", path, DEFAULT_SHAPE_STYLE, NOW),
      shapeObject("g", "p", "cloud", path, DEFAULT_SHAPE_STYLE, NOW),
    ];
    for (const object of made) {
      expect(object).not.toBeNull();
      expect(editObjectSchema.safeParse(object).success).toBe(true);
    }
  });

  it("normalises a box dragged up and left", () => {
    const rect = shapeObject("a", "p", "rect", [pt(110, 60), pt(10, 10)], DEFAULT_SHAPE_STYLE, NOW);
    expect(rect && "rect" in rect && rect.rect).toEqual({ x0: 10, y0: 10, x1: 110, y1: 60 });
  });

  it("makes nothing from too few points or a click without size", () => {
    expect(shapeObject("a", "p", "rect", [pt(1, 1), pt(2, 2)], DEFAULT_SHAPE_STYLE)).toBeNull();
    expect(shapeObject("a", "p", "line", [pt(1, 1), pt(2, 2)], DEFAULT_SHAPE_STYLE)).toBeNull();
    expect(shapeObject("a", "p", "polygon", [pt(0, 0), pt(9, 9)], DEFAULT_SHAPE_STYLE)).toBeNull();
    expect(shapeObject("a", "p", "polyline", [pt(0, 0)], DEFAULT_SHAPE_STYLE)).toBeNull();
  });

  it("knows how many points each shape takes", () => {
    expect([minPointsFor("rect"), maxPointsFor("rect")]).toEqual([2, 2]);
    expect([minPointsFor("arrow"), maxPointsFor("arrow")]).toEqual([2, 2]);
    expect([minPointsFor("polyline"), maxPointsFor("polyline")]).toEqual([2, 1000]);
    expect([minPointsFor("cloud"), maxPointsFor("cloud")]).toEqual([3, 1000]);
  });

  it("constrains a box to a square and a path to 45 degrees", () => {
    expect(constrainShapePoint("ellipse", [pt(0, 0)], pt(80, 30))).toEqual(pt(80, 80));
    const snapped = constrainShapePoint("line", [pt(0, 0)], pt(100, 10));
    expect(snapped.y).toBeCloseTo(0, 6);
    expect(constrainShapePoint("rect", [], pt(5, 5))).toEqual(pt(5, 5));
  });

  it("gives every annotation a dated empty comment", () => {
    const rect = shapeObject("a", "p", "rect", [pt(0, 0), pt(50, 50)], DEFAULT_SHAPE_STYLE, NOW);
    expect(rect?.meta).toEqual({
      contents: "",
      replies: [],
      status: "none",
      createdAt: NOW.toISOString(),
    });
  });
});

describe("inkObject, measureObject and stampObject", () => {
  it("builds valid objects", () => {
    const ink = inkObject(
      "i",
      "p",
      [[pt(0, 0), pt(5, 5)]],
      { preset: "pen", ...INK_PRESET_DEFAULTS.pen },
      NOW,
    );
    const scale = { pdfPoints: 72, value: 1, unit: "in" as const };
    const measure = measureObject(
      "m",
      "p",
      "distance",
      [pt(0, 0), pt(72, 0)],
      scale,
      { color: "#e11d48", width: 1 },
      NOW,
    );
    const stamp = stampObject(
      "s",
      "p",
      { rect: { x0: 0, y0: 0, x1: 190, y1: 50 }, rotation: 450 },
      { kind: "preset", name: "Draft" },
      NOW,
    );
    for (const object of [ink, measure, stamp]) {
      expect(editObjectSchema.safeParse(object).success).toBe(true);
    }
    expect(stamp.rotation).toBe(90);
  });

  it("needs three points for an area and keeps the scale it was drawn with", () => {
    const scale = { pdfPoints: 50, value: 2, unit: "cm" as const };
    expect(
      measureObject("m", "p", "area", [pt(0, 0), pt(5, 5)], scale, { color: "#000", width: 1 }),
    ).toBeNull();
    const area = measureObject("m", "p", "area", [pt(0, 0), pt(5, 0), pt(5, 5)], scale, {
      color: "#000000",
      width: 1,
    });
    expect(area?.scale).toEqual(scale);
  });
});

describe("stamps", () => {
  it("falls back to the Approved preset", () => {
    expect(stampChoice({})).toEqual({ kind: "preset", name: "Approved" });
    expect(stampChoice({ stampChoice: { kind: "date" } })).toEqual({ kind: "date" });
  });

  it("sizes presets at the aspect PyMuPDF uses and pictures by their own aspect", () => {
    expect(defaultStampSize({ kind: "preset", name: "Draft" })).toEqual({ width: 190, height: 50 });
    expect(
      defaultStampSize({ kind: "image", assetId: "a", width: 200, height: 100, name: "x.png" }),
    ).toEqual({ width: 120, height: 60 });
  });

  it("centres a click on the point and outlines a drag, upright for a turned page", () => {
    const choice = { kind: "preset", name: "Draft" } as const;
    const click = stampBox(
      choice,
      { start: pt(300, 300), end: pt(300, 300), sized: false },
      0,
      page,
    );
    expect(click.rect).toEqual({ x0: 205, y0: 275, x1: 395, y1: 325 });
    expect(click.rotation).toBe(0);
    const turned = stampBox(
      choice,
      { start: pt(300, 300), end: pt(300, 300), sized: false },
      90,
      page,
    );
    expect(turned.rotation).toBe(270);
    const dragged = stampBox(
      choice,
      { start: pt(50, 50), end: pt(250, 130), sized: true },
      0,
      page,
    );
    expect(dragged.rect).toEqual({ x0: 50, y0: 50, x1: 250, y1: 130 });
  });

  it("keeps a click near an edge on the page", () => {
    const box = stampBox(
      { kind: "preset", name: "Draft" },
      { start: pt(5, 5), end: pt(5, 5), sized: false },
      0,
      page,
    );
    expect(box.rect.x0).toBeGreaterThanOrEqual(0);
    expect(box.rect.y0).toBeGreaterThanOrEqual(0);
  });

  it("formats the date for the locale and survives a bad locale", () => {
    expect(dateStampText(new Date("2026-12-22T12:00:00Z"), "en")).toBe("Dec 22, 2026");
    expect(dateStampText(new Date("2026-12-22T12:00:00Z"), "de")).toBe("22.12.2026");
    expect(dateStampText(new Date("2026-12-22T12:00:00Z"), "not a locale!")).toBe("Dec 22, 2026");
  });

  it("sizes a text line from its length", () => {
    expect(textLineSize("Dec 22, 2026", 14).width).toBeGreaterThan(textLineSize("Dec", 14).width);
  });
});

describe("scaleFromRatio", () => {
  it("converts the page length to points", () => {
    expect(scaleFromRatio(1, "in", 5, "m")).toEqual({ pdfPoints: 72, value: 5, unit: "m" });
    expect(scaleFromRatio(2.54, "cm", 1, "ft")?.pdfPoints).toBeCloseTo(72, 6);
    expect(scaleFromRatio(25.4, "mm", 1, "in")?.pdfPoints).toBeCloseTo(72, 6);
  });

  it("rejects lengths that are not positive numbers", () => {
    expect(scaleFromRatio(0, "pt", 1, "in")).toBeNull();
    expect(scaleFromRatio(10, "pt", -1, "in")).toBeNull();
    expect(scaleFromRatio(Number.NaN, "pt", 1, "in")).toBeNull();
  });
});

describe("measure label layout", () => {
  // Server: pdfedit_annots._label_spot and the Line caption (/CP /Top).
  const scale = { pdfPoints: 72, value: 1, unit: "in" as const };

  it("puts a distance caption above its line, reading left to right", () => {
    const l = measureLabelLayout("distance", [pt(172, 200), pt(100, 200)], 1);
    expect(l.ordered).toEqual([pt(100, 200), pt(172, 200)]);
    expect(l.angle).toBeCloseTo(0);
    expect(l.x).toBeCloseTo(136);
    expect(l.y).toBeCloseTo(200 - 2.5, 1);
    expect(l.ticks).toBe(true);
  });

  it("reads a vertical distance from bottom to top", () => {
    const l = measureLabelLayout("distance", [pt(100, 100), pt(100, 200)], 1);
    expect(l.ordered).toEqual([pt(100, 200), pt(100, 100)]);
    expect(l.angle).toBeCloseTo(-90);
    expect(l.x).toBeLessThan(100);
  });

  it("centres an area label on the centroid, lifted by a third of the type size", () => {
    const l = measureLabelLayout("area", [pt(0, 0), pt(30, 0), pt(30, 30), pt(0, 30)], 1);
    expect(l.x).toBeCloseTo(15);
    expect(l.y).toBeCloseTo(15 + 10 / 3);
    expect(l.angle).toBe(0);
    expect(l.ticks).toBe(false);
  });

  it("puts a perimeter label on the last segment and a polyline distance on the longest", () => {
    const p = [pt(0, 0), pt(100, 0), pt(100, 10)];
    expect(measureLabelLayout("perimeter", p, 1)).toMatchObject({ x: 100, y: 5 - 3 });
    expect(measureLabelLayout("distance", p, 1)).toMatchObject({ x: 50, y: -3 });
    expect(measureLabelLayout("perimeter", p, 1).ticks).toBe(false);
  });

  it("keeps the label text the server's", () => {
    expect(formatMeasureLabel("distance", [pt(0, 0), pt(72, 0)], scale)).toBe("1.00 in");
  });
});
