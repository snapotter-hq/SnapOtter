import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { renderPage } from "./pdfjs-doc";
import { DIFF_THRESHOLD, diffScale } from "./pixel-diff";
import { diffInWorker } from "./pixel-diff-client";

const OVERLAY_CACHE = 8;

export interface PageDiff {
  /** Raster size in pixels at `scale`: the larger of the two pages. */
  width: number;
  height: number;
  /** Raster pixels per page point (diffScale). */
  scale: number;
  changed: number;
  overlay: Uint8ClampedArray;
}

function offscreen(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  // The pixels are read back, so keep the canvas on the CPU.
  canvas.getContext("2d", { willReadFrequently: true });
  return canvas;
}

async function raster(page: PDFPageProxy, scale: number): Promise<HTMLCanvasElement> {
  const canvas = offscreen();
  await renderPage(page, { scale, canvas, devicePixelRatio: 1 });
  return canvas;
}

/** The canvas's pixels on a white canvas of the shared size, top-left aligned. */
function pixelsOn(canvas: HTMLCanvasElement, width: number, height: number): Uint8ClampedArray {
  const target = offscreen();
  target.width = width;
  target.height = height;
  const ctx = target.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(canvas, 0, 0);
  const data = ctx.getImageData(0, 0, width, height).data;
  target.width = 0;
  target.height = 0;
  return data;
}

interface RasterPair {
  pa: Uint8ClampedArray;
  pb: Uint8ClampedArray;
  width: number;
  height: number;
  scale: number;
}

/** Both pages at one shared scale, on white rasters of the same size. */
async function rasterPair(a: PDFPageProxy, b: PDFPageProxy): Promise<RasterPair> {
  const scale = diffScale([a.getViewport({ scale: 1 }), b.getViewport({ scale: 1 })]);
  const [ca, cb] = await Promise.all([raster(a, scale), raster(b, scale)]);
  const width = Math.max(ca.width, cb.width);
  const height = Math.max(ca.height, cb.height);
  const pa = pixelsOn(ca, width, height);
  const pb = pixelsOn(cb, width, height);
  for (const canvas of [ca, cb]) {
    canvas.width = 0;
    canvas.height = 0;
  }
  return { pa, pb, width, height, scale };
}

/**
 * Pixel diffs of page pairs. Renders run one at a time (a 500-page document
 * must not hold hundreds of canvases), the comparison itself runs in a worker,
 * and the last few overlays are kept for the pages on screen.
 */
export class PageDiffer {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly overlays = new Map<number, PageDiff>();
  private closed = false;

  constructor(
    private readonly a: PDFDocumentProxy,
    private readonly b: PDFDocumentProxy,
  ) {}

  close(): void {
    this.closed = true;
    this.overlays.clear();
  }

  /** Diff page `index` (0-based) of both documents; cached while it is among the latest few. */
  compute(index: number): Promise<PageDiff> {
    const cached = this.overlays.get(index);
    if (cached) return Promise.resolve(cached);
    const run = this.chain.then(() => this.diff(index));
    this.chain = run.catch(() => {});
    return run;
  }

  private async diff(index: number): Promise<PageDiff> {
    const cached = this.overlays.get(index);
    if (cached) return cached;
    if (this.closed) throw new DOMException("Aborted", "AbortError");
    const pages = await Promise.all([this.a.getPage(index + 1), this.b.getPage(index + 1)]);
    let pair: RasterPair;
    try {
      pair = await rasterPair(pages[0], pages[1]);
    } finally {
      for (const page of pages) page.cleanup();
    }
    const { pa, pb, width, height, scale } = pair;
    const { overlay, changed } = await diffInWorker(pa, pb, DIFF_THRESHOLD);
    const result = { width, height, scale, changed, overlay };
    if (this.closed) return result;
    this.overlays.set(index, result);
    if (this.overlays.size > OVERLAY_CACHE) {
      const oldest = this.overlays.keys().next().value;
      if (oldest !== undefined) this.overlays.delete(oldest);
    }
    return result;
  }
}
