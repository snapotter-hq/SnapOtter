export interface Point {
  x: number;
  y: number;
}

/** Corners in clockwise order from the top-left: TL, TR, BR, BL. */
export type Quad = readonly [Point, Point, Point, Point];

/** Row-major 3x3 projective matrix with h22 fixed at 1. */
export type Homography = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export class DegenerateQuadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DegenerateQuadError";
  }
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Shoelace area; positive when the corners run clockwise on screen (y down). */
export function quadArea(q: Quad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * True when every corner turns the same way and none is collinear. A concave,
 * bow-tie or zero-area quad has no projective map from a rectangle, so the
 * warp refuses it instead of folding the design over itself.
 */
export function isConvexQuad(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]);
    if (!Number.isFinite(c) || Math.abs(c) < 1e-9) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Corners of the axis-aligned rectangle [0,w] x [0,h]. */
export function rectQuad(width: number, height: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

/**
 * Solve for the homography H that sends each `src` corner to the matching
 * `dst` corner. Gaussian elimination with partial pivoting on the standard
 * 8x8 system; a near-zero pivot means three corners are collinear.
 */
export function solveHomography(src: Quad, dst: Quad): Homography {
  if (!isConvexQuad(src) || !isConvexQuad(dst)) {
    throw new DegenerateQuadError("Quad corners must form a convex, non-degenerate shape");
  }
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    m.push([x, y, 1, 0, 0, 0, -x * u, -y * u, u]);
    m.push([0, 0, 0, x, y, 1, -x * v, -y * v, v]);
  }

  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) {
      throw new DegenerateQuadError("Quad corners do not define a unique perspective");
    }
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      if (f === 0) continue;
      for (let c = col; c < 9; c++) m[r][c] -= f * m[col][c];
    }
  }

  const h = m.map((row, i) => row[8] / row[i]);
  if (h.some((n) => !Number.isFinite(n))) {
    throw new DegenerateQuadError("Quad corners do not define a unique perspective");
  }
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(h: Homography, x: number, y: number): Point {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

export interface RgbaImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface WarpResult extends RgbaImage {
  /** Offset of the returned patch inside the destination canvas. */
  left: number;
  top: number;
}

const SUBSAMPLES = 2;

/**
 * Paint `source` onto `quad` (destination pixels) and return the covered
 * bounding box as an RGBA patch. Every destination pixel is mapped back into
 * the source through the inverse homography and sampled bilinearly in
 * premultiplied space; a 2x2 grid per pixel gives the quad edge a smooth
 * coverage alpha.
 */
export function warpToQuad(
  source: RgbaImage,
  quad: Quad,
  canvasWidth: number,
  canvasHeight: number,
): WarpResult | null {
  const inverse = solveHomography(quad, rectQuad(source.width, source.height));

  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const left = Math.max(0, Math.floor(Math.min(...xs)));
  const top = Math.max(0, Math.floor(Math.min(...ys)));
  const right = Math.min(canvasWidth, Math.ceil(Math.max(...xs)));
  const bottom = Math.min(canvasHeight, Math.ceil(Math.max(...ys)));
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;

  const out = new Uint8Array(width * height * 4);
  const sw = source.width;
  const sh = source.height;
  const src = source.data;
  const step = 1 / SUBSAMPLES;
  const weight = SUBSAMPLES * SUBSAMPLES;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SUBSAMPLES; sy++) {
        for (let sx = 0; sx < SUBSAMPLES; sx++) {
          const dx = left + px + (sx + 0.5) * step;
          const dy = top + py + (sy + 0.5) * step;
          const w = inverse[6] * dx + inverse[7] * dy + 1;
          const u = (inverse[0] * dx + inverse[1] * dy + inverse[2]) / w;
          const v = (inverse[3] * dx + inverse[4] * dy + inverse[5]) / w;
          // Beyond the horizon line w flips sign and the map folds back into the source.
          if (!(w > 0) || !(u >= 0 && u <= sw && v >= 0 && v <= sh)) continue;

          const fx = Math.min(Math.max(u - 0.5, 0), sw - 1);
          const fy = Math.min(Math.max(v - 0.5, 0), sh - 1);
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const x1 = Math.min(x0 + 1, sw - 1);
          const y1 = Math.min(y0 + 1, sh - 1);
          const tx = fx - x0;
          const ty = fy - y0;
          const k00 = (1 - tx) * (1 - ty);
          const k10 = tx * (1 - ty);
          const k01 = (1 - tx) * ty;
          const k11 = tx * ty;
          const i00 = (y0 * sw + x0) * 4;
          const i10 = (y0 * sw + x1) * 4;
          const i01 = (y1 * sw + x0) * 4;
          const i11 = (y1 * sw + x1) * 4;
          const a00 = (src[i00 + 3] / 255) * k00;
          const a10 = (src[i10 + 3] / 255) * k10;
          const a01 = (src[i01 + 3] / 255) * k01;
          const a11 = (src[i11 + 3] / 255) * k11;
          r += src[i00] * a00 + src[i10] * a10 + src[i01] * a01 + src[i11] * a11;
          g += src[i00 + 1] * a00 + src[i10 + 1] * a10 + src[i01 + 1] * a01 + src[i11 + 1] * a11;
          b += src[i00 + 2] * a00 + src[i10 + 2] * a10 + src[i01 + 2] * a01 + src[i11 + 2] * a11;
          a += a00 + a10 + a01 + a11;
        }
      }
      const o = (py * width + px) * 4;
      if (a <= 0) continue;
      out[o] = Math.round(r / a);
      out[o + 1] = Math.round(g / a);
      out[o + 2] = Math.round(b / a);
      out[o + 3] = Math.round((a / weight) * 255);
    }
  }
  return { data: out, width, height, left, top };
}
