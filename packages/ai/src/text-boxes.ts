import { join } from "node:path";
import { ToolInputError } from "@snapotter/shared";
import sharp from "sharp";
import { MAX_OCR_INPUT_DIMENSION, MAX_OCR_INPUT_PIXELS, type OcrQuality } from "./ocr.js";
import { runOcrRuntime } from "./ocr-runtime-dispatcher.js";
import { runTesseract, type TesseractLanguage } from "./tesseract.js";

/** A rectangle of detected text in the pixels of the image that was scanned. */
export interface TextBox {
  left: number;
  top: number;
  width: number;
  height: number;
  /** 0-100. The accurate runtime reports lines without a score, so they read 100. */
  confidence: number;
}

export interface DetectTextBoxesOptions {
  quality?: OcrQuality;
  language?: string;
  maxPixels?: number;
  signal?: AbortSignal;
}

export interface DetectedTextBoxes {
  boxes: TextBox[];
  width: number;
  height: number;
}

const TSV_HEADER =
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
// The Fast tier shares the OCR tool's wall-clock budget formula.
const MIN_TIMEOUT_MS = 600_000;
const TIMEOUT_MS_PER_MEGAPIXEL = 30_000;

/** Word boxes from Tesseract TSV. Rows without text or with no confidence are layout noise. */
export function parseTesseractWordBoxes(tsv: string): TextBox[] {
  const rows = tsv.split(/\r?\n/u);
  if (rows[0] !== TSV_HEADER) throw new Error("Tesseract returned malformed TSV output");
  const boxes: TextBox[] = [];
  for (const row of rows.slice(1)) {
    if (!row) continue;
    const fields = row.split("\t");
    if (fields.length < 12 || fields[0] !== "5") continue;
    const [left, top, width, height, confidence] = fields.slice(6, 11).map(Number);
    const text = fields.slice(11).join("\t").trim();
    if (!text || ![left, top, width, height, confidence].every(Number.isFinite)) continue;
    if (confidence < 0 || width <= 0 || height <= 0) continue;
    boxes.push({ left, top, width, height, confidence });
  }
  return boxes;
}

/**
 * Bounding boxes of the accurate runtime's line polygons, skipping any it can't read.
 *
 * Polygons are already in pixels of the image that was sent, so they are used
 * as is. The runtime never rescales its input: it tiles anything over
 * MAX_DETECTOR_TILE_SIDE and shifts each tile's polygons back by the tile
 * offset (`_translate_line`, packages/ai/python/ocr_runtime.py), its variants
 * only rotate or enhance, and `_line_geometry` maps a rotated variant back onto
 * the original raster before reporting `width`, `height` and the polygons.
 */
export function parseRuntimeLineBoxes(lines: unknown): TextBox[] {
  if (!Array.isArray(lines)) return [];
  const boxes: TextBox[] = [];
  for (const line of lines) {
    const polygon = (line as { polygon?: unknown } | null)?.polygon;
    if (!Array.isArray(polygon) || polygon.length === 0) continue;
    const points = polygon as unknown[];
    if (
      !points.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n)))
    ) {
      continue;
    }
    const xs = (points as number[][]).map((p) => p[0]);
    const ys = (points as number[][]).map((p) => p[1]);
    const left = Math.floor(Math.min(...xs));
    const top = Math.floor(Math.min(...ys));
    const width = Math.ceil(Math.max(...xs)) - left;
    const height = Math.ceil(Math.max(...ys)) - top;
    if (width <= 0 || height <= 0) continue;
    boxes.push({ left, top, width, height, confidence: 100 });
  }
  return boxes;
}

/**
 * Where text sits in an image. The Fast tier reads Tesseract's word boxes; the
 * Balanced and Best tiers read the accurate runtime's line polygons, so they
 * need the OCR pack. Boxes are in the pixels of `inputBuffer`.
 */
export async function detectTextBoxes(
  inputBuffer: Buffer,
  outputDir: string,
  options: DetectTextBoxesOptions = {},
): Promise<DetectedTextBoxes> {
  const quality = options.quality ?? "fast";
  const meta = await sharp(inputBuffer).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const pixels = width * height;
  if (!Number.isSafeInteger(pixels) || pixels <= 0) {
    throw new ToolInputError("Text detection input has invalid image dimensions", {
      code: "IMAGE_UNDECODABLE",
    });
  }
  const maxPixels = options.maxPixels ?? MAX_OCR_INPUT_PIXELS;
  if ((maxPixels > 0 && pixels > maxPixels) || Math.max(width, height) > MAX_OCR_INPUT_DIMENSION) {
    throw new ToolInputError("This image is too large for text detection", {
      code: "IMAGE_TOO_LARGE",
    });
  }

  const inputPath = join(outputDir, "input_text_boxes.png");
  await sharp(inputBuffer).png().toFile(inputPath);
  const timeoutMs = Math.max(MIN_TIMEOUT_MS, (pixels / 1_000_000) * TIMEOUT_MS_PER_MEGAPIXEL);

  if (quality === "fast") {
    // Sparse-text mode (11) finds scattered watermark words that block layout would skip.
    const result = await runTesseract(inputPath, {
      language: (options.language ?? "en") as TesseractLanguage,
      pageSegmentationMode: 11,
      outputFormat: "tsv",
      timeoutMs,
      maxStdoutBytes: 16_000_000,
      signal: options.signal,
    });
    return { boxes: parseTesseractWordBoxes(result.text), width, height };
  }

  const { result } = await runOcrRuntime(
    "ocr",
    [
      inputPath,
      JSON.stringify({
        quality,
        language: options.language ?? "auto",
        enhance: false,
        includeLines: true,
      }),
    ],
    { timeoutMs, signal: options.signal },
  );
  const payload = result as { success?: unknown; lines?: unknown } | null;
  if (payload?.success !== true) throw new Error("Accurate OCR could not locate text");
  return { boxes: parseRuntimeLineBoxes(payload.lines), width, height };
}
