import { env } from "../config.js";
import { InputValidationError } from "../modality/contract.js";

/**
 * Reverse buffers the whole clip before it writes a frame, so a long input
 * costs memory out of proportion to its size on disk. This cap is the guard;
 * REVERSE_VIDEO_MAX_DURATION_S raises it and 0 lifts it. A probe that reports
 * no duration is let through, and the global MAX_VIDEO_DURATION_S plus the job
 * deadline still bound the run.
 */
export function assertReverseDuration(durationS: number | null | undefined): void {
  const limitS = env.REVERSE_VIDEO_MAX_DURATION_S;
  if (limitS <= 0 || durationS == null || !Number.isFinite(durationS) || durationS <= limitS) {
    return;
  }
  throw new InputValidationError(
    `Reverse is limited to clips up to ${limitS}s (this clip is ${Math.round(durationS)}s). Raise REVERSE_VIDEO_MAX_DURATION_S for a longer clip, or set it to 0 for no limit.`,
  );
}
