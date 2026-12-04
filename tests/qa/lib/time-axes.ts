/**
 * Fixture-aware clamping for time-offset settings axes.
 *
 * The QA pairwise axes are derived from each tool's Zod schema, which knows
 * nothing about the length of the file the sweep will feed it. video-to-gif's
 * startS axis is [0, 50, 100, null] whatever the fixture is, so against a 30 s
 * (or 1 s) clip the sweep asks for a start past the end and the route correctly
 * refuses it (#4704). Clamping only the values that exceed the fixture keeps a
 * real start in the matrix instead of turning the case into a guaranteed
 * rejection.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { PictAxis } from "../../helpers/zod-pict.js";

const run = promisify(execFile);

/** Schema fields that are offsets into the input, not lengths or coordinates. */
export const START_AXIS_KEYS: ReadonlySet<string> = new Set(["startS", "cutStartS"]);

/**
 * Duration of a media fixture in seconds, or null when ffprobe cannot read it.
 * The sweep already needs ffprobe to inspect media outputs, so a null here
 * means the fixture is not media rather than that the tool is unusable.
 */
export async function probeMediaDurationS(path: string): Promise<number | null> {
  try {
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      path,
    ]);
    const seconds = Number(stdout.trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

/**
 * Replaces start offsets past the fixture with one that stays in its first
 * quarter. A quarter is conservative on purpose: at the lowest fps the axes can
 * carry (1), an offset near the end leaves ffmpeg no frame to encode and it
 * exits 234, so a clamp that only avoids `startS >= duration` would trade one
 * false failure for another. Values at or below the limit are untouched.
 *
 * Several out-of-range values collapse onto the same in-range one. They are
 * kept as duplicates rather than deduplicated: the pairwise generator indexes
 * by position, so shrinking an axis would reshuffle every other tool's cases,
 * turning combos that were refused at ingress into worker failures.
 */
export function clampStartAxesToDuration(axes: PictAxis[], durationS: number | null): PictAxis[] {
  if (durationS === null || !Number.isFinite(durationS) || durationS <= 0) return axes;
  const limit = Number((durationS / 4).toFixed(3));
  return axes.map((axis) => {
    if (!START_AXIS_KEYS.has(axis.key)) return axis;
    const values = axis.values.map((value) =>
      typeof value === "number" && Number.isFinite(value) && value > limit ? limit : value,
    );
    return { ...axis, values };
  });
}
