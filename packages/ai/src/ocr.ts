import { stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { SafeError, ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import { type ProgressCallback, toSidecarError } from "./bridge.js";
import { runOcrRuntime } from "./ocr-runtime-dispatcher.js";
import { runAdaptiveTesseract, type TesseractLanguage } from "./tesseract.js";
import { MAX_SEARCHABLE_PDF_BYTES, preparePdfOcrPages, runTesseractPdf } from "./tesseract-pdf.js";

export type OcrQuality = "fast" | "balanced" | "best";
export const FAST_KOREAN_UNSUPPORTED_REASON =
  "Fast OCR does not support Korean. Install the Accurate OCR bundle and choose Balanced or Best.";
export const FAST_ARABIC_UNSUPPORTED_REASON =
  "Fast OCR does not support Arabic. Install the Accurate OCR bundle and choose Balanced or Best.";
/** Languages that only the Accurate runtime's dedicated recognizers can read. */
const FAST_UNSUPPORTED_LANGUAGE_REASONS = new Map<string, string>([
  ["ko", FAST_KOREAN_UNSUPPORTED_REASON],
  ["ar", FAST_ARABIC_UNSUPPORTED_REASON],
]);
export const MAX_OCR_INPUT_PIXELS = 40_000_000;
/** Bound pathological aspect ratios so tiled OCR cannot fan out into thousands of sessions. */
export const MAX_OCR_INPUT_DIMENSION = 40_000;
/** Keep Fast aligned with the accurate runtime and durable-result database budget. */
export const MAX_OCR_OUTPUT_BYTES = 1_000_000;
const OCR_PROGRESS_HEARTBEAT_MS = 30_000;
const FAST_LOW_CONTRAST_MAX_SHORT_SIDE = 512;
const FAST_LOW_CONTRAST_MAX_LONG_SIDE = 1_024;
const FAST_LOW_CONTRAST_MIN_MEAN = 200;
const FAST_LOW_CONTRAST_MAX_STDEV = 20;
const FAST_LOW_CONTRAST_GAIN = 4;
const FAST_LOW_CONTRAST_TARGET_BACKGROUND = 250;
const FAST_CJK_SCENE_MIN_PIXELS = 1_500_000;
const FAST_CJK_SCENE_MIN_WIDTH = 1_000;
const FAST_CJK_SCENE_MIN_HEIGHT = 1_200;
const FAST_DENSE_CJK_MIN_PIXELS = 1_000_000;
const FAST_DENSE_CJK_MAX_PIXELS = 2_500_000;
const FAST_DENSE_CJK_MIN_WIDTH = 1_000;
const FAST_DENSE_CJK_MIN_HEIGHT = 1_000;

export interface OcrOptions {
  quality?: OcrQuality;
  language?: string;
  enhance?: boolean;
  /**
   * Largest input in pixels. Omitted keeps MAX_OCR_INPUT_PIXELS; 0 lifts the
   * OCR-specific cap, though the decoder's own ceiling still applies.
   */
  maxPixels?: number;
  /** Longest side in pixels. Omitted keeps MAX_OCR_INPUT_DIMENSION; 0 lifts it. */
  maxDimension?: number;
  /** @deprecated Use quality instead. Kept for backward compat. */
  engine?: "tesseract" | "paddleocr";
  signal?: AbortSignal;
}

export interface OcrExecutionMetadata {
  engine: string;
  requestedQuality: OcrQuality;
  actualQuality: OcrQuality;
  device: "cpu" | "cuda";
  degraded: boolean;
  warnings: string[];
  provider: string;
  runtimeVersion?: string;
  modelVersion?: string;
}

export interface OcrResult extends OcrExecutionMetadata {
  text: string;
}

function resolveQuality(options: OcrOptions): OcrQuality {
  if (options.quality) return options.quality;
  if (options.engine) return options.engine === "tesseract" ? "fast" : "balanced";
  return "fast";
}

export function fastLanguageUnsupportedReason(language: string | undefined): string | undefined {
  return language === undefined ? undefined : FAST_UNSUPPORTED_LANGUAGE_REASONS.get(language);
}

function assertFastLanguageSupported(quality: OcrQuality, language: string | undefined): void {
  const reason = quality === "fast" ? fastLanguageUnsupportedReason(language) : undefined;
  if (reason) {
    throw new ToolInputError(reason, { code: "FEATURE_INCOMPATIBLE" });
  }
}

function parseAccurateResult(resultValue: unknown, quality: OcrQuality): OcrResult {
  if (typeof resultValue !== "object" || resultValue === null || Array.isArray(resultValue)) {
    throw new SafeError("OCR runtime returned invalid metadata", {
      kind: "bug",
      code: "OCR_RUNTIME_INVALID_METADATA",
      statusCode: 500,
    });
  }
  const result = resultValue as Record<string, unknown>;
  if (result.success !== true) {
    throw toSidecarError(result.error, "OCR failed");
  }

  const metadataValid =
    typeof result.text === "string" &&
    typeof result.engine === "string" &&
    (result.requestedQuality === "fast" ||
      result.requestedQuality === "balanced" ||
      result.requestedQuality === "best") &&
    (result.actualQuality === "fast" ||
      result.actualQuality === "balanced" ||
      result.actualQuality === "best") &&
    (result.device === "cpu" || result.device === "cuda") &&
    typeof result.provider === "string" &&
    typeof result.degraded === "boolean" &&
    Array.isArray(result.warnings) &&
    result.warnings.every((warning) => typeof warning === "string") &&
    (result.runtimeVersion === undefined || typeof result.runtimeVersion === "string") &&
    (result.modelVersion === undefined || typeof result.modelVersion === "string");

  if (!metadataValid) {
    throw new SafeError("OCR runtime returned invalid metadata", {
      kind: "bug",
      code: "OCR_RUNTIME_INVALID_METADATA",
      statusCode: 500,
    });
  }

  if (result.requestedQuality !== quality || result.actualQuality !== quality) {
    throw new SafeError("OCR runtime tier mismatch", {
      kind: "bug",
      code: "OCR_RUNTIME_MISMATCH",
      statusCode: 500,
      cause: new Error(
        `requested ${quality}, reported ${String(result.requestedQuality)}/${String(result.actualQuality)}`,
      ),
    });
  }
  if (Buffer.byteLength(result.text as string, "utf8") > MAX_OCR_OUTPUT_BYTES) {
    throw new SafeError(
      `OCR runtime output exceeds the ${MAX_OCR_OUTPUT_BYTES.toLocaleString("en-US")} byte safety limit`,
      {
        kind: "operational",
        code: "OCR_OUTPUT_TOO_LARGE",
        statusCode: 500,
      },
    );
  }

  return {
    text: result.text as string,
    engine: result.engine as string,
    requestedQuality: quality,
    actualQuality: quality,
    device: result.device as "cpu" | "cuda",
    provider: result.provider as string,
    degraded: result.degraded as boolean,
    warnings: result.warnings as string[],
    ...(typeof result.runtimeVersion === "string" && { runtimeVersion: result.runtimeVersion }),
    ...(typeof result.modelVersion === "string" && { modelVersion: result.modelVersion }),
  };
}

async function withProgressHeartbeat<T>(
  operation: (progress: ProgressCallback | undefined) => Promise<T>,
  onProgress: ProgressCallback | undefined,
  percent: number,
  stage: string,
): Promise<T> {
  if (!onProgress) return operation(undefined);
  let latestPercent = percent;
  let latestStage = stage;
  const relayProgress: ProgressCallback = (nextPercent, nextStage) => {
    latestPercent = nextPercent;
    latestStage = nextStage;
    onProgress(nextPercent, nextStage);
  };
  const heartbeat = setInterval(
    () => onProgress(latestPercent, latestStage),
    OCR_PROGRESS_HEARTBEAT_MS,
  );
  heartbeat.unref();
  try {
    return await operation(relayProgress);
  } finally {
    clearInterval(heartbeat);
  }
}

export async function extractText(
  inputBuffer: Buffer,
  outputDir: string,
  options: OcrOptions = {},
  onProgress?: ProgressCallback,
): Promise<OcrResult> {
  const inputPath = join(outputDir, "input_ocr.png");
  const quality = resolveQuality(options);
  assertFastLanguageSupported(quality, options.language);

  // Normalize the format without discarding source pixels. The old 2048px cap
  // made small text permanently unreadable before either OCR engine saw it.
  const image = sharp(inputBuffer);
  const meta = await image.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels <= 0) {
    throw new ToolInputError("OCR input has invalid image dimensions", {
      code: "IMAGE_UNDECODABLE",
    });
  }
  const maxDimension = options.maxDimension ?? MAX_OCR_INPUT_DIMENSION;
  if (maxDimension > 0 && (width > maxDimension || height > maxDimension)) {
    throw new ToolInputError(
      `OCR input exceeds the ${maxDimension.toLocaleString("en-US")} pixel dimension safety limit`,
      { code: "IMAGE_TOO_LARGE" },
    );
  }
  const maxPixels = options.maxPixels ?? MAX_OCR_INPUT_PIXELS;
  if (maxPixels > 0 && pixels > maxPixels) {
    throw new ToolInputError(
      `OCR input exceeds the ${maxPixels.toLocaleString("en-US")} pixel safety limit`,
      { code: "IMAGE_TOO_LARGE" },
    );
  }
  let recognitionImage: ReturnType<typeof sharp> | undefined;
  let automaticLowContrast = false;
  if (
    quality === "fast" &&
    Math.min(width, height) <= FAST_LOW_CONTRAST_MAX_SHORT_SIDE &&
    Math.max(width, height) <= FAST_LOW_CONTRAST_MAX_LONG_SIDE
  ) {
    const stats = await image.clone().grayscale().stats();
    const luminance = stats.channels[0];
    if (
      luminance &&
      Number.isFinite(luminance.mean) &&
      Number.isFinite(luminance.stdev) &&
      luminance.mean >= FAST_LOW_CONTRAST_MIN_MEAN &&
      luminance.stdev <= FAST_LOW_CONTRAST_MAX_STDEV
    ) {
      // Development receipts showed that a fixed gain with a mean-derived
      // offset recovers faint thermal text without upscaling or threshold
      // artifacts. The strict size/statistics gate leaves ordinary images
      // byte-for-byte equivalent apart from the existing PNG normalization.
      recognitionImage = image
        .clone()
        .grayscale()
        .linear(
          FAST_LOW_CONTRAST_GAIN,
          Math.round(FAST_LOW_CONTRAST_TARGET_BACKGROUND - FAST_LOW_CONTRAST_GAIN * luminance.mean),
        );
      automaticLowContrast = true;
    }
  }
  if (quality === "fast" && options.enhance && !automaticLowContrast) {
    recognitionImage = image.clone().clahe({
      width: Math.max(1, Math.min(256, Math.round(width / 8))),
      height: Math.max(1, Math.min(256, Math.round(height / 8))),
      maxSlope: 2,
    });
  }
  // Stream normalized rasters straight to scratch. When preprocessing is
  // active, preserve an original PNG for auto script-family probes and keep
  // the enhanced raster separate for recognition. This prevents contrast
  // transforms from turning faint Latin noise into false CJK evidence.
  await image.png().toFile(inputPath);
  const recognitionInputPath = recognitionImage
    ? join(outputDir, "input_ocr_recognition.png")
    : inputPath;
  if (recognitionImage) await recognitionImage.png().toFile(recognitionInputPath);

  const selectedLanguage = options.language ?? "auto";
  const canContainCjkSceneText =
    selectedLanguage === "auto" || selectedLanguage === "ja" || selectedLanguage === "zh";
  const fallbackInputProvider =
    quality === "fast" &&
    canContainCjkSceneText &&
    pixels >= FAST_CJK_SCENE_MIN_PIXELS &&
    width >= FAST_CJK_SCENE_MIN_WIDTH &&
    height >= FAST_CJK_SCENE_MIN_HEIGHT
      ? async () => {
          // A whole mixed-polarity scene can hide dense light-on-dark CJK text
          // from Tesseract even when each local band is clean. Split lazily so
          // ordinary and strong primary results pay no extra raster/process cost.
          const splitY = Math.floor(height / 2);
          const paths = [
            join(outputDir, "input_ocr_scene_upper.png"),
            join(outputDir, "input_ocr_scene_lower.png"),
          ] as const;
          await sharp(recognitionInputPath)
            .extract({ left: 0, top: 0, width, height: splitY })
            .png()
            .toFile(paths[0]);
          await sharp(recognitionInputPath)
            .extract({ left: 0, top: splitY, width, height: height - splitY })
            .png()
            .toFile(paths[1]);
          return paths;
        }
      : undefined;
  const denseCjkInputProvider =
    quality === "fast" &&
    canContainCjkSceneText &&
    pixels >= FAST_DENSE_CJK_MIN_PIXELS &&
    pixels <= FAST_DENSE_CJK_MAX_PIXELS &&
    width >= FAST_DENSE_CJK_MIN_WIDTH &&
    height >= FAST_DENSE_CJK_MIN_HEIGHT
      ? async () => {
          // Small, dense CJK boards are the one scene class where a confident
          // sparse fragment can hide most of the page. Build this candidate
          // lazily only after the primary pass is weak; the adaptive runner
          // accepts it only when confidence and recovered coverage both rise.
          const denseCjkInputPath = join(outputDir, "input_ocr_dense_cjk.png");
          await sharp(inputPath)
            .grayscale()
            .clahe({
              width: Math.max(1, Math.min(256, Math.round(width / 8))),
              height: Math.max(1, Math.min(256, Math.round(height / 8))),
              maxSlope: 2,
            })
            .sharpen({ sigma: 1 })
            .png()
            .toFile(denseCjkInputPath);
          return denseCjkInputPath;
        }
      : undefined;

  const megapixels = pixels / 1_000_000;
  const timeout = Math.max(600_000, megapixels * 30 * 1000);

  if (quality === "fast") {
    const result = await withProgressHeartbeat(
      (heartbeatProgress) =>
        runAdaptiveTesseract(inputPath, {
          language: (options.language ?? "auto") as TesseractLanguage,
          ...(automaticLowContrast && { blockLayoutOnly: true }),
          ...(recognitionInputPath !== inputPath && { recognitionInputPath }),
          ...(fallbackInputProvider && { fallbackInputProvider }),
          ...(denseCjkInputProvider && { denseCjkInputProvider }),
          timeoutMs: timeout,
          maxStdoutBytes: MAX_OCR_OUTPUT_BYTES,
          signal: options.signal,
          onProgress: heartbeatProgress,
        }),
      onProgress,
      10,
      "Running Fast OCR",
    );
    return {
      ...result,
      requestedQuality: "fast",
      actualQuality: "fast",
      degraded: false,
      warnings: automaticLowContrast ? ["Applied automatic low-contrast OCR preprocessing."] : [],
    };
  }

  const runtimeOptions = {
    quality,
    ...(options.language !== undefined && { language: options.language }),
    enhance: options.enhance ?? quality === "best",
  };

  onProgress?.(10, "Starting accurate OCR");
  const { result } = await withProgressHeartbeat(
    () =>
      runOcrRuntime("ocr", [inputPath, JSON.stringify(runtimeOptions)], {
        timeoutMs: timeout,
        signal: options.signal,
      }),
    onProgress,
    10,
    "Running accurate OCR",
  );
  onProgress?.(100, "Accurate OCR complete");
  return parseAccurateResult(result, quality);
}

// ── PDF OCR ───────────────────────────────────────────────────────────

export interface PdfOcrOptions {
  quality?: OcrQuality;
  language?: string;
  pages?: string;
  enhance?: boolean;
  /** Most pages a selection may span. Omitted keeps the 50-page default; 0 lifts it. */
  maxPages?: number;
  signal?: AbortSignal;
  /** "pdf" also renders each page with an invisible, selectable text layer (#1044). */
  outputFormat?: "text" | "pdf";
  /** Directory receiving the per-page searchable PDFs, required with outputFormat "pdf". */
  pdfOutputDir?: string;
  /**
   * Called once the accurate runtime's budget is known, just before it starts,
   * with how long the rest of the call may take. The worker moves the job
   * deadline out to it, so JOB_TIMEOUT_LONG_S doesn't cut a long Best run
   * short (#4719).
   */
  onTimeBudget?: (ms: number) => void;
}

// Room past the runtime's own timeout, so that timeout (with its own
// operational message) fires before the job deadline does.
const RUNTIME_SETTLE_MS = 60_000;

/**
 * Wall-clock budget per page for the accurate runtime. QA measured Best at
 * about 40 s a page on a plain scan and 175 s with enhancement on CPU, and a
 * 17-page Best job on 2.3.0 ran past a flat 30 minutes (NODE-4Y, #4439). The
 * job deadline follows it through `onTimeBudget` (#4719).
 */
const ACCURATE_PDF_PAGE_BUDGET_MS: Record<Exclude<OcrQuality, "fast">, number> = {
  balanced: 2 * 60_000,
  best: 5 * 60_000,
};

export function accuratePdfRuntimeTimeoutMs(
  pageCount: number,
  quality: Exclude<OcrQuality, "fast">,
  remainingMs: number,
): number {
  return Math.max(remainingMs, pageCount * ACCURATE_PDF_PAGE_BUDGET_MS[quality]);
}

export interface PdfOcrResult extends OcrExecutionMetadata {
  text: string;
  pages: number;
  /** One-page searchable PDFs in document order, set with outputFormat "pdf". */
  pdfPages?: Array<{ page: number; path: string }>;
}

/** Accurate text layers need a pack that declares the capability (#5891). */
export const SEARCHABLE_PDF_NEEDS_TEXT_LAYER_PACK =
  "Searchable PDF output on the accurate tiers needs a current Accurate OCR pack. Update it in Settings > AI Features, or choose Fast quality.";

/**
 * The accurate runtime writes one searchable PDF per selected page into the
 * output directory it was given. Trust only regular files under that directory,
 * one per prepared page, and keep the aggregate under the Fast tier's limit.
 */
async function readAccuratePdfPages(
  value: unknown,
  expectedPages: number,
  outputDir: string | undefined,
): Promise<Array<{ page: number; path: string }>> {
  const invalid = (detail: string) =>
    new SafeError(`Accurate OCR returned invalid searchable PDF pages: ${detail}`, {
      kind: "bug",
      code: "PDF_OCR_PAGE_MISMATCH",
      statusCode: 500,
    });
  if (outputDir === undefined) throw invalid("no output directory was requested");
  if (!Array.isArray(value) || value.length !== expectedPages) {
    throw invalid(`expected ${expectedPages} page files, received ${String(value)}`);
  }
  const root = `${resolve(outputDir)}${sep}`;
  const seen = new Set<number>();
  const pages: Array<{ page: number; path: string }> = [];
  let totalBytes = 0;
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw invalid("a page entry is not an object");
    }
    const { page, path } = entry as { page?: unknown; path?: unknown };
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || seen.has(page)) {
      throw invalid("a page number is missing, repeated, or not a positive integer");
    }
    if (typeof path !== "string" || !resolve(path).startsWith(root)) {
      throw invalid("a page path is outside the requested output directory");
    }
    seen.add(page);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      throw invalid("a page file is missing");
    }
    totalBytes += size;
    if (totalBytes > MAX_SEARCHABLE_PDF_BYTES) {
      throw new ToolInputError(
        `Searchable PDF exceeded the ${MAX_SEARCHABLE_PDF_BYTES} byte aggregate output limit`,
        { code: "OUTPUT_TOO_LARGE" },
      );
    }
    pages.push({ page, path });
  }
  return pages.sort((left, right) => left.page - right.page);
}

export async function extractPdfText(
  inputPath: string,
  opts: PdfOcrOptions = {},
  onProgress?: ProgressCallback,
): Promise<PdfOcrResult> {
  const quality = opts.quality ?? "fast";
  assertFastLanguageSupported(quality, opts.language);
  if (quality === "fast") {
    const result = await withProgressHeartbeat(
      (heartbeatProgress) =>
        runTesseractPdf(inputPath, dirname(inputPath), {
          pages: opts.pages ?? "all",
          language: (opts.language ?? "auto") as TesseractLanguage,
          enhance: opts.enhance ?? false,
          maxPages: opts.maxPages,
          signal: opts.signal,
          outputFormat: opts.outputFormat,
          pdfOutputDir: opts.pdfOutputDir,
          onProgress: heartbeatProgress,
        }),
      onProgress,
      10,
      "Running Fast PDF OCR",
    );
    return {
      text: result.text,
      pages: result.pages,
      ...(result.pdfPages && { pdfPages: result.pdfPages }),
      engine: result.engine,
      provider: result.provider,
      device: result.device,
      requestedQuality: "fast",
      actualQuality: "fast",
      degraded: false,
      warnings: [],
    };
  }

  const prepared = await withProgressHeartbeat(
    (heartbeatProgress) =>
      preparePdfOcrPages(inputPath, dirname(inputPath), {
        pages: opts.pages ?? "all",
        maxPages: opts.maxPages,
        signal: opts.signal,
        onProgress: heartbeatProgress,
      }),
    onProgress,
    10,
    "Preparing accurate PDF OCR",
  );
  try {
    const runtimeTimeoutMs = accuratePdfRuntimeTimeoutMs(
      prepared.pages.length,
      quality,
      prepared.remainingTimeoutMs(),
    );
    opts.onTimeBudget?.(runtimeTimeoutMs + RUNTIME_SETTLE_MS);
    onProgress?.(50, "Starting accurate PDF OCR");
    const wantsPdf = opts.outputFormat === "pdf";
    const { result } = await withProgressHeartbeat(
      () =>
        runOcrRuntime(
          "ocr_pdf",
          [
            JSON.stringify(prepared.pages),
            JSON.stringify({
              quality,
              language: opts.language ?? "auto",
              enhance: opts.enhance ?? quality === "best",
              maxPages: opts.maxPages,
              ...(wantsPdf && {
                includeLines: true,
                pdfOutputDir: opts.pdfOutputDir,
              }),
            }),
          ],
          { timeoutMs: runtimeTimeoutMs, signal: opts.signal },
        ),
      onProgress,
      50,
      "Running accurate PDF OCR",
    );
    const ocr = parseAccurateResult(result, quality);
    const resultRecord = result as Record<string, unknown>;
    if (resultRecord.pages !== prepared.pages.length) {
      throw new SafeError(
        `PDF OCR runtime page count mismatch: expected ${prepared.pages.length}, received ${String(resultRecord.pages)}`,
        {
          kind: "bug",
          code: "PDF_OCR_PAGE_MISMATCH",
          statusCode: 500,
        },
      );
    }
    const pdfPages = wantsPdf
      ? await readAccuratePdfPages(resultRecord.pdfPages, prepared.pages.length, opts.pdfOutputDir)
      : undefined;
    onProgress?.(100, "Accurate PDF OCR complete");
    return {
      ...ocr,
      pages: resultRecord.pages as number,
      ...(pdfPages && { pdfPages }),
    };
  } finally {
    await prepared.cleanup();
  }
}
