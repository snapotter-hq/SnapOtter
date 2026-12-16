import { MAX_CONTENT_AWARE_RESIZE_PIXELS } from "./constants.js";
import { ToolInputError } from "./tool-errors.js";

/** Seam insertion can add at most this multiple of a source side (#2997). */
export const CONTENT_AWARE_MAX_ENLARGE_RATIO = 2;

/** Floor for the caire timeout, so a tiny image still gets a usable budget. */
export const CONTENT_AWARE_TIMEOUT_MIN_MS = 120_000;

/**
 * Default seconds added to the caire timeout per source megapixel.
 *
 * caire recomputes the full Sobel energy map for every seam it removes, so a
 * carve costs roughly (source pixels x seams removed), not just pixels. The
 * old 10 s/MP was calibrated for a fast host and only looked adequate because
 * the 120 s floor covered small carves: a 12 MP width-only request is a
 * 1000x3000 carve of 600 seams, which measured 81 s on the fleet GPU host and
 * 857 s on a 4-core laptop (71 s/MP). 80 s/MP is the value the CI integration
 * shards already used (#6105) and clears that laptop; operators on slower
 * hosts raise it (#6137).
 */
export const CONTENT_AWARE_TIMEOUT_S_PER_MP = 80;

export interface ContentAwareTargetOptions {
  width?: number;
  height?: number;
  square?: boolean;
}

export interface ContentAwareTarget {
  width: number;
  height: number;
}

export interface ContentAwareLimits {
  /**
   * Largest width x height, in pixels, accepted as input or output. 0 lifts
   * the cap. Defaults to MAX_CONTENT_AWARE_RESIZE_PIXELS when unset.
   */
  maxPixels?: number;
}

function formatExceededMp(actual: number, limit: number): string {
  const oneDec = actual.toFixed(1);
  if (Number(oneDec) > limit) return oneDec;
  return Math.max(limit + 0.01, Math.round(actual * 100) / 100).toFixed(2);
}

function resolveMaxPixels(limits: ContentAwareLimits): number {
  const maxPixels = limits.maxPixels ?? MAX_CONTENT_AWARE_RESIZE_PIXELS;
  return Number.isFinite(maxPixels) && maxPixels > 0 ? maxPixels : 0;
}

/**
 * Resolve the source-to-target size for a seam-carving run, rejecting a target
 * the engine cannot produce. The input and output pixel caps and the 2x
 * enlargement ceiling all depend on the decoded image, so the route runs this
 * once the upload is decoded and before a job is enqueued (#4366). Pipelines
 * and batch runs skip that hook, so `seamCarve` runs it again in the worker.
 *
 * `limits.maxPixels` is the operator setting (#4365); 0 lifts the pixel cap.
 * The 2x enlargement ceiling and the decoder's 16383-per-side ceiling stay.
 */
export function resolveContentAwareTarget(
  sourceWidth: number,
  sourceHeight: number,
  options: ContentAwareTargetOptions = {},
  limits: ContentAwareLimits = {},
): ContentAwareTarget {
  const maxPixels = resolveMaxPixels(limits);
  const maxMegapixels = maxPixels / 1_000_000;
  const megapixels = (sourceWidth * sourceHeight) / 1_000_000;
  if (maxPixels > 0 && megapixels > maxMegapixels) {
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

  if (maxPixels > 0 && targetW * targetH > maxPixels) {
    throw new ToolInputError(
      `Target size ${targetW} x ${targetH} is over the ${maxPixels} pixel (${maxMegapixels} MP) limit for content-aware resize`,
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

/**
 * The caire deadline for a source of `pixels` pixels, in milliseconds.
 *
 * The default of 10 s per megapixel (with a 120 s floor) is the formula the
 * tool shipped with. `secondsPerMegapixel` is operator-configurable (#4365);
 * 0 or any negative value means no per-image timeout, leaving the job
 * deadline (JOB_TIMEOUT_LONG_S) as the only bound.
 */
export function resolveContentAwareTimeoutMs(
  pixels: number,
  secondsPerMegapixel: number = CONTENT_AWARE_TIMEOUT_S_PER_MP,
): number {
  if (!Number.isFinite(secondsPerMegapixel) || secondsPerMegapixel <= 0) return 0;
  const megapixels = Number.isFinite(pixels) && pixels > 0 ? pixels / 1_000_000 : 0;
  return Math.ceil(Math.max(CONTENT_AWARE_TIMEOUT_MIN_MS, megapixels * secondsPerMegapixel * 1000));
}
