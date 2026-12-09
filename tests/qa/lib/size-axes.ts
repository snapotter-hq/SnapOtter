/**
 * Fixture-aware clamping for enlargement-capped size axes.
 *
 * content-aware-resize's schema accepts any width and height up to the decoder
 * ceiling, but the engine refuses a target more than 2x the source on either
 * side (#2997). The pairwise axes are derived from the schema and know nothing
 * about the file the sweep will feed it, so they ask for 8192 from a 640 px
 * source and the route answers a correct 400. Clamping keeps the case a real
 * success instead of a guaranteed rejection (#5415).
 */

import { CONTENT_AWARE_MAX_ENLARGE_RATIO } from "../../../packages/shared/src/content-aware-limits.js";
import type { PictAxis } from "../../helpers/zod-pict.js";

export interface SourceSize {
  width: number;
  height: number;
}

/** Axis keys the per-side enlargement ceiling applies to. */
export const ENLARGE_AXIS_KEYS: ReadonlySet<string> = new Set(["width", "height"]);

/**
 * Replaces width and height values above `maxRatio` times the source with that
 * ceiling. Values at or below it are untouched, so a case that asks for a
 * downscale stays a downscale. Several out-of-range values can collapse onto
 * the same ceiling; they are kept as duplicates because the pairwise generator
 * indexes by position and shrinking an axis would reshuffle every other
 * tool's cases.
 */
export function clampEnlargeAxesToSource(
  axes: PictAxis[],
  source: SourceSize | null,
  maxRatio: number = CONTENT_AWARE_MAX_ENLARGE_RATIO,
): PictAxis[] {
  if (!source || !(source.width > 0) || !(source.height > 0)) return axes;
  const limits: Record<string, number> = {
    width: Math.floor(source.width * maxRatio),
    height: Math.floor(source.height * maxRatio),
  };
  return axes.map((axis) => {
    const limit = limits[axis.key];
    if (limit === undefined) return axis;
    return {
      ...axis,
      values: axis.values.map((value) =>
        typeof value === "number" && Number.isFinite(value) && value > limit ? limit : value,
      ),
    };
  });
}
