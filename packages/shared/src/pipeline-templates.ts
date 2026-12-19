import { getRequiredBundlesForTool } from "./features.js";
import type { Modality } from "./modality.js";

export interface PipelineTemplateStep {
  toolId: string;
  settings: Record<string, unknown>;
}

export interface PipelineTemplate {
  /** Stable id; also the key into the `pipelineTemplates` i18n namespace. */
  id: string;
  /** Primary modality, used for grouping in the Automate UI. */
  modality: Modality;
  steps: PipelineTemplateStep[];
}

export const PIPELINE_TEMPLATES: PipelineTemplate[] = [
  {
    id: "web-optimize",
    modality: "image",
    steps: [
      { toolId: "resize", settings: { width: 1920, fit: "inside", withoutEnlargement: true } },
      { toolId: "convert", settings: { format: "webp", quality: 80 } },
    ],
  },
  {
    id: "email-friendly",
    modality: "image",
    steps: [
      { toolId: "resize", settings: { width: 1024, fit: "inside", withoutEnlargement: true } },
      { toolId: "compress", settings: { mode: "quality", quality: 70 } },
    ],
  },
  {
    id: "privacy-scrub",
    modality: "image",
    steps: [
      { toolId: "strip-metadata", settings: { stripAll: true } },
      { toolId: "compress", settings: { mode: "quality", quality: 85 } },
    ],
  },
  {
    id: "social-square",
    modality: "image",
    steps: [
      { toolId: "resize", settings: { width: 1080, height: 1080, fit: "cover" } },
      { toolId: "compress", settings: { mode: "quality", quality: 80 } },
    ],
  },
  {
    id: "watermark-batch",
    modality: "image",
    steps: [
      {
        toolId: "watermark-text",
        settings: { text: "Your watermark", position: "bottom-right", opacity: 50 },
      },
      { toolId: "compress", settings: { mode: "quality", quality: 80 } },
    ],
  },
  {
    id: "shrink-pdf-email",
    modality: "document",
    steps: [
      { toolId: "flatten-pdf", settings: {} },
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 50 } },
    ],
  },
  {
    id: "podcast-polish",
    modality: "audio",
    steps: [
      { toolId: "silence-removal", settings: { thresholdDb: -50, minSilenceS: 0.5 } },
      { toolId: "normalize-audio", settings: {} },
      { toolId: "fade-audio", settings: { fadeInS: 2, fadeOutS: 2 } },
    ],
  },
  {
    id: "cut-out-subject",
    modality: "image",
    steps: [
      {
        toolId: "remove-background",
        settings: {
          backgroundType: "transparent",
          outputFormat: "webp",
          edgeRefine: 1,
          decontaminate: true,
        },
      },
      { toolId: "compress", settings: { mode: "quality", quality: 90 } },
    ],
  },
  {
    id: "restore-old-photo",
    modality: "image",
    steps: [
      {
        toolId: "restore-photo",
        settings: {
          scratchRemoval: true,
          faceEnhancement: true,
          fidelity: 0.7,
          denoise: true,
          denoiseStrength: 25,
          colorize: false,
          colorizeStrength: 85,
        },
      },
      { toolId: "colorize", settings: { intensity: 1, model: "auto" } },
      { toolId: "upscale", settings: { scale: 2 } },
    ],
  },
  {
    id: "anonymize-photo",
    modality: "image",
    steps: [
      { toolId: "blur-faces", settings: { blurRadius: 30, sensitivity: 0.5 } },
      { toolId: "strip-metadata", settings: { stripAll: true } },
      { toolId: "compress", settings: { mode: "quality", quality: 85 } },
    ],
  },
  {
    id: "product-photo-white",
    modality: "image",
    steps: [
      {
        toolId: "remove-background",
        settings: {
          backgroundType: "color",
          backgroundColor: "#FFFFFF",
          outputFormat: "webp",
          edgeRefine: 1,
          decontaminate: true,
        },
      },
      { toolId: "resize", settings: { width: 1600, height: 1600, fit: "cover" } },
      { toolId: "compress", settings: { mode: "quality", quality: 85 } },
    ],
  },
  {
    id: "profile-avatar",
    modality: "image",
    steps: [
      {
        toolId: "rounded-crop",
        settings: {
          shape: "rounded-square",
          cornerRadius: 30,
          outputSize: 512,
          background: "transparent",
        },
      },
      { toolId: "convert", settings: { format: "webp", quality: 88 } },
    ],
  },
  {
    id: "scan-cleanup",
    modality: "image",
    steps: [
      { toolId: "smart-crop", settings: { mode: "trim", threshold: 30 } },
      { toolId: "image-enhancement", settings: { mode: "document", intensity: 60 } },
      { toolId: "resize", settings: { width: 2000, fit: "inside", withoutEnlargement: true } },
      { toolId: "compress", settings: { mode: "quality", quality: 80 } },
    ],
  },
  {
    id: "gif-web-share",
    modality: "image",
    steps: [
      {
        toolId: "gif-tools",
        settings: { mode: "optimize", colors: 256, dither: 0.8, effort: 8, loop: 0 },
      },
      { toolId: "gif-webp", settings: { quality: 80, lossless: false, resizePercent: 80 } },
    ],
  },
  {
    id: "web-ready-video",
    modality: "video",
    steps: [
      { toolId: "convert-video", settings: { format: "mp4", quality: "high" } },
      { toolId: "resize-video", settings: { preset: "1080p" } },
      { toolId: "compress-video", settings: { quality: "balanced", resolution: "1080p" } },
    ],
  },
  {
    id: "vertical-social-video",
    modality: "video",
    steps: [
      { toolId: "blur-pad", settings: { target: "9:16", blur: 20 } },
      {
        toolId: "watermark-video",
        settings: {
          text: "@yourhandle",
          position: "br",
          fontSize: 28,
          opacity: 0.6,
          color: "#ffffff",
        },
      },
      { toolId: "compress-video", settings: { quality: "balanced", resolution: "1080p" } },
    ],
  },
  {
    id: "short-gif-clip",
    modality: "video",
    steps: [
      { toolId: "trim-video", settings: { mode: "ends", cutStartS: 2, cutEndS: 2 } },
      { toolId: "resize-video", settings: { width: 480 } },
      { toolId: "video-to-gif", settings: { fps: 12, width: 480, startS: 0, durationS: 6 } },
    ],
  },
  {
    id: "video-to-clean-mp3",
    modality: "video",
    steps: [
      { toolId: "extract-audio", settings: { format: "mp3" } },
      { toolId: "noise-reduction", settings: { strength: "medium" } },
      { toolId: "silence-removal", settings: { thresholdDb: -45, minSilenceS: 0.4 } },
      { toolId: "normalize-audio", settings: {} },
      { toolId: "convert-audio", settings: { format: "mp3", bitrateKbps: 128 } },
    ],
  },
  {
    id: "muted-webm-loop",
    modality: "video",
    steps: [
      { toolId: "mute-video", settings: {} },
      { toolId: "compress-video", settings: { quality: "strong", resolution: "720p" } },
      { toolId: "convert-video", settings: { format: "webm", quality: "balanced" } },
    ],
  },
  {
    id: "voice-memo-cleanup",
    modality: "audio",
    steps: [
      { toolId: "noise-reduction", settings: { strength: "medium" } },
      { toolId: "silence-removal", settings: { thresholdDb: -45, minSilenceS: 0.4 } },
      { toolId: "normalize-audio", settings: {} },
      { toolId: "convert-audio", settings: { format: "mp3", bitrateKbps: 128 } },
    ],
  },
  {
    id: "transcription-prep",
    modality: "audio",
    steps: [
      { toolId: "silence-removal", settings: { thresholdDb: -50, minSilenceS: 0.5 } },
      { toolId: "noise-reduction", settings: { strength: "light" } },
      { toolId: "normalize-audio", settings: {} },
      {
        toolId: "convert-audio",
        settings: { format: "wav", bitrateKbps: 128, sampleRate: 16000 },
      },
    ],
  },
  {
    id: "web-ready-pdf",
    modality: "document",
    steps: [
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 60 } },
      { toolId: "linearize-pdf", settings: {} },
    ],
  },
  {
    id: "shrink-scanned-pdf",
    modality: "document",
    steps: [
      { toolId: "grayscale-pdf", settings: {} },
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 50 } },
      { toolId: "linearize-pdf", settings: {} },
    ],
  },
  {
    id: "markdown-report-pdf",
    modality: "document",
    steps: [
      { toolId: "markdown-to-pdf", settings: {} },
      { toolId: "pdf-page-numbers", settings: { position: "bc", fontSize: 10 } },
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 70 } },
    ],
  },
  {
    id: "print-booklet-pdf",
    modality: "document",
    steps: [
      { toolId: "pdf-page-numbers", settings: { position: "bc", fontSize: 10 } },
      { toolId: "booklet-pdf", settings: { perSheet: 2 } },
    ],
  },
  {
    id: "pdf-to-epub",
    modality: "document",
    steps: [
      { toolId: "pdf-to-markdown", settings: {} },
      { toolId: "to-epub", settings: {} },
    ],
  },
  {
    id: "word-to-shareable-pdf",
    modality: "document",
    steps: [
      { toolId: "word-to-pdf", settings: {} },
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 60 } },
      { toolId: "linearize-pdf", settings: {} },
    ],
  },
  {
    id: "csv-to-pdf",
    modality: "file",
    steps: [
      { toolId: "csv-excel", settings: { sheet: 1 } },
      { toolId: "excel-to-pdf", settings: {} },
      { toolId: "compress-pdf", settings: { mode: "quality", quality: 65 } },
    ],
  },
  {
    id: "csv-to-xml",
    modality: "file",
    steps: [
      { toolId: "csv-json", settings: { pretty: true } },
      { toolId: "json-xml", settings: { pretty: true } },
    ],
  },
  {
    id: "chart-share-image",
    modality: "file",
    steps: [
      { toolId: "chart-maker", settings: { kind: "bar", width: 1600, height: 900 } },
      { toolId: "convert", settings: { format: "webp", quality: 85 } },
    ],
  },
];

/** Union of model bundles required by a template's steps (empty for OOTB templates). */
export function templateRequiredBundles(template: PipelineTemplate): string[] {
  const bundles = new Set<string>();
  for (const step of template.steps) {
    for (const bundleId of getRequiredBundlesForTool(step.toolId)) {
      bundles.add(bundleId);
    }
  }
  return [...bundles];
}
