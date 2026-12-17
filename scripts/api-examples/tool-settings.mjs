// Minimal settings objects for OpenAPI request examples.
//
// Most tools accept an empty settings object, because every field has a default
// or the settings are optional. The tools listed here reject `{}`: their schema
// needs at least one value, or a cross-field rule, before it parses. Each entry
// is the smallest object the tool's own Zod schema accepts, so the documented
// request is one the route answers instead of a 400.
//
// `tests/unit/api/openapi-tool-settings.test.ts` parses every entry against the
// registered schema, so a schema change that invalidates one of these fails the
// suite rather than shipping a broken example.

/** @type {Record<string, Record<string, unknown>>} */
export const TOOL_SETTINGS_EXAMPLES = {
  "annotate-pdf": {
    items: [
      {
        kind: "text",
        page: 0,
        x: 0.1,
        y: 0.1,
        w: 0.4,
        h: 0.06,
        text: "Reviewed",
        fontSize: 14,
        font: "helv",
        bold: false,
        color: "#000000",
      },
    ],
  },
  "audio-channels": { mode: "mono-to-stereo" },
  "content-aware-resize": { width: 800 },
  convert: { format: "png" },
  "convert-document": { format: "docx" },
  "convert-presentation": { format: "pptx" },
  "convert-spreadsheet": { format: "xlsx" },
  crop: { left: 0, top: 0, width: 100, height: 100 },
  "crop-video": { width: 640, height: 360 },
  "epub-convert": { format: "pdf" },
  "extract-pages": { range: "1-3" },
  "multi-tool-pdf": { items: [{ doc: 0, page: 1 }], pageCounts: [1] },
  "organize-pdf": { order: "1,2,3" },
  "protect-pdf": { userPassword: "change-me" },
  "redact-pdf": {
    terms: ["Confidential"],
    areas: [{ page: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.05 }],
    fill: "black",
  },
  "remove-pages": { pages: "1" },
  resize: { width: 800 },
  "resize-video": { preset: "720p" },
  "rotate-video": { transform: "cw90" },
  "split-pdf": { mode: "range", range: "1-2" },
  "text-overlay": { text: "Hello" },
  "trim-audio": { mode: "range", endS: 10 },
  "trim-video": { mode: "range", endS: 10 },
  "unlock-pdf": { password: "change-me" },
  "watermark-pdf": { text: "Confidential" },
  "watermark-text": { text: "Confidential" },
  "watermark-video": { text: "Confidential" },
};
