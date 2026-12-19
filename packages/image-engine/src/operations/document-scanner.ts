import { ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import type {
  DocumentScanMode,
  DocumentScanOptions,
  DocumentScanResult,
  Point,
  Sharp,
} from "../types.js";

type Quad = [Point, Point, Point, Point];

export interface DocumentDetection {
  /** Top-left, top-right, bottom-right, bottom-left, as fractions of the frame. */
  corners: Quad;
  /** False when no page edge was found and the full frame was returned. */
  detected: boolean;
}

const DETECTION_MAX_SIDE = 480;
const MIN_COMPONENT_AREA_RATIO = 0.05;
const MAX_PAGE_AREA_RATIO = 0.995;
const DEFAULT_MAX_DIMENSION = 2400;
const MIN_OUTPUT_SIDE = 16;
const MAX_OUTPUT_SIDE = 8000;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function polygonArea(quad: Quad): number {
  let sum = 0;
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % quad.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function isConvex(quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < quad.length; i++) {
    const value = cross(quad[i], quad[(i + 1) % quad.length], quad[(i + 2) % quad.length]);
    if (Math.abs(value) < 1e-9) return false;
    const nextSign = value > 0 ? 1 : -1;
    if (sign === 0) sign = nextSign;
    else if (sign !== nextSign) return false;
  }
  return true;
}

/**
 * Order four points as top-left, top-right, bottom-right, bottom-left. The
 * sum/difference extrema separate the corners for any document that is not
 * rotated past 45 degrees, which a page held under a phone is not.
 */
function orderQuad(points: Point[]): Quad {
  if (points.length !== 4) {
    throw new ToolInputError("Page corners need exactly four points", { code: "INVALID_SETTINGS" });
  }
  let topLeft = points[0];
  let bottomRight = points[0];
  let topRight = points[0];
  let bottomLeft = points[0];
  let minSum = Infinity;
  let maxSum = -Infinity;
  let maxDiff = -Infinity;
  let minDiff = Infinity;
  for (const point of points) {
    const sum = point.x + point.y;
    const diff = point.x - point.y;
    if (sum < minSum) {
      minSum = sum;
      topLeft = point;
    }
    if (sum > maxSum) {
      maxSum = sum;
      bottomRight = point;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      topRight = point;
    }
    if (diff < minDiff) {
      minDiff = diff;
      bottomLeft = point;
    }
  }
  const quad: Quad = [topLeft, topRight, bottomRight, bottomLeft];
  const unique = new Set(quad.map((point) => `${point.x.toFixed(5)},${point.y.toFixed(5)}`));
  if (unique.size !== 4) {
    throw new ToolInputError("Page corners must be four different points", {
      code: "INVALID_SETTINGS",
    });
  }
  return quad;
}

function validateQuad(quad: Quad, detected: boolean): void {
  if (!isConvex(quad)) {
    throw new ToolInputError("Page corners must form a convex quadrilateral", {
      code: "INVALID_SETTINGS",
    });
  }
  const minSide = Math.min(
    distance(quad[0], quad[1]),
    distance(quad[1], quad[2]),
    distance(quad[2], quad[3]),
    distance(quad[3], quad[0]),
  );
  if (minSide < 0.02) {
    throw new ToolInputError("Page corners are too close together", { code: "INVALID_SETTINGS" });
  }
  const area = polygonArea(quad);
  if (area < 0.02) {
    throw new ToolInputError("Page corners enclose almost no area", { code: "INVALID_SETTINGS" });
  }
  // A detected quad that only fills the frame is not a real page in the scene;
  // the caller falls back to the full frame rather than throwing.
  if (detected && area > MAX_PAGE_AREA_RATIO) {
    throw new ToolInputError("Page edge fills the frame", { code: "INVALID_SETTINGS" });
  }
}

interface BorderStats {
  median: number;
  spread: number;
}

function borderStats(gray: Buffer, width: number, height: number): BorderStats {
  const ring = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  const values: number[] = [];
  for (let y = 0; y < height; y++) {
    const edgeRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (edgeRow || x < ring || x >= width - ring) values.push(gray[y * width + x]);
    }
  }
  values.sort((a, b) => a - b);
  const at = (fraction: number) =>
    values[Math.min(values.length - 1, Math.floor(values.length * fraction))];
  const median = at(0.5);
  return { median, spread: at(0.9) - at(0.1) };
}

interface Component {
  count: number;
  touchesBorder: boolean;
  minSum: number;
  minSumPoint: Point;
  maxSum: number;
  maxSumPoint: Point;
  minDiff: number;
  minDiffPoint: Point;
  maxDiff: number;
  maxDiffPoint: Point;
}

function largestComponents(mask: Uint8Array, width: number, height: number): Component[] {
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const components: Component[] = [];
  const borderRing = 1;

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    const component: Component = {
      count: 0,
      touchesBorder: false,
      minSum: Infinity,
      minSumPoint: { x: 0, y: 0 },
      maxSum: -Infinity,
      maxSumPoint: { x: 0, y: 0 },
      minDiff: Infinity,
      minDiffPoint: { x: 0, y: 0 },
      maxDiff: -Infinity,
      maxDiffPoint: { x: 0, y: 0 },
    };
    while (top > 0) {
      const pixel = stack[--top];
      const x = pixel % width;
      const y = (pixel - x) / width;
      const sum = x + y;
      const diff = x - y;
      component.count++;
      if (sum < component.minSum) {
        component.minSum = sum;
        component.minSumPoint = { x, y };
      }
      if (sum > component.maxSum) {
        component.maxSum = sum;
        component.maxSumPoint = { x, y };
      }
      if (diff < component.minDiff) {
        component.minDiff = diff;
        component.minDiffPoint = { x, y };
      }
      if (diff > component.maxDiff) {
        component.maxDiff = diff;
        component.maxDiffPoint = { x, y };
      }
      if (x < borderRing || y < borderRing || x >= width - borderRing || y >= height - borderRing) {
        component.touchesBorder = true;
      }
      if (x > 0 && mask[pixel - 1] && !seen[pixel - 1]) {
        seen[pixel - 1] = 1;
        stack[top++] = pixel - 1;
      }
      if (x < width - 1 && mask[pixel + 1] && !seen[pixel + 1]) {
        seen[pixel + 1] = 1;
        stack[top++] = pixel + 1;
      }
      if (y > 0 && mask[pixel - width] && !seen[pixel - width]) {
        seen[pixel - width] = 1;
        stack[top++] = pixel - width;
      }
      if (y < height - 1 && mask[pixel + width] && !seen[pixel + width]) {
        seen[pixel + width] = 1;
        stack[top++] = pixel + width;
      }
    }
    components.push(component);
  }

  components.sort((a, b) => b.count - a.count);
  return components;
}

/**
 * Find the page quadrilateral in a phone photo with no OpenCV dependency.
 *
 * The frame border estimates the desk colour, the pixels that differ enough
 * from it form connected regions, and the largest region that does not wrap
 * the frame is taken as the page. Its four sum/difference extremes are the
 * corners. A white page on a white desk has no region to find, so it reports
 * `detected: false` and the caller falls back to manual corners.
 */
export async function detectDocumentCorners(input: Buffer): Promise<DocumentDetection> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: DETECTION_MAX_SIDE, height: DETECTION_MAX_SIDE, fit: "inside" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const width = info.width;
  const height = info.height;
  const fullFrame: Quad = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  if (width < 8 || height < 8) return { corners: fullFrame, detected: false };

  const stats = borderStats(data, width, height);
  const delta = clamp(12 + stats.spread, 16, 100);
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    if (Math.abs(data[i] - stats.median) > delta) mask[i] = 1;
  }

  const minArea = width * height * MIN_COMPONENT_AREA_RATIO;
  const candidates = largestComponents(mask, width, height).filter(
    (component) => component.count >= minArea,
  );
  if (candidates.length === 0) return { corners: fullFrame, detected: false };
  const page = candidates.find((component) => !component.touchesBorder) ?? candidates[0];

  const toFraction = (point: Point): Point => ({ x: point.x / width, y: point.y / height });
  const quad = orderQuad([
    toFraction(page.minSumPoint),
    toFraction(page.maxDiffPoint),
    toFraction(page.maxSumPoint),
    toFraction(page.minDiffPoint),
  ]);
  try {
    validateQuad(quad, true);
  } catch {
    return { corners: fullFrame, detected: false };
  }
  const area = polygonArea(quad);
  if (area < MIN_COMPONENT_AREA_RATIO * 0.5) {
    return { corners: fullFrame, detected: false };
  }
  return { corners: quad, detected: true };
}

/** Projective map from the unit square to a quadrilateral (Heckbert). */
interface Homography {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  g: number;
  h: number;
}

function squareToQuad(quad: Quad): Homography {
  const [p0, p1, p2, p3] = quad;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    return {
      a: p1.x - p0.x,
      b: p2.x - p1.x,
      c: p0.x,
      d: p1.y - p0.y,
      e: p2.y - p1.y,
      f: p0.y,
      g: 0,
      h: 0,
    };
  }
  const denominator = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / denominator;
  const h = (dx1 * dy3 - dx3 * dy1) / denominator;
  return {
    a: p1.x - p0.x + g * p1.x,
    b: p3.x - p0.x + h * p3.x,
    c: p0.x,
    d: p1.y - p0.y + g * p1.y,
    e: p3.y - p0.y + h * p3.y,
    f: p0.y,
    g,
    h,
  };
}

function grayscaleBuffer(rgb: Buffer, pixels: number): Buffer {
  const out = Buffer.alloc(pixels * 3);
  for (let i = 0, o = 0; i < rgb.length; i += 3, o += 3) {
    const value = (rgb[i] * 299 + rgb[i + 1] * 587 + rgb[i + 2] * 114 + 500) / 1000;
    out[o] = value;
    out[o + 1] = value;
    out[o + 2] = value;
  }
  return out;
}

function otsuThreshold(rgb: Buffer, pixels: number): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < rgb.length; i += 3) {
    const value = Math.round((rgb[i] * 299 + rgb[i + 1] * 587 + rgb[i + 2] * 114) / 1000);
    histogram[value]++;
  }
  let total = 0;
  for (let value = 0; value < 256; value++) total += value * histogram[value];
  let sumBackground = 0;
  let weightBackground = 0;
  let bestVariance = -1;
  let bestThreshold = 128;
  for (let value = 0; value < 256; value++) {
    weightBackground += histogram[value];
    if (weightBackground === 0) continue;
    const weightForeground = pixels - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += value * histogram[value];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (total - sumBackground) / weightForeground;
    const variance = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      bestThreshold = value;
    }
  }
  return bestThreshold;
}

function thresholdBuffer(rgb: Buffer, pixels: number, threshold: number): Buffer {
  const out = Buffer.alloc(pixels * 3);
  for (let i = 0, o = 0; i < rgb.length; i += 3, o += 3) {
    const value = rgb[i] * 299 + rgb[i + 1] * 587 + rgb[i + 2] * 114 >= threshold * 1000 ? 255 : 0;
    out[o] = value;
    out[o + 1] = value;
    out[o + 2] = value;
  }
  return out;
}

function warpQuad(
  source: Buffer,
  sourceWidth: number,
  sourceHeight: number,
  quad: Quad,
  width: number,
  height: number,
): Buffer {
  const map = squareToQuad(quad);
  const out = Buffer.alloc(width * height * 3);
  const maxX = sourceWidth - 1;
  const maxY = sourceHeight - 1;
  let offset = 0;

  for (let y = 0; y < height; y++) {
    const v = height === 1 ? 0 : y / (height - 1);
    const gv = map.g * v;
    const hv = map.h * v + 1;
    const bv = map.b * v + map.c;
    const ev = map.e * v + map.f;
    for (let x = 0; x < width; x++) {
      const u = width === 1 ? 0 : x / (width - 1);
      const denominator = gv * u + hv;
      let sx = (map.a * u + bv) / denominator;
      let sy = (map.d * u + ev) / denominator;
      sx = clamp(sx, 0, maxX);
      sy = clamp(sy, 0, maxY);
      const x0 = Math.min(sx | 0, maxX);
      const y0 = Math.min(sy | 0, maxY);
      const x1 = x0 < maxX ? x0 + 1 : x0;
      const y1 = y0 < maxY ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const topLeft = (y0 * sourceWidth + x0) * 3;
      const topRight = (y0 * sourceWidth + x1) * 3;
      const bottomLeft = (y1 * sourceWidth + x0) * 3;
      const bottomRight = (y1 * sourceWidth + x1) * 3;
      const topWeight = 1 - fy;
      const leftWeight = 1 - fx;
      const w00 = leftWeight * topWeight;
      const w10 = fx * topWeight;
      const w01 = leftWeight * fy;
      const w11 = fx * fy;
      out[offset] =
        source[topLeft] * w00 +
        source[topRight] * w10 +
        source[bottomLeft] * w01 +
        source[bottomRight] * w11;
      out[offset + 1] =
        source[topLeft + 1] * w00 +
        source[topRight + 1] * w10 +
        source[bottomLeft + 1] * w01 +
        source[bottomRight + 1] * w11;
      out[offset + 2] =
        source[topLeft + 2] * w00 +
        source[topRight + 2] * w10 +
        source[bottomLeft + 2] * w01 +
        source[bottomRight + 2] * w11;
      offset += 3;
    }
  }
  return out;
}

/**
 * Detect the page edge (or take the caller's corners), remove the perspective,
 * and return the page as an upright rectangle.
 */
export async function scanDocument(
  input: Buffer,
  options: DocumentScanOptions = {},
): Promise<DocumentScanResult> {
  const mode: DocumentScanMode = options.mode ?? "color";
  const oriented = sharp(input).rotate();
  const metadata = await oriented.metadata();
  const orientation = metadata.orientation ?? 1;
  const swaps = orientation >= 5 && orientation <= 8;
  const frameWidth = (swaps ? metadata.height : metadata.width) ?? 0;
  const frameHeight = (swaps ? metadata.width : metadata.height) ?? 0;
  if (frameWidth < 8 || frameHeight < 8) {
    throw new ToolInputError("This image is too small to scan", { code: "IMAGE_UNDECODABLE" });
  }
  // Fractions address pixel centres, so 1 is the last pixel, not the frame edge.
  const spanX = frameWidth - 1;
  const spanY = frameHeight - 1;

  let corners: Quad;
  let detected = false;
  if (options.corners) {
    const normalized = orderQuad(
      options.corners.map((point) => ({
        x: clamp(point.x, 0, 1),
        y: clamp(point.y, 0, 1),
      })),
    );
    validateQuad(normalized, false);
    corners = normalized.map((point) => ({
      x: point.x * spanX,
      y: point.y * spanY,
    })) as Quad;
  } else {
    const analysis = await detectDocumentCorners(input);
    detected = analysis.detected;
    corners = analysis.corners.map((point) => ({
      x: point.x * spanX,
      y: point.y * spanY,
    })) as Quad;
  }

  const topWidth = distance(corners[0], corners[1]);
  const bottomWidth = distance(corners[3], corners[2]);
  const leftHeight = distance(corners[0], corners[3]);
  const rightHeight = distance(corners[1], corners[2]);
  const maxDimension = clamp(options.maxDimension ?? DEFAULT_MAX_DIMENSION, 200, MAX_OUTPUT_SIDE);
  // Corners are pixel centres, so a full-frame quad spans width - 1 pixels and
  // the scan needs one more sample to copy the frame without a half-pixel blur.
  let width = (topWidth + bottomWidth) / 2 + 1;
  let height = (leftHeight + rightHeight) / 2 + 1;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  width = Math.max(MIN_OUTPUT_SIDE, Math.round(width * scale));
  height = Math.max(MIN_OUTPUT_SIDE, Math.round(height * scale));
  if (options.maxPixels && options.maxPixels > 0 && width * height > options.maxPixels) {
    throw new ToolInputError(
      `A ${width} x ${height} scan is over the ${options.maxPixels.toLocaleString("en-US")} pixel output limit; set MAX_RESIZE_OUTPUT_PIXELS, 0 for unlimited`,
      { code: "INVALID_SETTINGS" },
    );
  }

  const { data: source, info } = await sharp(input)
    .rotate()
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) {
    throw new ToolInputError("This image can't be scanned", { code: "IMAGE_UNDECODABLE" });
  }

  const pixels = width * height;
  let output = warpQuad(source, info.width, info.height, corners, width, height);
  if (mode === "grayscale") {
    output = grayscaleBuffer(output, pixels);
  } else if (mode === "black-white") {
    const threshold =
      options.threshold === undefined
        ? otsuThreshold(output, pixels)
        : clamp(options.threshold, 0, 255);
    output = thresholdBuffer(output, pixels, threshold);
  }

  const image: Sharp = sharp(output, { raw: { width, height, channels: 3 } });
  return {
    image,
    width,
    height,
    detected,
    corners: corners.map((point) => ({
      x: point.x / spanX,
      y: point.y / spanY,
    })) as Quad,
  };
}
