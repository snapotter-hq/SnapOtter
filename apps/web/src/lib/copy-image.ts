/**
 * Clipboard support for tool results. Text copy has an execCommand fallback;
 * images do not, so a result only offers Copy when the async Clipboard API is
 * actually present. Plain-http LAN installs have no `navigator.clipboard` at
 * all, and Firefox only recently shipped `ClipboardItem` (#5451).
 */

/** Raster formats `<img>` can decode, so a canvas can redraw them as PNG. */
const CONVERTIBLE_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "webp", "gif", "bmp", "avif"]);

/** Longest edge kept when a result has to be redrawn for the clipboard. */
export const MAX_CLIPBOARD_IMAGE_EDGE = 4096;

/** A source blob above this size is not decoded: the canvas copy would cost too much memory. */
export const MAX_CLIPBOARD_SOURCE_BYTES = 50 * 1024 * 1024;

export type ClipboardImageMode = "direct" | "convert" | null;

export interface ClipboardImageEnv {
  secureContext: boolean;
  clipboardWrite: boolean;
  clipboardItem: boolean;
}

export function detectClipboardImageEnv(): ClipboardImageEnv {
  const secureContext = typeof window !== "undefined" && window.isSecureContext === true;
  const clipboardWrite =
    typeof navigator !== "undefined" && typeof navigator.clipboard?.write === "function";
  return {
    secureContext,
    clipboardWrite,
    clipboardItem: typeof ClipboardItem !== "undefined",
  };
}

export function canCopyImagesToClipboard(
  env: ClipboardImageEnv = detectClipboardImageEnv(),
): boolean {
  return env.secureContext && env.clipboardWrite && env.clipboardItem;
}

function imageExtension(value: string): string {
  const trimmed = value.trim().toLowerCase().split(";")[0];
  const slash = trimmed.lastIndexOf("/");
  return (slash === -1 ? trimmed : trimmed.slice(slash + 1)).replace(/^\./, "");
}

/**
 * PNG goes straight to the clipboard because every implementation accepts it.
 * Other raster formats are redrawn through a canvas, which produces the PNG
 * browsers reliably paste. Anything else gets no button.
 */
export function clipboardImageMode(fileType: string): ClipboardImageMode {
  const extension = imageExtension(fileType);
  if (extension === "png") return "direct";
  return CONVERTIBLE_IMAGE_EXTENSIONS.has(extension) ? "convert" : null;
}

/** Keep the aspect ratio, scaling only when the longest edge is over the cap. */
export function fitWithinEdge(
  width: number,
  height: number,
  maxEdge = MAX_CLIPBOARD_IMAGE_EDGE,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release?: () => void;
}

async function decodeImage(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob instanceof Blob && blob.size > 0) {
        resolve(blob);
      } else {
        reject(new Error("Image conversion produced no PNG"));
      }
    }, "image/png");
  });
}

/** Redraw any decodable raster as a PNG, downscaling results over the edge cap. */
export async function toClipboardPngBlob(
  source: Blob,
  maxEdge = MAX_CLIPBOARD_IMAGE_EDGE,
): Promise<Blob> {
  if (source.size > MAX_CLIPBOARD_SOURCE_BYTES) {
    throw new Error("Result is too large to copy");
  }
  const image = await decodeImage(source);
  try {
    const { width, height } = fitWithinEdge(image.width, image.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    context.drawImage(image.source, 0, 0, width, height);
    return await canvasToPngBlob(canvas);
  } finally {
    image.release?.();
  }
}

/**
 * Fetch the result and prepare the blob for the clipboard. The returned
 * promise is handed straight to `copyImageToClipboard`, so the clipboard write
 * starts inside the click even though the fetch and any conversion finish
 * later (WebKit drops the gesture across an await, #1979).
 */
export function buildClipboardImageBlob(
  url: string,
  mode: Exclude<ClipboardImageMode, null>,
): Promise<Blob> {
  const source = fetch(url).then((response) => {
    if (!response.ok) throw new Error(`Result fetch failed: ${response.status}`);
    return response.blob();
  });
  return mode === "convert" ? source.then((blob) => toClipboardPngBlob(blob)) : source;
}
