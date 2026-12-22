import { DIFF_THRESHOLD, diffPixels, type PixelDiff } from "./pixel-diff";
import type { DiffRequest, DiffResponse } from "./pixel-diff.worker";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (diff: PixelDiff) => void; reject: (err: Error) => void }
>();

function failAll(err: Error): void {
  for (const entry of pending.values()) entry.reject(err);
  pending.clear();
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined") return null;
  try {
    const created = new Worker(new URL("./pixel-diff.worker.ts", import.meta.url), {
      type: "module",
    });
    created.onmessage = (event: MessageEvent<DiffResponse>) => {
      const { id, overlay, changed, error } = event.data;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (error || !overlay) entry.reject(new Error(error ?? "Pixel diff failed"));
      else entry.resolve({ overlay: new Uint8ClampedArray(overlay), changed: changed ?? 0 });
    };
    created.onerror = () => {
      failAll(new Error("Pixel diff worker failed"));
      created.terminate();
      if (worker === created) worker = null;
    };
    worker = created;
    return created;
  } catch {
    return null;
  }
}

/**
 * Diff two same-sized RGBA rasters off the main thread. The buffers are
 * transferred, so the caller must not read `a` or `b` afterwards. Where
 * workers are unavailable the diff runs inline.
 */
export function diffInWorker(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  threshold: number = DIFF_THRESHOLD,
): Promise<PixelDiff> {
  const target = ensureWorker();
  if (!target) return Promise.resolve(diffPixels(a, b, threshold));
  const id = nextId++;
  return new Promise<PixelDiff>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const request: DiffRequest = {
      id,
      a: a.buffer as ArrayBuffer,
      b: b.buffer as ArrayBuffer,
      threshold,
    };
    target.postMessage(request, [request.a, request.b]);
  });
}

export function disposeDiffWorker(): void {
  failAll(new Error("Pixel diff worker closed"));
  worker?.terminate();
  worker = null;
}
