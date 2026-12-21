import {
  applyMatrix,
  type Matrix,
  type Rect,
  uToViewportMatrix,
  viewportToUMatrix,
} from "@snapotter/shared";
import { normalizeRotation } from "./viewport-math";

/**
 * PDF user space -> U-space for a page whose inspect has not arrived yet,
 * built from pdf.js `page.view` (the crop box in user space). It equals
 * PyMuPDF's `transformation_matrix` at rotation 0, so objects placed before
 * and after inspect land in the same spot.
 */
export function fallbackPageTransform(view: readonly [number, number, number, number]): Matrix {
  return [1, 0, 0, -1, -view[0], view[3]];
}

/** Blank and image pages: U-space is the page box with y down from the top. */
export function syntheticPageTransform(height: number): Matrix {
  return [1, 0, 0, -1, 0, height];
}

export function displayRotation(pageRotate: number, viewRotation: number): 0 | 90 | 180 | 270 {
  return normalizeRotation(pageRotate + viewRotation);
}

export interface OverlayMatrices {
  uToViewport: Matrix;
  viewportToU: Matrix;
}

export function overlayMatrices(pageTransform: Matrix, viewportTransform: Matrix): OverlayMatrices {
  return {
    uToViewport: uToViewportMatrix(pageTransform, viewportTransform),
    viewportToU: viewportToUMatrix(pageTransform, viewportTransform),
  };
}

/** The displayed page box (CSS pixels from its top-left) in U-space. */
export function pageBoundsU(viewportToU: Matrix, width: number, height: number): Rect {
  const corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: 0, y: height },
    { x: width, y: height },
  ].map((p) => applyMatrix(viewportToU, p));
  // Rounded to a thousandth of a point: float noise must not count as a new size.
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    x0: r(Math.min(...corners.map((p) => p.x))),
    y0: r(Math.min(...corners.map((p) => p.y))),
    x1: r(Math.max(...corners.map((p) => p.x))),
    y1: r(Math.max(...corners.map((p) => p.y))),
  };
}
