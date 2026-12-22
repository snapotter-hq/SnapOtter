import { diffPixels } from "./pixel-diff.js";

export interface DiffRequest {
  id: number;
  a: ArrayBuffer;
  b: ArrayBuffer;
  threshold: number;
}

export interface DiffResponse {
  id: number;
  overlay?: ArrayBuffer;
  changed?: number;
  error?: string;
}

self.onmessage = (event: MessageEvent<DiffRequest>) => {
  const { id, a, b, threshold } = event.data;
  try {
    const result = diffPixels(new Uint8ClampedArray(a), new Uint8ClampedArray(b), threshold);
    const response: DiffResponse = {
      id,
      overlay: result.overlay.buffer as ArrayBuffer,
      changed: result.changed,
    };
    self.postMessage(response, { transfer: [result.overlay.buffer as ArrayBuffer] });
  } catch (err) {
    const response: DiffResponse = { id, error: err instanceof Error ? err.message : String(err) };
    self.postMessage(response);
  }
};
