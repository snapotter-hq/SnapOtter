import type { ChannelStats, Metadata, Sharp as SharpInstance } from "sharp";

export type Sharp = SharpInstance;
export type SharpFormat = Extract<Parameters<Sharp["toFormat"]>[0], string>;
export type SharpChannelStats = ChannelStats;
export type SharpMetadata = Metadata;

export interface ImageInfo {
  width: number;
  height: number;
  format: string;
  channels: number;
  size: number;
  hasAlpha: boolean;
  metadata: Record<string, unknown>;
}

export interface OperationResult {
  buffer: Buffer;
  info: ImageInfo;
}

export type OutputFormat =
  | "jpg"
  | "png"
  | "webp"
  | "avif"
  | "tiff"
  | "gif"
  | "heic"
  | "heif"
  | "jxl"
  | "bmp"
  | "ico"
  | "jp2"
  | "qoi";

/** The formats processImage can encode: OutputFormat minus the ones FORMAT_MAP lacks. */
export type ProcessImageFormat = Exclude<OutputFormat, "heic" | "bmp" | "ico" | "jp2" | "qoi">;

export interface ResizeOptions {
  width?: number;
  height?: number;
  fit?: "contain" | "cover" | "fill" | "inside" | "outside";
  withoutEnlargement?: boolean;
  percentage?: number;
  /**
   * Width x height ceiling for the output, in pixels. Undefined uses
   * MAX_RESIZE_OUTPUT_PIXELS; 0 or a negative value lifts the pixel cap (the
   * per-side MAX_RESIZE_OUTPUT_DIMENSION ceiling still applies). The API passes
   * MAX_RESIZE_OUTPUT_PIXELS from the environment here.
   */
  maxOutputPixels?: number;
  /**
   * Padding colour for `fit: "contain"`. Sharp defaults to opaque black;
   * callers pass `alpha: 0` when the output format can carry transparency.
   */
  background?: { r: number; g: number; b: number; alpha: number };
}

export interface CropOptions {
  left: number;
  top: number;
  width: number;
  height: number;
  unit?: "px" | "percent";
}

export interface RotateOptions {
  angle: number;
  background?: string;
  /**
   * Fill the corners an off-quarter rotation expands into with transparency
   * instead of the opaque black default. Encoders that cannot carry an alpha
   * channel flatten it, so the caller decides by output format.
   */
  transparent?: boolean;
}

export interface FlipOptions {
  horizontal?: boolean;
  vertical?: boolean;
}

export interface ConvertOptions {
  format: OutputFormat;
  quality?: number;
}

export interface CompressOptions {
  quality?: number;
  targetSizeBytes?: number;
  format?: OutputFormat;
  /**
   * Keep every frame when searching for a target size. The search re-opens the
   * buffer from scratch on each pass, so without this the animation is lost
   * even when the caller handed in an animated pipeline (issue #1083).
   */
  animated?: boolean;
  /**
   * Let a target-size search scale the image down when quality alone can't
   * reach the target. A caller that must keep the exact pixel box passes
   * false and gets TARGET_SIZE_UNREACHABLE straight after the full-size
   * search instead of paying for scale passes it would discard (#6015).
   */
  allowResize?: boolean;
}

export interface StripMetadataOptions {
  stripExif?: boolean;
  stripGps?: boolean;
  stripIcc?: boolean;
  stripXmp?: boolean;
  stripAll?: boolean;
}

export interface EditMetadataOptions {
  artist?: string;
  copyright?: string;
  imageDescription?: string;
  software?: string;
  dateTime?: string;
  dateTimeOriginal?: string;
  clearGps?: boolean;
  fieldsToRemove?: string[];
}

export interface BrightnessOptions {
  value: number; // -100 to +100
}

export interface ContrastOptions {
  value: number; // -100 to +100
}

export interface SaturationOptions {
  value: number; // -100 to +100
}

export interface ColorChannelOptions {
  red: number; // 0-200 (100 = no change)
  green: number; // 0-200
  blue: number; // 0-200
}

export interface SharpenOptions {
  value: number; // 0 to 100
}

export type SharpenMethod = "adaptive" | "unsharp-mask" | "high-pass";

export interface SharpenAdvancedOptions {
  method: SharpenMethod;
  // Adaptive method params
  sigma?: number; // 0.5-10, Gaussian blur radius
  m1?: number; // 0-10, flat area sharpening
  m2?: number; // 0-20, textured area sharpening
  x1?: number; // 0-10, flat/jagged threshold
  y2?: number; // 0-50, max brightening (halo clamp)
  y3?: number; // 0-50, max darkening (halo clamp)
  // Unsharp mask params
  amount?: number; // 0-100000000, intensity percentage (Sharp's m1/m2 cap at 1,000,000)
  radius?: number; // 0.1-5.0, blur radius
  threshold?: number; // 0-255, minimum edge brightness
  // High-pass params
  strength?: number; // 0-100, blend strength
  kernelSize?: 3 | 5; // 3x3 or 5x5 kernel
  // Noise reduction
  denoise?: "off" | "light" | "medium" | "strong";
}

export type EnhancementMode = "auto" | "portrait" | "landscape" | "low-light" | "food" | "document";

export interface AnalysisScores {
  /** 0-100, 50 = ideal exposure */
  exposure: number;
  /** 0-100, 50 = ideal contrast */
  contrast: number;
  /** 0-100, 50 = neutral white balance */
  whiteBalance: number;
  /** 0-100, 50 = ideal saturation */
  saturation: number;
  /** 0-100, 50 = ideally sharp */
  sharpness: number;
  /** 0-100, 50 = no significant noise */
  noise: number;
}

export interface AnalysisResult {
  scores: AnalysisScores;
  /** CSS-filter-compatible correction values for live preview */
  corrections: CorrectionParams;
  /** Human-readable issue labels, e.g. ["underexposed", "color-cast"] */
  issues: string[];
  /** Best-guess preset for this image */
  suggestedMode: EnhancementMode;
}

export interface CorrectionParams {
  /**
   * Exposure as a power curve: Sharp gamma and an SVG feComponentTransfer
   * gamma in the preview. Positive lifts, negative darkens. -100 to +100.
   */
  brightness: number;
  /** Maps to CSS contrast() and Sharp linear() around mid-grey. -100 to +100. */
  contrast: number;
  /**
   * Maps to per-channel Sharp linear() / CSS feColorMatrix. Positive warms
   * (red up, blue down), negative cools. -100 to +100.
   */
  temperature: number;
  /** Maps to CSS saturate() and Sharp modulate(). -100 to +100. */
  saturation: number;
  /** Maps to SVG feConvolveMatrix and Sharp sharpen(). 0 to 100. */
  sharpness: number;
  /** Denoise strength. 0 = off, 1-5 = median kernel size. */
  denoise: number;
  /**
   * Bright background with a dark subject. The exposure correction then lifts
   * the shadows, and the normalise stretch is skipped because its black clip
   * would crush the subject it is meant to rescue.
   */
  backlit?: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export type DocumentScanMode = "color" | "grayscale" | "black-white";

export interface DocumentScanOptions {
  /**
   * Page corners in fractional source coordinates (0..1), in top-left,
   * top-right, bottom-right, bottom-left order. Detected from the page edge
   * when omitted.
   */
  corners?: [Point, Point, Point, Point];
  mode?: DocumentScanMode;
  /** Longest side of the corrected scan, in pixels. */
  maxDimension?: number;
  /**
   * Ceiling on the output pixel count, mirroring the API's
   * MAX_RESIZE_OUTPUT_PIXELS. 0 or omitted means unlimited.
   */
  maxPixels?: number;
  /** Fixed black-and-white cut (0..255). Otsu picks the cut when omitted. */
  threshold?: number;
}

export interface DocumentScanResult {
  /** The perspective-corrected page, before the route encodes it. */
  image: Sharp;
  width: number;
  height: number;
  /** Corners used for the correction, in fractional source coordinates. */
  corners: [Point, Point, Point, Point];
  /** False when the page edge was not found and the full frame was used. */
  detected: boolean;
}

export interface OptimizeForWebOptions {
  format: "webp" | "jpeg" | "avif" | "png" | "jxl";
  quality: number;
  maxWidth?: number;
  maxHeight?: number;
  progressive?: boolean;
  stripMetadata?: boolean;
}

export type ColorBlindnessType =
  | "protanopia"
  | "deuteranopia"
  | "tritanopia"
  | "protanomaly"
  | "deuteranomaly"
  | "tritanomaly"
  | "achromatopsia"
  | "blueConeMonochromacy";

export interface ColorBlindnessOptions {
  type: ColorBlindnessType;
}
