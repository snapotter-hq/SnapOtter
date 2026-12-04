import { MAX_CONTENT_AWARE_RESIZE_PIXELS } from "./constants.js";
import { ToolInputError } from "./tool-errors.js";

/** Seam insertion can add at most this multiple of a source side (#2997). */
export const CONTENT_AWARE_MAX_ENLARGE_RATIO = 2;

export interface ContentAwareTargetOptions {
  width?: number;
  height?: number;
  square?: boolean;
}

export interface ContentAwareTarget {
  width: number;
  height: number;
}

function formatExceededMp(actual: number, limit: number): string {
  const oneDec = actual.toFixed(1);
  if (Number(oneDec) > limit) return oneDec;
  return Math.max(limit + 0.01, Math.round(actual * 100) / 100).toFixed(2);
}

/**
 * Resolve the source-to-target size for a seam-carving run, rejecting a target
 * the engine cannot produce. The input and output pixel caps and the 2x
 * enlargement ceiling all depend on the decoded image, so the route runs this
 * once the upload is decoded and before a job is enqueued (#4366). Pipelines
 * and batch runs skip that hook, so `seamCarve` runs it again in the worker.
 */
export function resolveContentAwareTarget(
  sourceWidth: number,
  sourceHeight: number,
  options: ContentAwareTargetOptions = {},
): ContentAwareTarget {
  const maxMegapixels = MAX_CONTENT_AWARE_RESIZE_PIXELS / 1_000_000;
  const megapixels = (sourceWidth * sourceHeight) / 1_000_000;
  if (megapixels > maxMegapixels) {
    throw new ToolInputError(
      `Image is too large for content-aware resize (${formatExceededMp(megapixels, maxMegapixels)} MP, max ${maxMegapixels} MP). Resize the image to a smaller size first.`,
      { code: "IMAGE_TOO_LARGE" },
    );
  }

  let targetW = options.width ?? sourceWidth;
  let targetH = options.height ?? sourceHeight;
  if (options.square) {
    const shortest = Math.min(
      options.width ?? sourceWidth,
      options.height ?? sourceHeight,
      sourceWidth,
      sourceHeight,
    );
    targetW = shortest;
    targetH = shortest;
  }

  if (targetW * targetH > MAX_CONTENT_AWARE_RESIZE_PIXELS) {
    throw new ToolInputError(
      `Target size ${targetW} x ${targetH} is over the ${MAX_CONTENT_AWARE_RESIZE_PIXELS} pixel (${maxMegapixels} MP) limit for content-aware resize`,
      { code: "RESULT_TOO_LARGE" },
    );
  }

  if (
    (sourceWidth > 0 && targetW > sourceWidth * CONTENT_AWARE_MAX_ENLARGE_RATIO) ||
    (sourceHeight > 0 && targetH > sourceHeight * CONTENT_AWARE_MAX_ENLARGE_RATIO)
  ) {
    throw new ToolInputError(
      `Content-aware resize can enlarge each side by at most ${CONTENT_AWARE_MAX_ENLARGE_RATIO}x (requested ${targetW} x ${targetH} from ${sourceWidth} x ${sourceHeight})`,
      { code: "INVALID_SETTINGS" },
    );
  }

  return { width: targetW, height: targetH };
}
