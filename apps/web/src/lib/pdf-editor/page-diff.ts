import type { PDFDocumentProxy } from "pdfjs-dist";
import { renderPage } from "./pdfjs-doc";
import { DIFF_THRESHOLD } from "./pixel-diff";
import { diffInWorker } from "./pixel-diff-client";
import { CSS_UNITS } from "./viewport-math";

/** Both pages are rasterised at this scale (96 dpi) regardless of the view zoom. */
export const DIFF_SCALE = CSS_UNITS;

const OVERLAY_CACHE = 8;

export interface PageDiff {
  /** Raster size in pixels at DIFF_SCALE: the larger of the two pages. */
  width: number;
  height: number;
  changed: number;
  overlay: Uint8ClampedArray;
}

function offscreen(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  // The pixels are read back, so keep the canvas on the CPU.
  canvas.getContext("2d", { willReadFrequently: true });
  return canvas;
}

async function raster(proxy: PDFDocumentProxy, index: number): Promise<HTMLCanvasElement> {
  const page = await proxy.getPage(index + 1);
  const canvas = offscreen();
  try {
    await renderPage(page, { scale: DIFF_SCALE, canvas, devicePixelRatio: 1 });
  } finally {
    page.cleanup();
  }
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
    const [ca, cb] = await Promise.all([raster(this.a, index), raster(this.b, index)]);
    const width = Math.max(ca.width, cb.width);
    const height = Math.max(ca.height, cb.height);
    const pa = pixelsOn(ca, width, height);
    const pb = pixelsOn(cb, width, height);
    for (const canvas of [ca, cb]) {
      canvas.width = 0;
      canvas.height = 0;
    }
    const { overlay, changed } = await diffInWorker(pa, pb, DIFF_THRESHOLD);
    const result = { width, height, changed, overlay };
    if (this.closed) return result;
    this.overlays.set(index, result);
    if (this.overlays.size > OVERLAY_CACHE) {
      const oldest = this.overlays.keys().next().value;
      if (oldest !== undefined) this.overlays.delete(oldest);
    }
    return result;
  }
}
