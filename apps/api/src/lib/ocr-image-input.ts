import { MAX_OCR_INPUT_DIMENSION, MAX_OCR_INPUT_PIXELS } from "@snapotter/ai";
import type { PreparedInput } from "../modality/contract.js";
import { inputHandlerFor } from "../modality/input-handler.js";

export interface OcrIngressImageLimits {
  /** 0 removes the OCR-specific pixel cap; omitted keeps the shared default. */
  maxPixels?: number;
  maxDimension?: number;
}

/** Safely normalize an image before an OCR batch or pipeline stores it. */
export function prepareOcrIngressImage(
  input: Buffer,
  filename: string,
  scratchDir: string,
  limits: OcrIngressImageLimits = {},
): Promise<PreparedInput> {
  const maxPixels = limits.maxPixels ?? MAX_OCR_INPUT_PIXELS;
  return inputHandlerFor("image").prepare(input, filename, {
    scratchDir,
    maxDimension: limits.maxDimension ?? MAX_OCR_INPUT_DIMENSION,
    maxPixels: maxPixels > 0 ? maxPixels : undefined,
  });
}
