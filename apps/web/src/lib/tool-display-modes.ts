/**
 * Pure display-mode map: toolId -> DisplayMode.
 *
 * This module intentionally has no React imports so that Playwright specs and
 * Node-side test generators can import it directly. It is the single source of
 * truth for display modes; tool-registry.tsx merges it into registry entries.
 */

import { BASE_CONFIG, COMPRESS_PRESETS, CONVERSION_PRESETS } from "@snapotter/shared";

export type DisplayMode =
  | "side-by-side"
  | "before-after"
  | "live-preview"
  | "no-comparison"
  | "interactive-crop"
  | "interactive-eraser"
  | "interactive-sign"
  | "standalone-editor"
  | "interactive-text"
  | "interactive-split"
  | "interactive-annotate"
  | "no-dropzone"
  | "custom-results"
  | "media-player"
  | "document";

export const TOOL_DISPLAY_MODES: Record<string, DisplayMode> = {
  // Essentials
  resize: "side-by-side",
  crop: "interactive-crop",
  "document-scanner": "side-by-side",
  rotate: "side-by-side",
  convert: "no-comparison",
  compress: "before-after",
  "signature-for-forms": "before-after",
  "strip-metadata": "no-comparison",
  "edit-metadata": "no-comparison",
  "image-dpi": "no-comparison",

  // Color adjustments
  "adjust-colors": "live-preview",
  sharpening: "before-after",

  // Watermark & overlay
  "watermark-text": "before-after",
  "watermark-image": "before-after",
  "text-overlay": "interactive-text",
  compose: "before-after",
  "meme-generator": "no-dropzone",
  annotate: "interactive-annotate",

  // Utilities
  info: "no-comparison",
  "alt-text": "no-comparison",
  compare: "before-after",
  "find-duplicates": "custom-results",
  "color-palette": "no-comparison",
  "qr-generate": "no-dropzone",
  "html-to-image": "no-dropzone",
  "barcode-read": "before-after",
  "barcode-generate": "no-dropzone",
  "aspect-ratio-calculator": "no-dropzone",
  "image-to-base64": "custom-results",

  // Layout & composition
  collage: "no-dropzone",
  stitch: "no-comparison",
  split: "interactive-split",
  "multi-photo-extract": "no-comparison",
  border: "live-preview",
  beautify: "live-preview",
  "circle-crop": "live-preview",
  "rounded-crop": "live-preview",
  duotone: "live-preview",
  "image-pad": "live-preview",
  pixelate: "live-preview",
  vignette: "live-preview",

  "gif-webp": "before-after",
  histogram: "no-comparison",
  "lqip-placeholder": "no-comparison",
  "sprite-sheet": "no-comparison",
  "mockup-generator": "no-comparison",

  // Format & conversion
  "svg-to-raster": "before-after",
  vectorize: "before-after",
  "gif-tools": "before-after",

  // Optimization extras
  "bulk-rename": "no-comparison",
  favicon: "before-after",
  "image-to-pdf": "no-comparison",
  "optimize-for-web": "before-after",
  "optimize-svg": "before-after",
  "pdf-to-image": "custom-results",

  // Adjustments extra
  "replace-color": "before-after",
  "color-blindness": "before-after",

  // AI tools
  "remove-background": "before-after",
  "remove-gif-background": "before-after",
  upscale: "before-after",
  ocr: "before-after",
  "blur-faces": "before-after",
  "enhance-faces": "before-after",
  "erase-object": "interactive-eraser",
  "remove-text-watermark": "before-after",
  "smart-crop": "before-after",
  "product-photo-finish": "before-after",
  "image-enhancement": "before-after",
  colorize: "before-after",
  "noise-removal": "before-after",
  "passport-photo": "custom-results",
  "red-eye-removal": "before-after",
  "restore-photo": "before-after",
  "transparency-fixer": "before-after",
  "content-aware-resize": "side-by-side",
  "ai-canvas-expand": "before-after",
  "ocr-pdf": "custom-results",
  "transcribe-audio": "no-comparison",
  "stem-separation": "no-comparison",
  "auto-subtitles": "media-player",
  "background-replace": "before-after",
  "blur-background": "before-after",

  // Video tools
  "convert-video": "media-player",
  "compress-video": "media-player",
  "trim-video": "media-player",
  "mute-video": "media-player",
  "video-to-gif": "media-player",
  "resize-video": "media-player",
  "crop-video": "media-player",
  "rotate-video": "media-player",
  "change-fps": "media-player",
  "interpolate-video": "media-player",
  "upscale-video": "media-player",
  "video-color": "media-player",
  "video-speed": "media-player",
  "reverse-video": "media-player",
  "video-loudnorm": "media-player",
  "aspect-pad": "media-player",
  "blur-pad": "media-player",
  "watermark-video": "media-player",
  "stabilize-video": "media-player",
  "gif-to-video": "media-player",
  "video-to-webp": "media-player",
  "video-to-avif": "media-player",
  "video-to-frames": "media-player",
  "merge-videos": "media-player",
  "replace-audio": "media-player",
  "burn-subtitles": "media-player",
  "embed-subtitles": "media-player",
  "extract-subtitles": "media-player",
  "convert-subtitles": "no-comparison",
  "images-to-video": "media-player",
  "video-metadata": "media-player",

  // Audio tools
  "audio-channels": "media-player",
  "audio-metadata": "media-player",
  "audio-speed": "media-player",
  "convert-audio": "media-player",
  "extract-audio": "media-player",
  "fade-audio": "media-player",
  "merge-audio": "media-player",
  "noise-reduction": "media-player",
  "normalize-audio": "media-player",
  "pitch-shift": "media-player",
  "reverse-audio": "media-player",
  "ringtone-maker": "media-player",
  "silence-removal": "media-player",
  "split-audio": "no-comparison",
  "trim-audio": "media-player",
  "volume-adjust": "media-player",
  "waveform-image": "no-comparison",
  "waveform-to-audio": "media-player",

  // PDF & Document tools
  "convert-document": "no-comparison",
  "convert-presentation": "no-comparison",
  "convert-spreadsheet": "no-comparison",
  "excel-to-pdf": "document",
  "merge-pdf": "document",
  "split-pdf": "no-comparison",
  "compress-pdf": "document",
  "rotate-pdf": "document",
  "word-to-pdf": "document",
  "extract-pages": "document",
  "remove-pages": "document",
  "organize-pdf": "document",
  "multi-tool-pdf": "document",
  "protect-pdf": "no-comparison",
  "unlock-pdf": "document",
  "unlock-office": "no-comparison",
  "repair-pdf": "document",
  "crop-pdf": "document",
  "resize-pdf-pages": "document",
  "nup-pdf": "document",
  "booklet-pdf": "document",
  "watermark-pdf": "document",
  "pdf-page-numbers": "document",
  "linearize-pdf": "no-comparison",
  "grayscale-pdf": "document",
  "pdfa-convert": "no-comparison",
  "flatten-pdf": "document",
  "fill-pdf-form": "document",
  "redact-pdf": "document",
  "annotate-pdf": "document",
  "edit-pdf": "standalone-editor",
  "sign-pdf": "interactive-sign",
  "pdf-to-excel": "no-comparison",
  "pdf-to-text": "no-comparison",
  "pdf-to-markdown": "no-comparison",
  "pdf-to-word": "no-comparison",
  "extract-pdf-images": "no-comparison",
  "pdf-metadata": "no-comparison",
  "powerpoint-to-pdf": "document",
  "html-to-pdf": "document",
  "markdown-to-docx": "no-comparison",
  "docx-to-markdown": "no-comparison",
  "markdown-to-html": "no-comparison",
  "markdown-to-pdf": "document",
  "epub-convert": "no-comparison",
  "to-epub": "no-comparison",

  // File tools
  "chart-maker": "no-comparison",
  "csv-excel": "no-comparison",
  "csv-json": "no-comparison",
  "csv-to-sql": "no-comparison",
  "json-xml": "no-comparison",
  "split-csv": "no-comparison",
  "merge-csvs": "no-comparison",
  "merge-text": "no-comparison",
  "yaml-json": "no-comparison",
  "xml-to-csv": "no-comparison",
  "convert-font": "no-comparison",
  "convert-case": "no-dropzone",
  "proportion-calculator": "no-dropzone",
  base64: "no-dropzone",
  "create-zip": "no-comparison",
  "extract-zip": "no-comparison",
};

// Each conversion preset mirrors the display mode of its base tool (e.g.
// jpg-to-png follows "convert"). Generated here so the presets never drift
// from the static map above. Every displayBase is one of the keys defined
// statically, so the lookup always resolves.
for (const preset of CONVERSION_PRESETS) {
  const baseMode = TOOL_DISPLAY_MODES[BASE_CONFIG[preset.base].displayBase];
  // The pdf-to-image base renders "custom-results" with a dedicated page-picker
  // UI backed by usePdfToImageStore. Presets use the shared
  // ConversionPresetSettings + generic download flow instead, which has no such
  // ResultsPanel, so they render as a plain converter (no-comparison) like the
  // sibling image-to-pdf / convert-spreadsheet presets.
  TOOL_DISPLAY_MODES[preset.id] = baseMode === "custom-results" ? "no-comparison" : baseMode;
}

for (const preset of COMPRESS_PRESETS) {
  // Image presets compare before/after like compress; PDF presets take
  // compress-pdf's document view.
  TOOL_DISPLAY_MODES[preset.id] =
    preset.base === "compress" ? "before-after" : TOOL_DISPLAY_MODES[preset.base];
}

/**
 * Tools whose selected files all post in ONE request as repeated "file" parts.
 * Consumed by use-tool-processor and ConversionPresetSettings; backend routes
 * declare maxInputs, or (image-to-pdf group) loop over every uploaded file
 * with no cap. Conversion presets built on a combining base are added below
 * from BASE_CONFIG so a future image-to-pdf-group preset can't drift out of
 * sync the way jpg-to-pdf did (issue #627): registerImageToPdfRoute never
 * registers into the createToolRoute/registerToolProcessFn registry that the
 * generic per-file /batch route depends on, so those tools 404 there.
 */
const multiFileTools = new Set<string>([
  "create-zip",
  "merge-audio",
  "merge-csvs",
  "merge-pdf",
  "merge-text",
  "multi-tool-pdf",
  "merge-videos",
  "replace-audio",
  "burn-subtitles",
  "embed-subtitles",
  "images-to-video",
  "sprite-sheet",
  "mockup-generator",
  "image-to-pdf",
]);
for (const preset of CONVERSION_PRESETS) {
  if (BASE_CONFIG[preset.base].group === "image-to-pdf") {
    multiFileTools.add(preset.id);
  }
}
export const MULTI_FILE_TOOLS: ReadonlySet<string> = multiFileTools;

/**
 * Multi-input tools where the ORDER of the files changes the result, so the
 * user can drag to reorder them (and reverse the order) before running. This
 * is the order-sensitive subset of multi-file tools: it adds the image tools
 * that self-submit their files (stitch, collage) and drops the mixed-modality
 * pairs (video+subtitle, video+audio) whose inputs are keyed by kind, not
 * position, so reordering them would be meaningless.
 */
const reorderableTools = new Set<string>([
  "merge-pdf",
  "merge-audio",
  "merge-videos",
  "merge-csvs",
  "merge-text",
  "images-to-video",
  "sprite-sheet",
  "stitch",
  "collage",
  "create-zip",
  "image-to-pdf",
]);
for (const preset of CONVERSION_PRESETS) {
  if (BASE_CONFIG[preset.base].group === "image-to-pdf") {
    reorderableTools.add(preset.id);
  }
}
export const REORDERABLE_TOOLS: ReadonlySet<string> = reorderableTools;

/**
 * Tools that manage their own document set inside a canvas editor (the
 * multi-tool plan references doc indexes the user builds visually; its
 * per-document strips live in the editor). The generic file-selection UI
 * (left file list with "+ Add more", the bottom file strip with reorder, the
 * N/M pager) is hidden for these: adding or reordering store files after a
 * plan exists would rebuild the session and discard it.
 */
export const DOC_CANVAS_TOOLS: ReadonlySet<string> = new Set(["multi-tool-pdf"]);

/**
 * Live-preview tools whose imageWrapperStyle/children are an input control
 * (pixelate's selection box), not a CSS simulation of the result. After
 * processing, the viewer switches to the server result for these and keeps
 * the overlay usable for the next round; simulation tools (vignette, duotone,
 * beautify, ...) keep showing the styled original, which IS the result (#713).
 */
export const LIVE_PREVIEW_INPUT_OVERLAY_TOOLS: ReadonlySet<string> = new Set(["pixelate"]);
