import { applyMatrix, type EditObject, type Point, type Rect } from "@snapotter/shared";
import type { DragEvent as ReactDragEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { currentTranslations } from "@/lib/current-translations";
import { uploadEditorAsset } from "@/lib/pdf-editor/assets";
import { newId } from "@/lib/pdf-editor/ids";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import { placePicture } from "@/lib/pdf-editor/placement";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { PageGeometry } from "./page-geometry-context";

/*
 * Putting pictures on a page: from the file picker, a paste, a drop, and (for
 * Task 7.3) a drawn signature. The server embeds PNG, JPEG and WebP as they
 * are; anything else the browser can decode goes up as PNG, and SVG is
 * rasterized at twice its placed size so it stays sharp when printed.
 */

export type ImageRole = "image" | "signature" | "initials";

const PASSTHROUGH_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
/** Longest side of a rasterized SVG, in pixels. */
const MAX_RASTER_SIDE = 4096;
const SVG_SCALE = 2;
/** Offset between several pictures dropped at once, in points. */
const STACK_OFFSET = 12;

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/bmp";

function isSvg(blob: Blob): boolean {
  return blob.type === "image/svg+xml" || (blob instanceof File && /\.svg$/i.test(blob.name));
}

export function isPlaceableImage(file: Blob): boolean {
  return file.type.startsWith("image/") || isSvg(file);
}

export async function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // The decoded bitmap stays usable for drawing after the URL is revoked.
    URL.revokeObjectURL(url);
  }
}

async function toPng(img: HTMLImageElement, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, MAX_RASTER_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d canvas");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("canvas export failed");
  return blob;
}

function baseName(blob: Blob): string {
  const name = blob instanceof File && blob.name ? blob.name : "image";
  return name.replace(/\.[^.]+$/, "");
}

/** Natural size of a picture in pixels, read as points (1 px = 1 pt). */
export function naturalSize(img: HTMLImageElement): { width: number; height: number } {
  return { width: img.naturalWidth || 300, height: img.naturalHeight || 150 };
}

/**
 * The bytes to upload for a picture shown `placed` points big: as is for the
 * formats the server embeds, PNG otherwise.
 */
export async function uploadableImage(
  blob: Blob,
  img: HTMLImageElement,
  placed: { width: number; height: number },
): Promise<File> {
  if (isSvg(blob)) {
    const png = await toPng(img, placed.width * SVG_SCALE, placed.height * SVG_SCALE);
    return new File([png], `${baseName(blob)}.png`, { type: "image/png" });
  }
  if (PASSTHROUGH_TYPES.has(blob.type)) {
    return blob instanceof File ? blob : new File([blob], "image", { type: blob.type });
  }
  const size = naturalSize(img);
  const png = await toPng(img, size.width, size.height);
  return new File([png], `${baseName(blob)}.png`, { type: "image/png" });
}

/** A page's box in U-space, from the page view when shown, else from its size. */
export function pageBox(pageId: string): Rect | null {
  const state = usePdfEditorStore.getState();
  const shown = state.pageBounds.get(pageId);
  if (shown) return shown;
  const ref = state.doc.pages.find((page) => page.id === pageId);
  if (!ref) return null;
  if (ref.kind !== "source") return { x0: 0, y0: 0, x1: ref.width, y1: ref.height };
  const inspected = inspectForRef(ref, state.inspect.pages);
  return inspected?.rect ?? { x0: 0, y0: 0, x1: 612, y1: 792 };
}

function rectCenterOf(r: Rect): Point {
  return { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
}

function failed(err: unknown) {
  const t = currentTranslations();
  const message = err instanceof ApiError ? err.message : t.pdfEditor.image.unreadable;
  toast.error(message, { id: "pdf-editor-image-failed" });
}

/**
 * Place a picture on a page: centred on `point` (the page centre when null),
 * fit within half the page (and `options.max`), or inside `options.target`
 * (a signature field or a dragged box),
 * upright for the page's rotation. Uploads it as a session asset and adds an
 * `image` object with `role`, selected. Resolves to the new object's id, or
 * null when it could not be read or uploaded (the user is told).
 */
export async function placeImageObject(
  pageId: string,
  point: Point | null,
  blob: Blob,
  role: ImageRole = "image",
  options: { target?: Rect; offset?: number; max?: { width: number; height: number } } = {},
): Promise<string | null> {
  const start = usePdfEditorStore.getState();
  const session = start.session;
  const pageRef = start.doc.pages.find((page) => page.id === pageId);
  const page = pageBox(pageId);
  if (!session || !pageRef || !page) return null;
  try {
    const img = await decodeImage(blob);
    const center = point ?? rectCenterOf(page);
    const shift = options.offset ?? 0;
    const placed = placePicture(
      naturalSize(img),
      { x: center.x + shift, y: center.y + shift },
      page,
      pageRef.rotate,
      options.target ? { target: options.target } : options.max ? { max: options.max } : {},
    );
    const file = await uploadableImage(blob, img, {
      width: placed.rect.x1 - placed.rect.x0,
      height: placed.rect.y1 - placed.rect.y0,
    });
    const { assetId } = await uploadEditorAsset(session.id, file, "image");
    const store = usePdfEditorStore.getState();
    // The document may have changed while the upload ran; the page must still be there.
    if (store.session?.id !== session.id || !store.doc.pages.some((p) => p.id === pageId)) {
      return null;
    }
    const object: EditObject = {
      id: newId(),
      pageId,
      type: "image",
      rect: placed.rect,
      rotation: placed.rotation,
      assetId,
      opacity: 1,
      crop: null,
      role,
    };
    if (store.tool !== "select") store.setTool("select");
    store.addObject(object, { select: true });
    return object.id;
  } catch (err) {
    failed(err);
    return null;
  }
}

/** Swap an image's picture for another file, keeping its box. */
export async function replaceImageObject(objectId: string, blob: Blob): Promise<boolean> {
  const state = usePdfEditorStore.getState();
  const object = state.doc.objects.find((o) => o.id === objectId);
  if (!state.session || object?.type !== "image") return false;
  try {
    const img = await decodeImage(blob);
    const file = await uploadableImage(blob, img, {
      width: object.rect.x1 - object.rect.x0,
      height: object.rect.y1 - object.rect.y0,
    });
    const { assetId } = await uploadEditorAsset(state.session.id, file, "image");
    usePdfEditorStore.getState().updateObject(objectId, { assetId, crop: null });
    return true;
  } catch (err) {
    failed(err);
    return false;
  }
}

/** Pictures among dropped or pasted files, in order. */
export function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const files: File[] = [];
  for (const entry of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const file = entry instanceof File ? entry : entry.kind === "file" ? entry.getAsFile() : null;
    if (file && isPlaceableImage(file)) files.push(file);
  }
  return files;
}

/** Place several files, the first at `point`, the rest stepped down and right. */
export async function placeImageFiles(pageId: string, point: Point | null, files: File[]) {
  for (const [i, file] of files.entries()) {
    await placeImageObject(pageId, point, file, "image", { offset: i * STACK_OFFSET });
  }
}

function hasFiles(event: ReactDragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/** Drag-and-drop of picture files onto a page: placed where they are dropped. */
export function imageDropHandlers(geometry: PageGeometry) {
  return {
    onDragOver: (event: ReactDragEvent<HTMLElement>) => {
      if (!hasFiles(event) || !usePdfEditorStore.getState().session) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop: (event: ReactDragEvent<HTMLElement>) => {
      const files = imageFiles(event.dataTransfer?.files);
      if (files.length === 0) return;
      event.preventDefault();
      // Do not let the drop reach the editor's open-a-PDF handlers.
      event.stopPropagation();
      const box = event.currentTarget.getBoundingClientRect();
      const point = applyMatrix(geometry.viewportToU, {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
      void placeImageFiles(geometry.pageId, point, files);
    },
  };
}

export interface ImagePickRequest {
  pageId: string;
  point: Point | null;
  target?: Rect;
  /** Replace this image's picture instead of placing a new one. */
  replaceId?: string;
}

let pickerInput: HTMLInputElement | null = null;
let pending: ImagePickRequest | null = null;

/** The shell's hidden file input registers itself here. */
export function registerImagePicker(input: HTMLInputElement | null): void {
  pickerInput = input;
}

/** Open the file picker for one placement (call it from a user gesture). */
export function openImagePicker(request: ImagePickRequest): void {
  pending = request;
  if (!pickerInput) return;
  pickerInput.value = "";
  pickerInput.click();
}

/** Files chosen in the picker: the pending request, or the current page's centre. */
export function takePickedFiles(files: File[]): void {
  const request = pending;
  pending = null;
  const images = files.filter(isPlaceableImage);
  if (images.length === 0) return;
  if (request?.replaceId) {
    void replaceImageObject(request.replaceId, images[0]);
    return;
  }
  const state = usePdfEditorStore.getState();
  const pageId = request?.pageId ?? state.doc.pages[state.currentPage]?.id;
  if (!pageId) return;
  if (request?.target) {
    void placeImageObject(pageId, null, images[0], "image", { target: request.target });
    return;
  }
  void placeImageFiles(pageId, request?.point ?? null, images);
}
