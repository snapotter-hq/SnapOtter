/**
 * Fixture-aware clamping for content-aware-resize size axes.
 *
 * content-aware-resize's schema accepts any width and height up to the decoder
 * ceiling, but the engine has two limits the schema cannot express:
 *
 *   - it refuses a target more than 2x the source on either side (#2997), and
 *   - caire panics ("index out of range") when one side is clamped to a handful
 *     of pixels while the other is enlarged. A 1 x 852 target from a 640 x 426
 *     source is schema-valid and within 2x, and still crashes the engine.
 *
 * The pairwise axes come from the schema and know nothing about the file the
 * sweep will feed it, so both limits are clamped here. The floor is a quarter
 * of the source side, which is the engine's own pre-resize threshold; a target
 * below that is not a meaningful positive case, and a narrower one still gets
 * exercised by the canonical width-50 case (#5415).
 */

import { CONTENT_AWARE_MAX_ENLARGE_RATIO } from "../../../packages/shared/src/content-aware-limits.js";
import type { PictAxis } from "../../helpers/zod-pict.js";

export interface SourceSize {
  width: number;
  height: number;
}

/** Axis keys the per-side size limits apply to. */
export const SIZE_AXIS_KEYS: ReadonlySet<string> = new Set(["width", "height"]);

/**
 * Smallest fraction of a source side the pairwise matrix asks for. Matches the
 * engine's pre-resize threshold, below which caire's seam loop is unstable.
 */
export const MIN_SIZE_SOURCE_RATIO = 0.25;

/**
 * Pulls width and height values inside `[quarter of source, maxRatio of source]`.
 * Values already inside the band are untouched. Several out-of-range values
 * can collapse onto the same bound; they are kept as duplicates because the
 * pairwise generator indexes by position and shrinking an axis would reshuffle
 * every other tool's cases.
 */
export function clampSizeAxesToSource(
  axes: PictAxis[],
  source: SourceSize | null,
  maxRatio: number = CONTENT_AWARE_MAX_ENLARGE_RATIO,
): PictAxis[] {
  if (!source || !(source.width > 0) || !(source.height > 0)) return axes;
  const bounds: Record<string, { min: number; max: number }> = {
    width: {
      min: Math.max(1, Math.floor(source.width * MIN_SIZE_SOURCE_RATIO)),
      max: Math.floor(source.width * maxRatio),
    },
    height: {
      min: Math.max(1, Math.floor(source.height * MIN_SIZE_SOURCE_RATIO)),
      max: Math.floor(source.height * maxRatio),
    },
  };
  return axes.map((axis) => {
    const bound = bounds[axis.key];
    if (bound === undefined) return axis;
    return {
      ...axis,
      values: axis.values.map((value) => {
        if (typeof value !== "number" || !Number.isFinite(value)) return value;
        if (value < bound.min) return bound.min;
        if (value > bound.max) return bound.max;
        return value;
      }),
    };
  });
}
