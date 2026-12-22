/*
 * The colour behind a run of text, read from the rendered page. A mask in that
 * colour hides the original glyphs while an edit shows its new text, the way
 * the server's removal leaves the page. The median of the pixels on a ring
 * just outside the text box ignores stray glyph ink that touches the ring.
 */

export type Rgb = [number, number, number];

export interface PixelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const WHITE = "#ffffff";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function hex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("")}`;
}

/** Per-channel median of the samples as #rrggbb; white when there are none. */
export function medianColor(samples: readonly Rgb[]): string {
  if (samples.length === 0) return WHITE;
  return hex([
    median(samples.map((s) => s[0])),
    median(samples.map((s) => s[1])),
    median(samples.map((s) => s[2])),
  ]);
}

/**
 * The pixels on the border of `box` (pixel coordinates, clamped to the image),
 * one ring wide. Transparent pixels count as white: an unpainted canvas shows
 * the white page behind it.
 */
export function borderSamples(pixels: Pixels, box: PixelBox): Rgb[] {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(pixels.width - 1, Math.ceil(box.x1));
  const y1 = Math.min(pixels.height - 1, Math.ceil(box.y1));
  if (x1 < x0 || y1 < y0) return [];
  const out: Rgb[] = [];
  const push = (x: number, y: number) => {
    const i = (y * pixels.width + x) * 4;
    const a = pixels.data[i + 3] / 255;
    const mix = (v: number) => Math.round(v * a + 255 * (1 - a));
    out.push([mix(pixels.data[i]), mix(pixels.data[i + 1]), mix(pixels.data[i + 2])]);
  };
  for (let x = x0; x <= x1; x++) {
    push(x, y0);
    if (y1 !== y0) push(x, y1);
  }
  for (let y = y0 + 1; y < y1; y++) {
    push(x0, y);
    if (x1 !== x0) push(x1, y);
  }
  return out;
}

/**
 * The background colour around `box`, given in the canvas's CSS pixels (the
 * page's displayed box), read from the canvas bitmap. Null when the canvas
 * cannot be read (not painted yet, or tainted).
 */
export function sampleCanvasBackground(
  canvas: HTMLCanvasElement,
  box: PixelBox,
  cssWidth: number,
): string | null {
  if (canvas.width === 0 || cssWidth <= 0) return null;
  const ratio = canvas.width / cssWidth;
  const px: PixelBox = {
    x0: box.x0 * ratio,
    y0: box.y0 * ratio,
    x1: box.x1 * ratio,
    y1: box.y1 * ratio,
  };
  const left = Math.max(0, Math.floor(px.x0));
  const top = Math.max(0, Math.floor(px.y0));
  const right = Math.min(canvas.width, Math.ceil(px.x1) + 1);
  const bottom = Math.min(canvas.height, Math.ceil(px.y1) + 1);
  if (right <= left || bottom <= top) return null;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const image = ctx.getImageData(left, top, right - left, bottom - top);
    const samples = borderSamples(image, {
      x0: px.x0 - left,
      y0: px.y0 - top,
      x1: px.x1 - left,
      y1: px.y1 - top,
    });
    return samples.length > 0 ? medianColor(samples) : null;
  } catch {
    return null;
  }
}

export interface ColorCache {
  get(key: string): string | undefined;
  set(key: string, color: string): void;
  size(): number;
  clear(): void;
}

/**
 * Sampled colours by key, least recently used dropped past `limit`, so a long
 * session scrolling through many pages does not keep every box it ever saw.
 */
export function createColorCache(limit: number): ColorCache {
  // A Map iterates in insertion order: re-inserting on use keeps the oldest first.
  const entries = new Map<string, string>();
  return {
    get(key) {
      const color = entries.get(key);
      if (color === undefined) return undefined;
      entries.delete(key);
      entries.set(key, color);
      return color;
    },
    set(key, color) {
      entries.delete(key);
      entries.set(key, color);
      while (entries.size > limit) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    size: () => entries.size,
    clear: () => entries.clear(),
  };
}
