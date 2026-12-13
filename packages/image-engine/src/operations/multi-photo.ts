import sharp from "sharp";

/** A detected photo rectangle in the oriented source image's pixel space. */
export interface MultiPhotoRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MultiPhotoDetectOptions {
  /**
   * Grey-level difference from the page background that still counts as
   * background (0..255). Higher values ignore more of the page.
   */
  backgroundTolerance?: number;
  /** Smallest accepted photo bounding box, as a fraction of the page area. */
  minAreaRatio?: number;
  /** Cap on returned rectangles, largest first before they are re-ordered. */
  maxPhotos?: number;
}

export interface MultiPhotoDetection {
  /** Size of the oriented source image the rectangles address. */
  width: number;
  height: number;
  photos: MultiPhotoRect[];
}

const DETECTION_MAX_SIDE = 1000;
const DEFAULT_BACKGROUND_TOLERANCE = 28;
const DEFAULT_MIN_AREA_RATIO = 0.01;
const DEFAULT_MAX_PHOTOS = 20;
const MIN_PHOTOS_CAP = 50;
const MIN_SIDE_PX = 6;
const MIN_FILL_RATIO = 0.2;
const MIN_ASPECT = 0.1;
const MAX_ASPECT = 10;
const MAX_TOLERANCE = 150;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

interface BorderStats {
  median: number;
  spread: number;
}

/** Median and p10-p90 spread of the frame border, the page's background colour. */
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
  return { median: at(0.5), spread: at(0.9) - at(0.1) };
}

/**
 * Pixels connected to the frame border through near-background colours. A
 * photo's interior stays unreachable even when parts of it are as light as the
 * page, so the photos are exactly the regions the background cannot flood into.
 */
function backgroundReachable(
  gray: Buffer,
  width: number,
  height: number,
  median: number,
  tolerance: number,
): Uint8Array {
  const isBackground = new Uint8Array(width * height);
  for (let i = 0; i < isBackground.length; i++) {
    isBackground[i] = Math.abs(gray[i] - median) <= tolerance ? 1 : 0;
  }

  const reachable = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let top = 0;
  const push = (pixel: number) => {
    if (isBackground[pixel] && !reachable[pixel]) {
      reachable[pixel] = 1;
      stack[top++] = pixel;
    }
  };

  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }

  // Four-connected so the flood cannot slip through a diagonal gap between
  // two photos and split one of them.
  while (top > 0) {
    const pixel = stack[--top];
    const x = pixel % width;
    const y = (pixel - x) / width;
    if (x > 0) push(pixel - 1);
    if (x < width - 1) push(pixel + 1);
    if (y > 0) push(pixel - width);
    if (y < height - 1) push(pixel + width);
  }
  return reachable;
}

interface Component {
  count: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function photoComponents(reachable: Uint8Array, width: number, height: number): Component[] {
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const components: Component[] = [];
  let top = 0;

  const tryPush = (pixel: number) => {
    if (!reachable[pixel] && !seen[pixel]) {
      seen[pixel] = 1;
      stack[top++] = pixel;
    }
  };

  for (let start = 0; start < reachable.length; start++) {
    if (reachable[start] || seen[start]) continue;
    seen[start] = 1;
    stack[top++] = start;
    const component: Component = {
      count: 0,
      minX: width,
      minY: height,
      maxX: -1,
      maxY: -1,
    };
    while (top > 0) {
      const pixel = stack[--top];
      const x = pixel % width;
      const y = (pixel - x) / width;
      component.count++;
      if (x < component.minX) component.minX = x;
      if (x > component.maxX) component.maxX = x;
      if (y < component.minY) component.minY = y;
      if (y > component.maxY) component.maxY = y;
      if (x > 0) tryPush(pixel - 1);
      if (x < width - 1) tryPush(pixel + 1);
      if (y > 0) tryPush(pixel - width);
      if (y < height - 1) tryPush(pixel + width);
    }
    components.push(component);
  }
  return components;
}

/**
 * Find separate rectangular photos on a uniform page, such as a scanned album
 * sheet, without OpenCV. The frame border estimates the paper colour, a flood
 * from the border marks the background, and the remaining connected regions are
 * filtered by area, fill, and aspect ratio. Coordinates are returned in the
 * EXIF-oriented image's pixel space so the caller can crop the same frame.
 *
 * This is detect-and-crop only: a tilted photo yields its upright bounding box.
 */
export async function detectPhotoRects(
  input: Buffer,
  options: MultiPhotoDetectOptions = {},
): Promise<MultiPhotoDetection> {
  const oriented = sharp(input).rotate();
  const metadata = await oriented.metadata();
  // metadata() reports the stored frame, so EXIF orientations 5-8 swap the axes
  // the rotated pixels actually have.
  const orientation = metadata.orientation ?? 1;
  const swaps = orientation >= 5 && orientation <= 8;
  const width = (swaps ? metadata.height : metadata.width) ?? 0;
  const height = (swaps ? metadata.width : metadata.height) ?? 0;
  if (width < 8 || height < 8) return { width, height, photos: [] };

  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: DETECTION_MAX_SIDE, height: DETECTION_MAX_SIDE, fit: "inside" })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const detectionWidth = info.width;
  const detectionHeight = info.height;
  if (detectionWidth < 8 || detectionHeight < 8) return { width, height, photos: [] };

  const stats = borderStats(data, detectionWidth, detectionHeight);
  const requested = clamp(options.backgroundTolerance ?? DEFAULT_BACKGROUND_TOLERANCE, 1, 255);
  // A noisy border needs a wider band than the setting alone, or its grain
  // becomes a false photo along the page edge.
  const tolerance = clamp(
    Math.round(requested + stats.spread * 0.25),
    requested,
    Math.max(requested, MAX_TOLERANCE),
  );

  const reachable = backgroundReachable(
    data,
    detectionWidth,
    detectionHeight,
    stats.median,
    tolerance,
  );

  const minAreaRatio = clamp(options.minAreaRatio ?? DEFAULT_MIN_AREA_RATIO, 0, 0.9);
  const maxPhotos = clamp(Math.round(options.maxPhotos ?? DEFAULT_MAX_PHOTOS), 1, MIN_PHOTOS_CAP);
  const scaleX = width / detectionWidth;
  const scaleY = height / detectionHeight;

  const candidates: { rect: MultiPhotoRect; area: number }[] = [];
  for (const component of photoComponents(reachable, detectionWidth, detectionHeight)) {
    const boxWidth = component.maxX - component.minX + 1;
    const boxHeight = component.maxY - component.minY + 1;
    if (boxWidth < MIN_SIDE_PX || boxHeight < MIN_SIDE_PX) continue;

    const boxArea = boxWidth * boxHeight;
    if (boxArea / (detectionWidth * detectionHeight) < minAreaRatio) continue;
    if (component.count / boxArea < MIN_FILL_RATIO) continue;
    const aspect = boxWidth / boxHeight;
    if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) continue;

    const left = clamp(Math.round(component.minX * scaleX), 0, width - 1);
    const top = clamp(Math.round(component.minY * scaleY), 0, height - 1);
    const right = clamp(Math.round((component.maxX + 1) * scaleX), left + 1, width);
    const bottom = clamp(Math.round((component.maxY + 1) * scaleY), top + 1, height);
    candidates.push({
      rect: { left, top, width: right - left, height: bottom - top },
      area: boxArea,
    });
  }

  candidates.sort((a, b) => b.area - a.area);
  const selected = candidates
    .slice(0, maxPhotos)
    .map((candidate) => candidate.rect)
    .sort((a, b) => a.top - b.top || a.left - b.left);

  return { width, height, photos: selected };
}
