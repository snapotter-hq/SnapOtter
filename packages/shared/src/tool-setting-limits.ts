import { MAX_RESIZE_OUTPUT_DIMENSION } from "./constants.js";

/**
 * Per-tool settings maxima that were stricter than the engine or the host (#4406).
 *
 * Several routes hard-coded a ceiling far below what Sharp, Chromium, or the
 * host can process, so a self-hosted install refused values its own worker
 * handled. Each entry now sits at the ceiling the setting derives from:
 *
 * - Pixel dimensions use the shared image ceiling
 *   (`MAX_RESIZE_OUTPUT_DIMENSION`), the same one the resize-style tools use.
 *   The API still checks the output's width x height against
 *   `MAX_RESIZE_OUTPUT_PIXELS` before the worker allocates it.
 * - The unsharp amount is `m1`/`m2` x 100, and Sharp documents those as
 *   0..1,000,000, so the amount can reach 100,000,000.
 * - QR text uses the Version 40 numeric-mode capacity of 7,089 characters.
 *   That is the densest mode; the encoder still rejects text over the lower
 *   byte capacity for the chosen error-correction level with a message that
 *   names that capacity.
 *
 * Settings with no engine limit (overlay text, barcode text) have no entry:
 * `MAX_SETTINGS_PAYLOAD_KB` is the real bound on the settings payload, and the
 * barcode encoder already rejects text its symbology cannot hold. The
 * html-to-image viewport stays at its own ceiling because one oversized
 * capture can exhaust the shared screenshot browser; see the route.
 */
export const TOOL_SETTING_LIMITS = {
  "circle-crop": { outputSize: MAX_RESIZE_OUTPUT_DIMENSION },
  border: { borderWidth: MAX_RESIZE_OUTPUT_DIMENSION },
  "watermark-text": { fontSize: MAX_RESIZE_OUTPUT_DIMENSION },
  "lqip-placeholder": { width: MAX_RESIZE_OUTPUT_DIMENSION },
  sharpening: { amount: 100_000_000 },
  // The QR route has always accepted sizes up to 10,000; the panel stopped at
  // 2,000. Both now read this entry (#5766).
  "qr-generate": { textLength: 7089, size: 10_000 },
} as const;
