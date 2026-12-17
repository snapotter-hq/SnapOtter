/**
 * Minimal valid settings per tool, used by the generated matrices
 * (format-matrix-generated, hostile-inputs) when posting to tool routes.
 *
 * Default is {} (most schemas make every field optional). Tools whose schema
 * rejects {} get an explicit minimal override here. The "defaults are valid"
 * test in format-matrix-generated.test.ts safeParses every entry against the
 * live schema, so a schema change that invalidates an entry fails at PR time
 * and names the tool.
 */
export const TOOL_SETTINGS_OVERRIDES: Record<string, unknown> = {
  resize: { width: 64 },
  crop: { left: 0, top: 0, width: 50, height: 50 },
  convert: { format: "png" },
  "watermark-text": { text: "Test" },
  "text-overlay": { text: "Test" },
  "passport-photo": { countryCode: "US" },
  "trim-video": { startS: 0, endS: 5 },
  "trim-audio": { startS: 0, endS: 5 },
  "split-audio": { mode: "parts", parts: 2 },
  "split-pdf": { mode: "range", range: "1" },
  "extract-pages": { range: "1" },
  "remove-pages": { pages: "2" },
  "organize-pdf": { order: "1-z" },
  "multi-tool-pdf": { items: [{ doc: 0, page: 1 }], pageCounts: [3] },
  "protect-pdf": { userPassword: "test123" },
  "unlock-pdf": { password: "test123" },
  "watermark-pdf": { text: "CONFIDENTIAL" },
  "redact-pdf": { terms: ["test"] },
  "annotate-pdf": {
    items: [{ kind: "rect", page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.1 }],
  },
  "crop-video": { width: 32, height: 32 },
  "rotate-video": { transform: "cw90" },
  "resize-video": { preset: "720p" },
  "watermark-video": { text: "CONFIDENTIAL" },
  "audio-channels": { mode: "mono-to-stereo" },
  "convert-document": { format: "odt" },
  "epub-convert": { format: "html" },
  "convert-presentation": { format: "odp" },
  "convert-spreadsheet": { format: "ods" },
  "content-aware-resize": { width: 50 },
  "ai-canvas-expand": { extendRight: 32 },
  // Generated matrices validate route/format contracts, not long-running OCR
  // execution. Request the optional tier so model-free test environments fail
  // cleanly at ingress instead of saturating their shared CPUs with Tesseract.
  ocr: { quality: "balanced" },
  "ocr-pdf": { quality: "balanced" },
};

/**
 * Extra fields merged over `defaultSettingsFor(toolId)` in the pairwise
 * settings matrix (`tests/integration/generated/settings-pairwise.test.ts`),
 * which calls `config.process` directly against the pipeline/batch schema.
 *
 * Kept separate from `TOOL_SETTINGS_OVERRIDES` so HTTP route matrices
 * (`format-matrix-generated`) continue to send Phase 1-valid defaults (#2978).
 */
export const PAIRWISE_SETTINGS_OVERRIDES: Record<string, Record<string, unknown>> = {
  // Colors the pairwise lane needs to reach the color and gradient background types (#2075, #2282).
  "remove-background": {
    backgroundColor: "#ffffff",
    gradientColor1: "#000000",
    gradientColor2: "#ffffff",
  },
  "remove-gif-background": {
    backgroundColor: "#ffffff",
    gradientColor1: "#000000",
    gradientColor2: "#ffffff",
  },
};

export function defaultSettingsFor(toolId: string): unknown {
  return TOOL_SETTINGS_OVERRIDES[toolId] ?? {};
}

export function pairwiseSettingsFor(toolId: string): Record<string, unknown> {
  return {
    ...(defaultSettingsFor(toolId) as Record<string, unknown>),
    ...PAIRWISE_SETTINGS_OVERRIDES[toolId],
  };
}
