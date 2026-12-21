import { applyMatrix, type Matrix, pdfjsViewportTransform } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  displayRotation,
  fallbackPageTransform,
  overlayMatrices,
} from "../../../apps/web/src/lib/pdf-editor/page-geometry.js";

describe("fallbackPageTransform", () => {
  it("matches PyMuPDF's transformation_matrix for an offset crop box", () => {
    // PyMuPDF: cropbox (50, 100, 500, 700) in PDF user space -> Matrix(1, 0, 0, -1, -50, 700).
    expect(fallbackPageTransform([50, 100, 500, 700])).toEqual([1, 0, 0, -1, -50, 700]);
  });
});

describe("displayRotation", () => {
  it("adds the page and view rotations modulo 360", () => {
    expect(displayRotation(90, 0)).toBe(90);
    expect(displayRotation(270, 180)).toBe(90);
    expect(displayRotation(0, 270)).toBe(270);
  });
});

describe("overlayMatrices", () => {
  const view: [number, number, number, number] = [50, 100, 500, 700];
  const pageTransform: Matrix = fallbackPageTransform(view);

  it("maps the U-space origin to the viewport's top-left at rotation 0", () => {
    const vt = pdfjsViewportTransform(view, 2, 0);
    const { uToViewport, viewportToU } = overlayMatrices(pageTransform, vt);
    expect(applyMatrix(uToViewport, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    const corner = applyMatrix(uToViewport, { x: 450, y: 600 });
    expect(corner.x).toBeCloseTo(900);
    expect(corner.y).toBeCloseTo(1200);
    const back = applyMatrix(viewportToU, corner);
    expect(back.x).toBeCloseTo(450);
    expect(back.y).toBeCloseTo(600);
  });

  it("puts the U-space origin at the top-right when displayed at 90 degrees", () => {
    const vt = pdfjsViewportTransform(view, 1, 90);
    const { uToViewport } = overlayMatrices(pageTransform, vt);
    const origin = applyMatrix(uToViewport, { x: 0, y: 0 });
    // Rotated page is 600 wide (the crop box height) and 450 tall.
    expect(origin.x).toBeCloseTo(600);
    expect(origin.y).toBeCloseTo(0);
  });
});
