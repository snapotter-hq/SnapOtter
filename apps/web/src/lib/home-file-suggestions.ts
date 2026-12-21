import {
  getRequiredBundlesForTool,
  IMAGE_MIME_TO_EXT,
  isCompressPresetId,
  isConversionPresetId,
  isToolDisabled,
  TOOLS,
  type Tool,
} from "@snapotter/shared";
import { TOOL_DISPLAY_MODES } from "@/lib/tool-display-modes";

export type HomeSuggestionIntent = "shrink" | "convert" | "edit" | "extract";

export const HOME_SUGGESTION_INTENTS: readonly HomeSuggestionIntent[] = [
  "shrink",
  "convert",
  "edit",
  "extract",
];

const KNOWN_ACCEPTED_EXTENSIONS = new Set<string>(
  TOOLS.flatMap((tool) => tool.acceptedInputs.map((ext) => ext.toLowerCase())),
);

const EXTRA_MIME_TO_EXT: Readonly<Record<string, string>> = {
  "image/jpg": ".jpg",
  "application/pdf": ".pdf",
  "application/x-pdf": ".pdf",
  "text/csv": ".csv",
  "text/tab-separated-values": ".tsv",
  "application/json": ".json",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/x-markdown": ".md",
  "text/html": ".html",
  "application/xml": ".xml",
  "text/xml": ".xml",
  "application/yaml": ".yaml",
  "text/yaml": ".yaml",
  "application/x-yaml": ".yaml",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/epub+zip": ".epub",
  "message/rfc822": ".eml",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
  "video/x-msvideo": ".avi",
  "video/3gpp": ".3gp",
  "video/x-flv": ".flv",
  "video/x-ms-wmv": ".wmv",
  "video/mpeg": ".mpeg",
  "video/mp2t": ".ts",
  "video/ogg": ".ogv",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "audio/aac": ".aac",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/x-ms-wma": ".wma",
  "audio/aiff": ".aiff",
  "audio/x-aiff": ".aiff",
  "audio/amr": ".amr",
  "audio/ac3": ".ac3",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/msword": ".doc",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/rtf": ".rtf",
  "text/rtf": ".rtf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.oasis.opendocument.presentation": ".odp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/x-subrip": ".srt",
  "text/vtt": ".vtt",
  "font/ttf": ".ttf",
  "application/x-font-ttf": ".ttf",
  "font/otf": ".otf",
  "font/woff": ".woff",
  "application/font-woff": ".woff",
  "font/woff2": ".woff2",
};

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(IMAGE_MIME_TO_EXT).map(([mime, ext]) => [mime, `.${ext}`])),
  ...EXTRA_MIME_TO_EXT,
};

/**
 * Static toolId -> intent group map. Keeps intent grouping explicit and stable
 * across future category rearrangements.
 */
export const TOOL_INTENT_MAP: Readonly<Record<string, HomeSuggestionIntent>> = {
  // Shrink
  compress: "shrink",
  "optimize-for-web": "shrink",
  "optimize-svg": "shrink",
  "strip-metadata": "shrink",
  "compress-video": "shrink",
  "resize-video": "shrink",
  "compress-pdf": "shrink",
  "linearize-pdf": "shrink",
  "resize-pdf-pages": "shrink",

  // Convert
  convert: "convert",
  "image-to-pdf": "convert",
  "svg-to-raster": "convert",
  vectorize: "convert",
  "gif-webp": "convert",
  "gif-to-video": "convert",
  "images-to-video": "convert",
  favicon: "convert",
  "image-to-base64": "convert",
  "waveform-to-audio": "convert",
  "convert-video": "convert",
  "video-to-gif": "convert",
  "video-to-webp": "convert",
  "video-to-avif": "convert",
  "convert-subtitles": "convert",
  "convert-audio": "convert",
  "ringtone-maker": "convert",
  "waveform-image": "convert",
  "pdf-to-word": "convert",
  "pdf-to-image": "convert",
  "pdf-to-markdown": "convert",
  "pdfa-convert": "convert",
  "word-to-pdf": "convert",
  "excel-to-pdf": "convert",
  "powerpoint-to-pdf": "convert",
  "html-to-pdf": "convert",
  "convert-document": "convert",
  "convert-presentation": "convert",
  "convert-spreadsheet": "convert",
  "docx-to-markdown": "convert",
  "markdown-to-docx": "convert",
  "markdown-to-html": "convert",
  "markdown-to-pdf": "convert",
  "epub-convert": "convert",
  "to-epub": "convert",
  "csv-excel": "convert",
  "csv-json": "convert",
  "csv-to-sql": "convert",
  "json-xml": "convert",
  "yaml-json": "convert",
  "xml-to-csv": "convert",
  "convert-font": "convert",
  "chart-maker": "convert",

  // Edit
  resize: "edit",
  crop: "edit",
  "remove-background": "edit",
  rotate: "edit",
  "adjust-colors": "edit",
  upscale: "edit",
  "erase-object": "edit",
  "remove-text-watermark": "edit",
  "smart-crop": "edit",
  "product-photo-finish": "edit",
  "image-enhancement": "edit",
  sharpening: "edit",
  "blur-faces": "edit",
  "watermark-text": "edit",
  "watermark-image": "edit",
  "text-overlay": "edit",
  annotate: "edit",
  "remove-gif-background": "edit",
  "background-replace": "edit",
  "blur-background": "edit",
  "enhance-faces": "edit",
  colorize: "edit",
  "noise-removal": "edit",
  "red-eye-removal": "edit",
  "restore-photo": "edit",
  "passport-photo": "edit",
  "content-aware-resize": "edit",
  "ai-canvas-expand": "edit",
  "transparency-fixer": "edit",
  "document-scanner": "edit",
  "signature-for-forms": "edit",
  border: "edit",
  beautify: "edit",
  "circle-crop": "edit",
  "rounded-crop": "edit",
  duotone: "edit",
  "image-pad": "edit",
  pixelate: "edit",
  vignette: "edit",
  "replace-color": "edit",
  "color-blindness": "edit",
  compose: "edit",
  stitch: "edit",
  split: "edit",
  "sprite-sheet": "edit",
  "mockup-generator": "edit",
  "gif-tools": "edit",
  "edit-metadata": "edit",
  "image-dpi": "edit",
  "bulk-rename": "edit",
  compare: "edit",
  "trim-video": "edit",
  "crop-video": "edit",
  "rotate-video": "edit",
  "mute-video": "edit",
  "merge-videos": "edit",
  "replace-audio": "edit",
  "burn-subtitles": "edit",
  "embed-subtitles": "edit",
  "aspect-pad": "edit",
  "blur-pad": "edit",
  "watermark-video": "edit",
  "video-speed": "edit",
  "video-color": "edit",
  "video-loudnorm": "edit",
  "change-fps": "edit",
  "interpolate-video": "edit",
  "upscale-video": "edit",
  "reverse-video": "edit",
  "stabilize-video": "edit",
  "video-metadata": "edit",
  "trim-audio": "edit",
  "merge-audio": "edit",
  "split-audio": "edit",
  "normalize-audio": "edit",
  "volume-adjust": "edit",
  "noise-reduction": "edit",
  "silence-removal": "edit",
  "fade-audio": "edit",
  "audio-speed": "edit",
  "pitch-shift": "edit",
  "audio-channels": "edit",
  "reverse-audio": "edit",
  "audio-metadata": "edit",
  "merge-pdf": "edit",
  "split-pdf": "edit",
  "organize-pdf": "edit",
  "multi-tool-pdf": "edit",
  "rotate-pdf": "edit",
  "crop-pdf": "edit",
  "remove-pages": "edit",
  "edit-pdf": "edit",
  "sign-pdf": "edit",
  "fill-pdf-form": "edit",
  "watermark-pdf": "edit",
  "pdf-page-numbers": "edit",
  "protect-pdf": "edit",
  "unlock-pdf": "edit",
  "unlock-office": "edit",
  "repair-pdf": "edit",
  "flatten-pdf": "edit",
  "grayscale-pdf": "edit",
  "nup-pdf": "edit",
  "booklet-pdf": "edit",
  "redact-pdf": "edit",
  "annotate-pdf": "edit",
  "merge-csvs": "edit",
  "split-csv": "edit",
  "merge-text": "edit",

  // Extract
  ocr: "extract",
  "ocr-pdf": "extract",
  "extract-pages": "extract",
  "pdf-to-text": "extract",
  "pdf-to-excel": "extract",
  "extract-pdf-images": "extract",
  "extract-audio": "extract",
  "transcribe-audio": "extract",
  "stem-separation": "extract",
  "auto-subtitles": "extract",
  "extract-subtitles": "extract",
  "video-to-frames": "extract",
  "extract-zip": "extract",
  "multi-photo-extract": "extract",
  "alt-text": "extract",
  info: "extract",
  "pdf-metadata": "extract",
  "color-palette": "extract",
  "barcode-read": "extract",
  "find-duplicates": "extract",
  histogram: "extract",
  "lqip-placeholder": "extract",
};

/**
 * Usage priority within each intent group, aligned with STARTER_JOBS's tool_used
 * telemetry ordering (convert, compress, merge-pdf, compress-pdf, remove-background
 * at the top) followed by high-frequency modality tools.
 */
const TOOL_USAGE_ORDER: readonly string[] = [
  // Top starter/core tools
  "convert",
  "compress",
  "merge-pdf",
  "compress-pdf",
  "remove-background",
  "resize",
  "crop",
  "rotate",
  "split-pdf",
  "pdf-to-word",
  "image-to-pdf",
  "pdf-to-image",
  "ocr",
  "ocr-pdf",
  "extract-pages",
  // Video & audio core
  "compress-video",
  "convert-video",
  "trim-video",
  "extract-audio",
  "video-to-gif",
  "convert-audio",
  "trim-audio",
  "merge-audio",
  "transcribe-audio",
  "auto-subtitles",
  // Common image/pdf/file tools
  "optimize-for-web",
  "optimize-svg",
  "strip-metadata",
  "adjust-colors",
  "upscale",
  "erase-object",
  "watermark-text",
  "sign-pdf",
  "protect-pdf",
  "unlock-pdf",
  "organize-pdf",
  "multi-tool-pdf",
  "remove-pages",
  "rotate-pdf",
  "pdf-to-text",
  "pdf-to-excel",
  "extract-pdf-images",
  "word-to-pdf",
  "excel-to-pdf",
  "powerpoint-to-pdf",
  "csv-excel",
  "csv-json",
  "extract-zip",
];

const TOOL_USAGE_RANK = new Map<string, number>(TOOL_USAGE_ORDER.map((id, index) => [id, index]));

export function getToolIntent(tool: Pick<Tool, "id" | "category">): HomeSuggestionIntent {
  const mapped = TOOL_INTENT_MAP[tool.id];
  if (mapped) return mapped;
  switch (tool.category) {
    case "optimization":
    case "pdf-optimize":
      return "shrink";
    case "format":
    case "doc-convert":
    case "video-convert":
    case "audio-convert":
      return "convert";
    case "archives":
      return "extract";
    default:
      return "edit";
  }
}

function toolRank(toolId: string): number {
  return TOOL_USAGE_RANK.get(toolId) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Determine a file's dot-prefixed lowercase extension from filename and MIME type.
 * Known catalog extensions on the filename win over ambiguous browser MIME types
 * (for example Windows reporting text/plain or vnd.ms-excel for .csv).
 */
export function detectDroppedFileExtension(file: Pick<File, "name" | "type">): string | null {
  const name = file.name.trim();
  const dot = name.lastIndexOf(".");
  let candidateExt: string | null = null;
  if (dot > 0 && dot < name.length - 1) {
    const raw = name.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{1,10}$/.test(raw)) {
      candidateExt = `.${raw}`;
      if (KNOWN_ACCEPTED_EXTENSIONS.has(candidateExt)) {
        return candidateExt;
      }
    }
  }

  const mime = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime && Object.hasOwn(MIME_TO_EXT, mime)) {
    return MIME_TO_EXT[mime];
  }

  return candidateExt;
}

export function inputFormatTelemetryLabel(extensions: readonly (string | null)[]): string {
  const known = new Set(
    extensions.filter((ext): ext is string => ext !== null).map((ext) => ext.replace(/^\./, "")),
  );
  if (known.size === 0) return "unknown";
  if (known.size === 1 && extensions.every((ext) => ext !== null)) {
    return [...known][0];
  }
  return "mixed";
}

export interface SuggestionVisibility {
  disabledTools: readonly string[];
  experimentalEnabled: boolean;
  installedBundles: ReadonlySet<string>;
}

export function isHomeSuggestibleTool(tool: Tool, visibility: SuggestionVisibility): boolean {
  if (tool.disabled) return false;
  if (isToolDisabled(tool.id, visibility.disabledTools)) return false;
  if (tool.experimental && !visibility.experimentalEnabled) return false;
  if (isConversionPresetId(tool.id) || isCompressPresetId(tool.id)) return false;
  if (TOOL_DISPLAY_MODES[tool.id] === "no-dropzone") return false;
  if (tool.acceptedInputs.length === 0) return false;
  return getRequiredBundlesForTool(tool.id).every((bundleId) =>
    visibility.installedBundles.has(bundleId),
  );
}

export interface HomeSuggestionGroup {
  intent: HomeSuggestionIntent;
  tools: Tool[];
}

export interface HomeFileSuggestionsResult {
  detectedExtensions: (string | null)[];
  hasMixedTypes: boolean;
  groups: HomeSuggestionGroup[];
  totalMatches: number;
}

export function suggestToolsForFiles(
  files: readonly Pick<File, "name" | "type">[],
  tools: readonly Tool[],
  visibility: SuggestionVisibility,
): HomeFileSuggestionsResult {
  if (files.length === 0) {
    return {
      detectedExtensions: [],
      hasMixedTypes: false,
      groups: [],
      totalMatches: 0,
    };
  }

  const detectedExtensions = files.map(detectDroppedFileExtension);
  const distinctTypes = new Set(detectedExtensions);
  const hasMixedTypes = files.length > 1 && distinctTypes.size > 1;

  if (detectedExtensions.some((ext) => ext === null)) {
    return {
      detectedExtensions,
      hasMixedTypes,
      groups: [],
      totalMatches: 0,
    };
  }

  const requiredExtensions = [...distinctTypes] as string[];
  const matching = tools.filter(
    (tool) =>
      isHomeSuggestibleTool(tool, visibility) &&
      requiredExtensions.every((ext) => tool.acceptedInputs.includes(ext)),
  );

  const buckets = new Map<HomeSuggestionIntent, Tool[]>();
  for (const intent of HOME_SUGGESTION_INTENTS) {
    buckets.set(intent, []);
  }
  for (const tool of matching) {
    buckets.get(getToolIntent(tool))?.push(tool);
  }

  const groups: HomeSuggestionGroup[] = [];
  for (const intent of HOME_SUGGESTION_INTENTS) {
    const groupTools = buckets.get(intent) ?? [];
    if (groupTools.length === 0) continue;
    groupTools.sort((a, b) => toolRank(a.id) - toolRank(b.id));
    groups.push({ intent, tools: groupTools });
  }

  return {
    detectedExtensions,
    hasMixedTypes,
    groups,
    totalMatches: matching.length,
  };
}
