// apps/web/src/components/editor/stage-capture.ts
import type Konva from "konva";
import { toast } from "sonner";
import { useEditorStore } from "@/stores/editor-store";

/**
 * Capture the editor document as a flat HTMLCanvasElement at document-pixel
 * resolution, independent of the current zoom/pan.
 *
 * The Stage carries the editor's zoom/pan as a transform (scaleX/scaleY/x/y).
 * `stage.toCanvas()` bakes that transform into its output, so the naive
 * `stage.toCanvas({ x: 0, y: 0, width, height })` returns the *viewport* (the
 * document scaled and offset by the current zoom/pan, clipped to the on-screen
 * stage size) instead of the document in its own coordinate space (issue
 * #259). Every pixel tool (fill, magic wand, clone stamp, eyedropper,
 * dodge/burn, blur/sharpen/smudge) and the exporter need the document pixels,
 * so we temporarily normalize the stage to the document size with an identity
 * transform, render, capture, then restore.
 *
 * The selection transformer is hidden for the same reason (issue #6102): it is
 * a child of the object layer, so without this an export with a selected object
 * bakes the orange handles into the file and the pixel tools sample them.
 *
 * This runs synchronously inside the calling event handler, so the browser
 * never paints the intermediate (resized) state; there is no visible flicker.
 * The stage is always restored, even if the capture throws.
 */
function captureStageWithHidden(
  stage: Konva.Stage,
  width: number,
  height: number,
  pixelRatio: number,
  hiddenSelectors: readonly string[],
): HTMLCanvasElement {
  const prev = {
    width: stage.width(),
    height: stage.height(),
    scaleX: stage.scaleX(),
    scaleY: stage.scaleY(),
    x: stage.x(),
    y: stage.y(),
  };
  const hiddenEntries = hiddenSelectors.flatMap((selector) =>
    stage.find(selector).map((node) => ({ node, visible: node.visible() })),
  );
  try {
    for (const entry of hiddenEntries) {
      entry.node.visible(false);
    }
    stage.size({ width, height });
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    stage.draw();
    return stage.toCanvas({ pixelRatio, x: 0, y: 0, width, height });
  } finally {
    for (const entry of hiddenEntries) {
      entry.node.visible(entry.visible);
    }
    stage.size({ width: prev.width, height: prev.height });
    stage.scale({ x: prev.scaleX, y: prev.scaleY });
    stage.position({ x: prev.x, y: prev.y });
    stage.draw();
  }
}

export function captureDocumentCanvas(
  stage: Konva.Stage,
  width: number,
  height: number,
  pixelRatio = 1,
): HTMLCanvasElement {
  return captureStageWithHidden(stage, width, height, pixelRatio, [".editor-transformer"]);
}

/**
 * Capture only user-drawn annotations on a transparent canvas at document
 * resolution by hiding the source image, selection transformer, and grid.
 */
export function captureAnnotationsOverlayCanvas(
  stage: Konva.Stage,
  width: number,
  height: number,
  pixelRatio = 1,
): HTMLCanvasElement {
  return captureStageWithHidden(stage, width, height, pixelRatio, [
    ".editor-transformer",
    ".editor-source-image",
    ".editor-grid-layer",
  ]);
}

/** Why a pixel tool couldn't read the document. */
export type CaptureFailure = "no-context" | "tainted";

export type DocumentContext =
  | { ok: true; ctx: CanvasRenderingContext2D }
  | { ok: false; reason: CaptureFailure };

/** The user-facing text for each way a capture can fail (`editor.ui.captureFailure`). */
export interface CaptureFailureMessages {
  noCanvasMemory: string;
  crossOriginBlocked: string;
}

/**
 * Tell the user why a pixel tool did nothing, instead of leaving the click silent.
 * The fixed ids keep ten clone-stamp dabs from queuing ten identical toasts.
 */
export function reportCaptureFailure(
  reason: CaptureFailure,
  messages: CaptureFailureMessages,
): void {
  if (reason === "tainted") {
    toast.error(messages.crossOriginBlocked, { id: "editor-capture-tainted" });
  } else {
    toast.error(messages.noCanvasMemory, { id: "editor-capture-no-context" });
  }
}

// Past the browser's canvas limits, Chromium and WebKit still return a context.
// It draws nothing and reads back zeros, so the only way to tell is to write a
// pixel and read it back. The pixel is put back afterwards; the canvas is the
// throwaway capture, and an opaque or fully transparent pixel survives the trip
// exactly.
function canvasIsDead(ctx: CanvasRenderingContext2D): boolean {
  const original = ctx.getImageData(0, 0, 1, 1);
  const probe = ctx.createImageData(1, 1);
  probe.data.set([255, 0, 255, 255]);
  ctx.putImageData(probe, 0, 0);
  const alpha = ctx.getImageData(0, 0, 1, 1).data[3];
  ctx.putImageData(original, 0, 0);
  return alpha !== 255;
}

/**
 * Whether a captured canvas has pixels behind it. Past the browser's limit the capture
 * still comes back and draws nothing (see canvasIsDead), so anything drawn from it is
 * blank rather than failing. A tainted capture throws SecurityError here, like any read.
 */
export function captureHasPixels(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext("2d");
  return ctx !== null && !canvasIsDead(ctx);
}

// What a browser throws when a canvas is too big to read back: RangeError from the
// pixel buffer in Chromium, IndexSizeError for an empty source, InvalidStateError
// from WebKit (a live canvas whose buffer can't be allocated) and from Firefox past
// its limit ("Canvas exceeds max size"), and in Firefox an exception that is not an
// Error at all, with the code in `name` and an empty message (NS_ERROR_FAILURE from
// the probe, NS_ERROR_OUT_OF_MEMORY from a full read). Anything else is a bug and is
// left to propagate.
function isCanvasSizeError(err: unknown): boolean {
  if (err instanceof RangeError) return true;
  if (err instanceof DOMException) {
    return err.name === "IndexSizeError" || err.name === "InvalidStateError";
  }
  const name = (err as { name?: unknown } | null)?.name;
  if (name === "NS_ERROR_FAILURE" || name === "NS_ERROR_OUT_OF_MEMORY") return true;
  return err instanceof Error && err.message.includes("NS_ERROR_FAILURE");
}

export type DocumentPixels =
  | { ok: true; imageData: ImageData }
  | { ok: false; reason: CaptureFailure };

/**
 * Read the whole captured document, or say why not. captureDocumentContext only
 * probes one pixel, so a canvas the browser backed but can't read back at full
 * size (a RangeError, or NS_ERROR_FAILURE in Firefox) passes it and fails here.
 * That is a size failure like any other: `no-context`. Anything else propagates.
 */
export function readDocumentPixels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): DocumentPixels {
  try {
    return { ok: true, imageData: ctx.getImageData(0, 0, width, height) };
  } catch (err) {
    if (isCanvasSizeError(err)) return { ok: false, reason: "no-context" };
    throw err;
  }
}

/**
 * Why a failed read or encode of a captured canvas happened, or null when it is
 * not a failure the user can act on (a bug, left to propagate). A tainted canvas
 * throws SecurityError on read; one the browser cannot back throws a size error.
 */
export function classifyCaptureError(err: unknown): CaptureFailure | null {
  if (err instanceof DOMException && err.name === "SecurityError") return "tainted";
  if (isCanvasSizeError(err)) return "no-context";
  return null;
}

/**
 * The stroke canvas as a data URL, or null when it's past the browser's limit:
 * Chromium and WebKit answer "data:," there instead of throwing, and that string
 * would become an object's `src` that never renders (#2141).
 */
export function strokeToDataUrl(canvas: HTMLCanvasElement): string | null {
  try {
    const url = canvas.toDataURL();
    return url === "data:," ? null : url;
  } catch (err) {
    if (isCanvasSizeError(err)) return null;
    throw err;
  }
}

/**
 * End a brush stroke: swap the object's live canvas for its encoded PNG. When the
 * canvas can't be encoded the object would render nothing, so it is removed and the
 * user told. Returns whether the stroke was kept.
 */
export function finishStroke(
  objectId: string,
  canvas: HTMLCanvasElement,
  messages: CaptureFailureMessages,
): void {
  const dataUrl = strokeToDataUrl(canvas);
  const { updateObject, removeObjects } = useEditorStore.getState();
  if (!dataUrl) {
    // The object still points at the live stroke canvas. Cut that loose first:
    // the delete is an undo step, and undoing it must not bring back a stroke
    // that never saved, nor keep the canvas that couldn't be encoded alive.
    updateObject(objectId, { image: undefined } as unknown as Record<string, unknown>);
    removeObjects([objectId]);
    reportCaptureFailure("no-context", messages);
    return;
  }
  updateObject(objectId, { src: dataUrl, image: undefined } as unknown as Record<string, unknown>);
}

/**
 * Capture the document and hand back a 2D context whose pixels the caller may
 * read, or say why not. The pixel tools used to bail out of the mouse handler on a
 * null context and let a tainted canvas's SecurityError escape it, so a click did
 * nothing and nobody was told (issue #1040).
 *
 * `no-context` is the browser unable to back a document-sized canvas: a null
 * context, a context that draws nothing (see canvasIsDead), or a read that fails
 * on size. `tainted` is a cross-origin image loaded without CORS: drawing it is
 * allowed, reading it back throws, and the 1px read in canvasIsDead finds out.
 * Any other error is not ours to explain and propagates.
 */
export function captureDocumentContext(
  stage: Konva.Stage,
  width: number,
  height: number,
): DocumentContext {
  try {
    const ctx = captureDocumentCanvas(stage, width, height).getContext("2d");
    if (!ctx || canvasIsDead(ctx)) return { ok: false, reason: "no-context" };
    return { ok: true, ctx };
  } catch (err) {
    const reason = classifyCaptureError(err);
    if (reason) return { ok: false, reason };
    throw err;
  }
}
