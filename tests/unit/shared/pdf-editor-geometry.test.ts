import {
  applyMatrix,
  clampRectToPage,
  formatMeasureLabel,
  IDENTITY,
  invert,
  type Matrix,
  type MeasureScale,
  measureArea,
  measureLength,
  multiply,
  normalizeRect,
  pdfjsViewportTransform,
  quadFromRect,
  rectsIntersect,
  rectToViewport,
  uprightRotation,
  uToViewportMatrix,
  viewportToUMatrix,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";

function expectMatrix(actual: Matrix, expected: Matrix) {
  for (let i = 0; i < 6; i++) expect(actual[i]).toBeCloseTo(expected[i], 6);
}

function expectPoint(actual: { x: number; y: number }, x: number, y: number) {
  expect(actual.x).toBeCloseTo(x, 6);
  expect(actual.y).toBeCloseTo(y, 6);
}

const LETTER_BOX: [number, number, number, number] = [0, 0, 612, 792];
// PyMuPDF page.transformation_matrix at rotation 0 for a mediabox-only US Letter page.
const LETTER_U: Matrix = [1, 0, 0, -1, 0, 792];
const SAMPLE: Matrix = [2, 0.5, -1, 3, 10, -4];

describe("matrix helpers", () => {
  it("identity leaves points unchanged", () => {
    expectPoint(applyMatrix(IDENTITY, { x: 12, y: -7 }), 12, -7);
  });

  it("invert is an involution and a right inverse", () => {
    expectMatrix(invert(invert(SAMPLE)), SAMPLE);
    expectMatrix(multiply(SAMPLE, invert(SAMPLE)), IDENTITY);
  });

  it("multiply applies the left matrix first", () => {
    const translate: Matrix = [1, 0, 0, 1, 5, 0];
    const scale: Matrix = [2, 0, 0, 2, 0, 0];
    expectPoint(applyMatrix(multiply(translate, scale), { x: 1, y: 1 }), 12, 2);
    expectPoint(applyMatrix(multiply(scale, translate), { x: 1, y: 1 }), 7, 2);
  });

  it("invert throws on a singular matrix", () => {
    expect(() => invert([0, 0, 0, 0, 1, 1])).toThrow(/singular/);
  });
});

describe("pdfjsViewportTransform", () => {
  it("matches pdf.js PageViewport for a US Letter page at each rotation", () => {
    expectMatrix(pdfjsViewportTransform(LETTER_BOX, 1, 0), [1, 0, 0, -1, 0, 792]);
    expectMatrix(pdfjsViewportTransform(LETTER_BOX, 1, 90), [0, 1, 1, 0, 0, 0]);
    expectMatrix(pdfjsViewportTransform(LETTER_BOX, 1, 180), [-1, 0, 0, 1, 612, 0]);
    expectMatrix(pdfjsViewportTransform(LETTER_BOX, 1, 270), [0, -1, -1, 0, 792, 612]);
  });

  it("scales the transform and normalizes negative rotations", () => {
    expectMatrix(pdfjsViewportTransform(LETTER_BOX, 2, 0), [2, 0, 0, -2, 0, 1584]);
    expectMatrix(
      pdfjsViewportTransform(LETTER_BOX, 1, -90),
      pdfjsViewportTransform(LETTER_BOX, 1, 270),
    );
  });

  it("rejects rotations that are not multiples of 90", () => {
    expect(() => pdfjsViewportTransform(LETTER_BOX, 1, 45)).toThrow(/rotation/);
  });
});

describe("uToViewportMatrix", () => {
  it("is the identity for an unrotated Letter page at scale 1", () => {
    const vp = pdfjsViewportTransform(LETTER_BOX, 1, 0);
    expectMatrix(uToViewportMatrix(LETTER_U, vp), IDENTITY);
    expectPoint(applyMatrix(uToViewportMatrix(LETTER_U, vp), { x: 72, y: 72 }), 72, 72);
  });

  it("scales U-space points with the viewport scale", () => {
    const vp = pdfjsViewportTransform(LETTER_BOX, 1.5, 0);
    expectPoint(applyMatrix(uToViewportMatrix(LETTER_U, vp), { x: 72, y: 36 }), 108, 54);
  });

  it("puts the U top-left on the displayed top-right at rotation 90", () => {
    const m = uToViewportMatrix(LETTER_U, pdfjsViewportTransform(LETTER_BOX, 1, 90));
    expectPoint(applyMatrix(m, { x: 0, y: 0 }), 792, 0);
    // U bottom-right lands on the displayed bottom-left (0, 612).
    expectPoint(applyMatrix(m, { x: 612, y: 792 }), 0, 612);
  });

  it("puts the U top-left on the displayed bottom-right at rotation 180", () => {
    const m = uToViewportMatrix(LETTER_U, pdfjsViewportTransform(LETTER_BOX, 1, 180));
    expectPoint(applyMatrix(m, { x: 0, y: 0 }), 612, 792);
    expectPoint(applyMatrix(m, { x: 612, y: 792 }), 0, 0);
  });

  it("puts the U top-left on the displayed bottom-left at rotation 270", () => {
    const m = uToViewportMatrix(LETTER_U, pdfjsViewportTransform(LETTER_BOX, 1, 270));
    expectPoint(applyMatrix(m, { x: 0, y: 0 }), 0, 612);
    expectPoint(applyMatrix(m, { x: 612, y: 792 }), 792, 0);
  });

  it("handles a cropbox offset inside a larger mediabox", () => {
    const cropbox: [number, number, number, number] = [50, 100, 562, 692];
    const cropU: Matrix = [1, 0, 0, -1, -50, 692];
    const vp = pdfjsViewportTransform(cropbox, 1, 0);
    const m = uToViewportMatrix(cropU, vp);
    expectMatrix(m, IDENTITY);
    expectPoint(applyMatrix(m, { x: 0, y: 0 }), 0, 0);
  });

  it("combines a cropbox with a rotated viewport", () => {
    const cropbox: [number, number, number, number] = [50, 100, 562, 692];
    const cropU: Matrix = [1, 0, 0, -1, -50, 692];
    const m = uToViewportMatrix(cropU, pdfjsViewportTransform(cropbox, 1, 90));
    // Cropped page is 512 wide and 592 tall, so rotated it is 592 wide.
    expectPoint(applyMatrix(m, { x: 0, y: 0 }), 592, 0);
    expectPoint(applyMatrix(m, { x: 512, y: 592 }), 0, 512);
  });

  it("viewportToUMatrix inverts it at every rotation", () => {
    for (const rotation of [0, 90, 180, 270]) {
      const vp = pdfjsViewportTransform(LETTER_BOX, 1.25, rotation);
      const forward = uToViewportMatrix(LETTER_U, vp);
      const back = viewportToUMatrix(LETTER_U, vp);
      expectMatrix(multiply(forward, back), IDENTITY);
      const roundTrip = applyMatrix(back, applyMatrix(forward, { x: 100, y: 200 }));
      expectPoint(roundTrip, 100, 200);
    }
  });
});

describe("rect helpers", () => {
  it("rectToViewport returns the normalized bounding box of the transformed corners", () => {
    const m = uToViewportMatrix(LETTER_U, pdfjsViewportTransform(LETTER_BOX, 1, 90));
    const r = rectToViewport(m, { x0: 10, y0: 20, x1: 110, y1: 70 });
    expect(r.x0).toBeCloseTo(792 - 70, 6);
    expect(r.x1).toBeCloseTo(792 - 20, 6);
    expect(r.y0).toBeCloseTo(10, 6);
    expect(r.y1).toBeCloseTo(110, 6);
    expect(r.x1).toBeGreaterThanOrEqual(r.x0);
    expect(r.y1).toBeGreaterThanOrEqual(r.y0);
  });

  it("normalizeRect orders the corners", () => {
    expect(normalizeRect({ x: 9, y: 1 }, { x: 2, y: 8 })).toEqual({ x0: 2, y0: 1, x1: 9, y1: 8 });
  });

  it("quadFromRect returns upper-left, upper-right, lower-left, lower-right", () => {
    expect(quadFromRect({ x0: 1, y0: 2, x1: 11, y1: 22 })).toEqual([
      { x: 1, y: 2 },
      { x: 11, y: 2 },
      { x: 1, y: 22 },
      { x: 11, y: 22 },
    ]);
  });

  it("clampRectToPage keeps the size when it fits and shifts back inside", () => {
    const page = { x0: 0, y0: 0, x1: 100, y1: 200 };
    expect(clampRectToPage({ x0: 90, y0: -5, x1: 130, y1: 15 }, page)).toEqual({
      x0: 60,
      y0: 0,
      x1: 100,
      y1: 20,
    });
  });

  it("clampRectToPage shrinks a rect larger than the page", () => {
    const page = { x0: 0, y0: 0, x1: 100, y1: 200 };
    expect(clampRectToPage({ x0: -10, y0: -10, x1: 500, y1: 100 }, page)).toEqual({
      x0: 0,
      y0: 0,
      x1: 100,
      y1: 110,
    });
  });

  it("rectsIntersect is false for touching edges", () => {
    const a = { x0: 0, y0: 0, x1: 10, y1: 10 };
    expect(rectsIntersect(a, { x0: 5, y0: 5, x1: 15, y1: 15 })).toBe(true);
    expect(rectsIntersect(a, { x0: 10, y0: 0, x1: 20, y1: 10 })).toBe(false);
  });
});

describe("uprightRotation", () => {
  it("returns (360 - r) % 360 for the four page rotations", () => {
    expect(uprightRotation(0)).toBe(0);
    expect(uprightRotation(90)).toBe(270);
    expect(uprightRotation(180)).toBe(180);
    expect(uprightRotation(270)).toBe(90);
  });

  it("normalizes out-of-range input", () => {
    expect(uprightRotation(-90)).toBe(90);
    expect(uprightRotation(450)).toBe(270);
  });
});

describe("measurement", () => {
  const inch = { pdfPoints: 72, value: 1, unit: "in" as const };
  const square = [
    { x: 0, y: 0 },
    { x: 72, y: 0 },
    { x: 72, y: 72 },
    { x: 0, y: 72 },
  ];

  it("measures an open length", () => {
    expect(
      measureLength(
        [
          { x: 0, y: 0 },
          { x: 72, y: 0 },
        ],
        inch,
      ),
    ).toBeCloseTo(1, 6);
  });

  it("measures a closed perimeter", () => {
    expect(measureLength(square, inch, true)).toBeCloseTo(4, 6);
    expect(measureLength(square, inch, false)).toBeCloseTo(3, 6);
  });

  it("measures area in squared units", () => {
    expect(measureArea(square, inch)).toBeCloseTo(1, 6);
    expect(measureArea([...square].reverse(), inch)).toBeCloseTo(1, 6);
  });

  it("honors a non-trivial scale", () => {
    const scale = { pdfPoints: 36, value: 5, unit: "m" as const };
    expect(
      measureLength(
        [
          { x: 0, y: 0 },
          { x: 72, y: 0 },
        ],
        scale,
      ),
    ).toBeCloseTo(10, 6);
    expect(measureArea(square, scale)).toBeCloseTo(100, 6);
  });
});

describe("formatMeasureLabel", () => {
  // The same cases as test_labels_match_typescript in
  // packages/ai/python/tests/test_pdfedit_annots.py: the web label and the
  // text the server stores must be the same string.
  const cases: Array<{
    points: Array<[number, number]>;
    scale: MeasureScale;
    perimeter: boolean;
    length: string;
    area?: string;
  }> = [
    {
      points: [
        [0, 0],
        [72, 0],
      ],
      scale: { pdfPoints: 72, value: 1, unit: "in" },
      perimeter: false,
      length: "1.00 in",
    },
    {
      points: [
        [0, 0],
        [100, 0],
        [100, 50],
      ],
      scale: { pdfPoints: 50, value: 2, unit: "cm" },
      perimeter: false,
      length: "6.00 cm",
      area: "4.00 cm²",
    },
    {
      points: [
        [0, 0],
        [100, 0],
        [100, 50],
      ],
      scale: { pdfPoints: 50, value: 2, unit: "cm" },
      perimeter: true,
      length: "10.47 cm",
    },
    {
      points: [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      scale: { pdfPoints: 72, value: 1, unit: "ft" },
      perimeter: true,
      length: "8.33 ft",
      area: "3.86 ft²",
    },
    {
      points: [
        [0, 0],
        [10, 0],
      ],
      scale: { pdfPoints: 1, value: 25.4, unit: "mm" },
      perimeter: false,
      length: "254.00 mm",
    },
  ];

  it.each(cases)("matches the server text for $scale.unit over $points.length points", (c) => {
    const points = c.points.map(([x, y]) => ({ x, y }));
    expect(formatMeasureLabel(c.perimeter ? "perimeter" : "distance", points, c.scale)).toBe(
      c.length,
    );
    if (c.area) expect(formatMeasureLabel("area", points, c.scale)).toBe(c.area);
  });

  it("measures a two point perimeter as an open length", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 72, y: 0 },
    ];
    expect(formatMeasureLabel("perimeter", points, { pdfPoints: 72, value: 1, unit: "in" })).toBe(
      "1.00 in",
    );
  });

  it("rounds an exact tie to even like Python, and other values like toFixed", () => {
    const scale: MeasureScale = { pdfPoints: 1, value: 1, unit: "mm" };
    const at = (length: number) =>
      formatMeasureLabel(
        "distance",
        [
          { x: 0, y: 0 },
          { x: length, y: 0 },
        ],
        scale,
      );
    // Python: format(0.125, ".2f") == "0.12", format(0.375, ".2f") == "0.38".
    expect(at(0.125)).toBe("0.12 mm");
    expect(at(0.375)).toBe("0.38 mm");
    expect(at(1.005)).toBe("1.00 mm");
    expect(at(2.5)).toBe("2.50 mm");
  });
});
