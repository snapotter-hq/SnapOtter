import { MAX_OCR_INPUT_DIMENSION, MAX_OCR_INPUT_PIXELS } from "@snapotter/ai";
import type { FastifyBaseLogger } from "fastify";
import sharp from "sharp";
import { InputValidationError } from "../modality/contract.js";
import { assertImageWithinLimits } from "../modality/image-input.js";
import { getObjectSize, getObjectStream } from "./object-storage.js";

/**
 * Enough of an image for sharp to read its header without decoding pixels.
 * Dimensions live near the start for every format OCR accepts; a header that
 * needs more than this falls through to the worker's own guard.
 */
const OCR_INGRESS_HEADER_BYTES = 1024 * 1024;

export interface OcrIngressRejection {
  status: number;
  body: { error: string; code?: string };
}

/**
 * Refuse an over-limit OCR upload at submit time instead of queueing a job that
 * fails with the same message later (#4425). Reads only the stored header, so
 * a large upload is not pulled into memory twice. Returns null when the header
 * is unreadable or names no dimensions: those stay the worker's problem.
 */
export async function validateStagedOcrImage(opts: {
  key: string;
  /** 0 removes the OCR-specific pixel cap. */
  maxPixels?: number;
  maxDimension?: number;
  log?: FastifyBaseLogger;
}): Promise<OcrIngressRejection | null> {
  const header = await readHeader(opts.key);
  if (header.length === 0) return null;

  let width: number | undefined;
  let height: number | undefined;
  try {
    const meta = await sharp(header, { limitInputPixels: false }).metadata();
    width = meta.width;
    height = meta.height;
  } catch (err) {
    opts.log?.warn({ err, key: opts.key }, "OCR ingress could not read the image header");
    return null;
  }

  const maxPixels = opts.maxPixels ?? MAX_OCR_INPUT_PIXELS;
  try {
    assertImageWithinLimits(
      width,
      height,
      maxPixels > 0 ? maxPixels : undefined,
      opts.maxDimension ?? MAX_OCR_INPUT_DIMENSION,
    );
    return null;
  } catch (err) {
    if (!(err instanceof InputValidationError)) throw err;
    return {
      status: err.statusCode,
      body: { error: err.message, code: err.code ?? "IMAGE_TOO_LARGE" },
    };
  }
}

async function readHeader(key: string): Promise<Buffer> {
  const size = await getObjectSize(key);
  if (size <= 0) return Buffer.alloc(0);
  const end = Math.min(size, OCR_INGRESS_HEADER_BYTES) - 1;
  const chunks: Buffer[] = [];
  for await (const chunk of await getObjectStream(key, { start: 0, end })) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}
