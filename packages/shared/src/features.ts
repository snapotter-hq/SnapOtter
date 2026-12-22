export interface FeatureBundleInfo {
  id: string;
  name: string;
  description: string;
  /** Bare download size ("4-5 GB", "800-900 MB"). Callers add their own "~" and wording. */
  estimatedSize: string;
  enablesTools: string[];
  smokeImports: string[];
}

export type FeatureStatus = "not_installed" | "queued" | "installing" | "installed" | "error";

export const FEATURE_VERSION_MAX_CHARS = 64;

/**
 * Clean a bundle or runtime version label before it is stored or displayed.
 * Version labels come from a remote worker and from install manifests, so
 * control and format characters (line breaks, bidi overrides, zero-width
 * marks) are flattened to spaces and the result is capped: a bad value can't
 * reorder, break, or flood the AI Features card. Returns undefined when no
 * visible text remains.
 */
export function sanitizeFeatureVersion(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Cs}\s]+/gu, " ").trim())
    .slice(0, FEATURE_VERSION_MAX_CHARS)
    .join("")
    .trim();
  return cleaned || undefined;
}

export type FeatureCompatibility = "compatible" | "incompatible" | "invalid";

export type OcrQualityTier = "fast" | "balanced" | "best";

export interface ToolUnavailableInfo {
  reason: "insufficient-memory";
  requiredMemoryBytes: number;
  limitBytes: number;
}

/**
 * A bundle install's current progress frame. `bytes` and `total` are present
 * only while a download is in flight; verify, extract and install frames carry
 * a parked percent instead, so a client must not extrapolate time from them
 * (#1050).
 */
export interface FeatureInstallProgress {
  percent: number;
  stage: string;
  /** Bytes downloaded so far. */
  bytes?: number;
  /** Expected download size in bytes. */
  total?: number;
}

export interface FeatureBundleState {
  id: string;
  name: string;
  description: string;
  status: FeatureStatus;
  installedVersion: string | null;
  /**
   * Version of this bundle's usable local install on this host, even when a
   * usable remote AI worker copy serves its jobs (#6509). For OCR this is the
   * local runtime's artifact version. Null when this host has no usable local
   * install; undefined in responses from before the field existed.
   */
  localInstalledVersion?: string | null;
  /**
   * True when this host holds its own install of the bundle, usable or not
   * (#6522). An OCR runtime that is on disk but invalid or incompatible counts,
   * while localInstalledVersion stays null. Undefined in responses from before
   * the field existed.
   */
  localInstallPresent?: boolean;
  /**
   * True when a new local install could not work on this host: the server
   * would refuse it (CPU without AVX, no OCR target, too little memory, no
   * usable OCR trust store) or the runtime it lands could not run (#6522).
   * Repair uninstalls first, so it could only remove the install.
   */
  localInstallBlocked?: boolean;
  /**
   * True when the remote AI worker has this bundle and serves its work (#6509).
   * For OCR this means the worker has a usable Accurate OCR runtime.
   */
  remoteInstalled?: boolean;
  /**
   * Version of the remote AI worker's copy when the worker reports one (#6509).
   * Null when the worker has none or the version is unknown.
   */
  remoteInstalledVersion?: string | null;
  estimatedSize: string;
  /** True while the bundle is defined ahead of its first published archive. */
  pendingPublication?: boolean;
  // Real download / on-disk sizes for THIS host's architecture, read from the
  // bundle manifest. Legacy amd64 bundles are CUDA-inclusive whether or not a
  // GPU is present; portable v3 runtimes such as OCR report their selected CPU
  // target instead. Optional/nullable: absent in native (non-Docker) mode and
  // when the manifest lacks the value (extractedSize is 0 for some archives).
  downloadBytes?: number | null;
  installedBytes?: number | null;
  /** Host/runtime compatibility metadata for optional portable runtimes. */
  compatibility?: FeatureCompatibility;
  compatibilityReason?: string | null;
  selectedTarget?: string | null;
  missingDownloadBytes?: number | null;
  healthyGeneration?: string | null;
  availableQualities?: OcrQualityTier[];
  requiredMemoryBytes?: number | null;
  effectiveMemoryBytes?: number | null;
  enablesTools: string[];
  progress: FeatureInstallProgress | null;
  error: string | null;
}

export const FEATURE_BUNDLES: Record<string, FeatureBundleInfo> = {
  "background-removal": {
    id: "background-removal",
    name: "Background Removal",
    description: "Remove image backgrounds with AI",
    estimatedSize: "4-5 GB",
    enablesTools: [
      "remove-background",
      "remove-gif-background",
      "passport-photo",
      "transparency-fixer",
      "background-replace",
      "blur-background",
      "product-photo-finish",
    ],
    smokeImports: ["rembg", "onnxruntime"],
  },
  "face-detection": {
    id: "face-detection",
    name: "Face Detection",
    description: "Detect and blur faces, fix red-eye, smart crop",
    estimatedSize: "30-60 MB",
    enablesTools: ["blur-faces", "red-eye-removal", "smart-crop"],
    smokeImports: ["mediapipe"],
  },
  "object-eraser-colorize": {
    id: "object-eraser-colorize",
    name: "Object Eraser & Colorize",
    description: "Erase objects from photos and colorize B&W images",
    estimatedSize: "1-2 GB",
    enablesTools: [
      "erase-object",
      "remove-text-watermark",
      "colorize",
      "ai-canvas-expand",
      "restore-photo",
    ],
    smokeImports: ["onnxruntime"],
  },
  "inpaint-hq": {
    id: "inpaint-hq",
    name: "High-Quality Inpainting",
    description:
      "Diffusion-based object removal for large objects, detailed textures, and structured backgrounds",
    estimatedSize: "5-7 GB",
    enablesTools: ["erase-object"],
    smokeImports: ["diffusers", "torch", "transformers"],
  },
  "upscale-enhance": {
    id: "upscale-enhance",
    name: "Upscale & Enhance",
    description: "AI upscaling, face enhancement, and noise removal",
    estimatedSize: "5-6 GB",
    enablesTools: ["upscale", "upscale-video", "enhance-faces", "noise-removal"],
    smokeImports: ["torch", "torchvision"],
  },
  "blip-image-captioning": {
    id: "blip-image-captioning",
    name: "AI Alt Text",
    description: "Describe images for alt text with a local vision-language model",
    estimatedSize: "2-3 GB",
    enablesTools: ["alt-text"],
    smokeImports: ["torch", "transformers"],
  },
  "photo-restoration": {
    id: "photo-restoration",
    name: "Photo Restoration",
    description: "Restore old or damaged photos",
    estimatedSize: "4-5 GB",
    enablesTools: ["restore-photo"],
    smokeImports: ["onnxruntime", "torch", "mediapipe"],
  },
  ocr: {
    id: "ocr",
    name: "OCR",
    description: "Extract text from images and PDFs",
    estimatedSize: "215-241 MiB",
    enablesTools: ["ocr", "ocr-pdf"],
    smokeImports: ["rapidocr", "onnxruntime", "pymupdf"],
  },
  transcription: {
    id: "transcription",
    name: "Transcription",
    description: "Speech to text for audio and video (subtitles)",
    estimatedSize: "800-900 MB",
    enablesTools: ["transcribe-audio", "auto-subtitles"],
    smokeImports: ["faster_whisper", "ctranslate2"],
  },
  "stem-separation": {
    id: "stem-separation",
    name: "Stem Separation",
    description: "Split music into vocals, drums, bass and other stems",
    estimatedSize: "2-3 GB",
    enablesTools: ["stem-separation"],
    smokeImports: ["torch", "demucs"],
  },
};

/**
 * Optional feature packs that improve a tool without controlling whether the
 * tool itself is available. OCR's Fast tier is built into the image, while its
 * Balanced and Best tiers are provided by the separately installed OCR pack.
 */
export const TOOL_OPTIONAL_BUNDLE_MAP: Readonly<Record<string, string>> = {
  ocr: "ocr",
  "ocr-pdf": "ocr",
  // Detection on the Balanced and Best tiers reads line boxes from the OCR pack;
  // the Fast tier and fixed regions need only the eraser bundle.
  "remove-text-watermark": "ocr",
  // High-Quality (diffusion) inpainting upgrades Object Eraser without gating
  // it: the base LaMa model in `object-eraser-colorize` stays the tool's
  // required primary. `getRequiredBundlesForTool("erase-object")` is unchanged;
  // HQ availability is a separate, explicit `inpaint-hq` install check.
  "erase-object": "inpaint-hq",
  // Photo Restoration's Auto-Colorize step needs the DDColor model from
  // `object-eraser-colorize`. The base `photo-restoration` bundle stays the
  // required primary; colorize availability is a separate, explicit install
  // check (see restore-photo.ts).
  "restore-photo": "object-eraser-colorize",
  // Only mode "face" runs face detection. Subject and trim are pure Sharp, so
  // the tool is available without the bundle and face mode checks it per
  // request (see smart-crop.ts).
  "smart-crop": "face-detection",
};

export const TOOL_BUNDLE_MAP: Record<string, string> = {};
for (const [bundleId, bundle] of Object.entries(FEATURE_BUNDLES)) {
  for (const toolId of bundle.enablesTools) {
    // An optional pack must never claim a tool's required-primary slot, but a
    // different, non-optional bundle still can. Skip only when THIS bundle is
    // the tool's optional pack; the first non-optional bundle to list the tool
    // wins. This is behavior-identical for every tool that has no optional pack.
    if (TOOL_OPTIONAL_BUNDLE_MAP[toolId] === bundleId) continue;
    if (!TOOL_BUNDLE_MAP[toolId]) TOOL_BUNDLE_MAP[toolId] = bundleId;
  }
}

export function getBundleForTool(toolId: string): FeatureBundleInfo | null {
  const bundleId = TOOL_BUNDLE_MAP[toolId];
  return bundleId ? FEATURE_BUNDLES[bundleId] : null;
}

export function getOptionalBundleForTool(toolId: string): FeatureBundleInfo | null {
  const bundleId = TOOL_OPTIONAL_BUNDLE_MAP[toolId];
  return bundleId ? FEATURE_BUNDLES[bundleId] : null;
}

export function getToolsForBundle(bundleId: string): string[] {
  return FEATURE_BUNDLES[bundleId]?.enablesTools ?? [];
}

/**
 * Tools that need AI models from MORE THAN ONE feature bundle.
 *
 * The "primary" bundle (the one whose `enablesTools` lists the tool) is in
 * TOOL_BUNDLE_MAP. Any ADDITIONAL bundles the tool's processing requires are
 * listed here. Example: Passport Photo removes the background (its primary
 * `background-removal` bundle) but first runs face-landmark detection, which
 * is gated to the separate `face-detection` bundle.
 */
export const TOOL_EXTRA_BUNDLES: Record<string, string[]> = {
  "passport-photo": ["face-detection"],
  // enhance-faces runs MediaPipe face detection (blaze_face) before CodeFormer/
  // GFPGAN; that model ships in face-detection, not its primary upscale-enhance
  // bundle, so require both or it fails on a standalone install (offline: hard
  // error; online: a surprise download).
  "enhance-faces": ["face-detection"],
};

/**
 * Every feature bundle a tool needs installed before it can run: its primary
 * bundle plus any extras from TOOL_EXTRA_BUNDLES. Order is [primary, ...extras],
 * deduped. Returns [] for tools that need no AI bundle.
 */
export function getRequiredBundlesForTool(toolId: string): string[] {
  const primary = TOOL_BUNDLE_MAP[toolId];
  if (!primary) return [];
  const extras = TOOL_EXTRA_BUNDLES[toolId] ?? [];
  return [...new Set([primary, ...extras])];
}

/**
 * Languages that only the Accurate runtime's dedicated recognizers can read.
 * Fast runs on the bundled Tesseract tier, which has no model for them, so
 * Fast is rejected for each one and the Accurate tiers are required instead.
 */
export const OCR_FAST_UNSUPPORTED_LANGUAGES = ["ko", "ar"] as const;
