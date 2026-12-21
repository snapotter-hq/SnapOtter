import * as pdfjs from "pdfjs-dist";
import { pdfDocumentOptions } from "@/lib/pdfjs-options";
import { PdfEditorError } from "./api";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).href;

export const MAX_CANVAS_PIXELS = 16_777_216;
export const LOW_MEMORY_CANVAS_PIXELS = 8_388_608;
export const THUMBNAIL_WIDTH = 160;

/**
 * The canvas pixel budget. Phones with 4 GB of RAM or less (deviceMemory is
 * Chromium only; absent elsewhere) get half, since a full-size canvas plus
 * the text layer and a second page in flight is what gets the tab killed.
 */
export function maxCanvasPixels(
  deviceMemory: number | undefined = (navigator as { deviceMemory?: number }).deviceMemory,
): number {
  return deviceMemory !== undefined && deviceMemory <= 4
    ? LOW_MEMORY_CANVAS_PIXELS
    : MAX_CANVAS_PIXELS;
}

/**
 * Backing-store pixels per CSS pixel: the screen ratio, lowered so the canvas
 * stays inside the budget. Unlike a floor at 1, this goes below 1 for a huge
 * page: the canvas is CSS-scaled up and looks soft rather than failing.
 */
export function renderRatio(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxPixels: number = maxCanvasPixels(),
): number {
  const area = cssWidth * cssHeight;
  if (area <= 0) return Math.max(devicePixelRatio, 1);
  return Math.min(Math.max(devicePixelRatio, 1), Math.sqrt(maxPixels / area));
}

export function loadFailureCode(reason: number): "PASSWORD_REQUIRED" | "WRONG_PASSWORD" {
  return reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD
    ? "WRONG_PASSWORD"
    : "PASSWORD_REQUIRED";
}

/**
 * Open a PDF from bytes. The buffer is transferred to the pdf.js worker, so
 * the caller must not use `data` afterwards. A missing or wrong password
 * rejects with a PdfEditorError carrying PASSWORD_REQUIRED or WRONG_PASSWORD
 * (400), the same codes the session route uses.
 */
export async function loadPdf(
  data: Uint8Array,
  options: { password?: string } = {},
): Promise<pdfjs.PDFDocumentProxy> {
  const task = pdfjs.getDocument({
    data,
    ...(options.password ? { password: options.password } : {}),
    ...pdfDocumentOptions(),
  });
  const passwordFailure = new Promise<never>((_, reject) => {
    task.onPassword = (_update: unknown, reason: number) => {
      reject(new PdfEditorError(loadFailureCode(reason), 400));
    };
  });
  try {
    return await Promise.race([task.promise, passwordFailure]);
  } catch (err) {
    void task.destroy().catch(() => {});
    if (err instanceof pdfjs.PasswordException) {
      throw new PdfEditorError(loadFailureCode(err.code), 400);
    }
    throw err;
  }
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function isRenderCancelled(err: unknown): boolean {
  return err instanceof pdfjs.RenderingCancelledException;
}

export interface RenderedPage {
  /** CSS-pixel size of the canvas as laid out. */
  cssWidth: number;
  cssHeight: number;
  /** Viewport at the requested scale, in CSS pixels. Use it for overlays and the text layer. */
  viewport: pdfjs.PageViewport;
  /** Backing pixels per CSS pixel actually used. */
  ratio: number;
}

export interface RenderPageOptions {
  scale: number;
  /** Absolute display rotation in degrees; defaults to the page's own. */
  rotation?: number;
  canvas: HTMLCanvasElement;
  signal?: AbortSignal;
  devicePixelRatio?: number;
  maxPixels?: number;
}

/**
 * Draw a page into `canvas` with page annotations off: the editor draws
 * annotations itself, and pdf.js would paint them under its own copies.
 * Aborting cancels the pdf.js render task and rejects with an AbortError.
 */
export async function renderPage(
  page: pdfjs.PDFPageProxy,
  options: RenderPageOptions,
): Promise<RenderedPage> {
  const { scale, rotation, canvas, signal } = options;
  if (signal?.aborted) throw abortError();
  const viewport = page.getViewport({ scale, ...(rotation !== undefined ? { rotation } : {}) });
  const ratio = renderRatio(
    viewport.width,
    viewport.height,
    options.devicePixelRatio ?? window.devicePixelRatio ?? 1,
    options.maxPixels ?? maxCanvasPixels(),
  );
  canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
  canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const task = page.render({
    canvas,
    viewport,
    annotationMode: pdfjs.AnnotationMode.DISABLE,
    transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
  });
  const onAbort = () => task.cancel();
  signal?.addEventListener("abort", onAbort);
  try {
    await task.promise;
  } catch (err) {
    if (isRenderCancelled(err) || signal?.aborted) throw abortError();
    throw err;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  return { cssWidth: viewport.width, cssHeight: viewport.height, viewport, ratio };
}

export interface PageTextLayer {
  /** Resolves when the text runs are in the container. */
  done: Promise<void>;
  /** Re-lay the runs for a new viewport without re-reading the text. */
  update(viewport: pdfjs.PageViewport): void;
  cancel(): void;
}

/**
 * Build pdf.js's transparent text layer (selectable runs) in `container`. The
 * container needs the `.textLayer` styles from pdfjs-dist/web/pdf_viewer.css.
 */
export function createTextLayer(
  page: pdfjs.PDFPageProxy,
  container: HTMLElement,
  viewport: pdfjs.PageViewport,
): PageTextLayer {
  container.classList.add("textLayer");
  container.style.setProperty("--total-scale-factor", String(viewport.scale));
  const layer = new pdfjs.TextLayer({
    textContentSource: page.streamTextContent(),
    container,
    viewport,
  });
  const done = layer.render().then(() => {});
  return {
    done,
    update(next) {
      container.style.setProperty("--total-scale-factor", String(next.scale));
      layer.update({ viewport: next });
    },
    cancel() {
      layer.cancel();
    },
  };
}

export interface Thumbnail {
  dataUrl: string;
  width: number;
  height: number;
}

/** A 160 px wide JPEG of the page; `rotation` is the absolute display rotation. */
export async function renderThumbnail(
  page: pdfjs.PDFPageProxy,
  options: { rotation?: number; width?: number; signal?: AbortSignal } = {},
): Promise<Thumbnail> {
  const width = options.width ?? THUMBNAIL_WIDTH;
  const rotation = options.rotation;
  const base = page.getViewport({ scale: 1, ...(rotation !== undefined ? { rotation } : {}) });
  const canvas = document.createElement("canvas");
  const rendered = await renderPage(page, {
    scale: width / base.width,
    rotation,
    canvas,
    signal: options.signal,
    devicePixelRatio: 1,
  });
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.8),
    width: Math.round(rendered.cssWidth),
    height: Math.round(rendered.cssHeight),
  };
}

/** Free a page's decoded resources once it scrolls out of view. */
export function releasePage(page: pdfjs.PDFPageProxy): void {
  page.cleanup();
}
