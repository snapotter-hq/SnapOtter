import { type HwAccelStatus, hwAccelStatus } from "@snapotter/media-engine";
import { stripInternalPaths } from "./errors.js";

/**
 * Hardware-encoding status for the admin health payload (#1093).
 *
 * `hwAccelStatus` reads `ffmpeg -encoders` and trial-encodes each listed
 * hardware encoder once per process, then caches the result. Startup runs it
 * before the route can be reached, so a health request only reads that cache
 * and never spawns ffmpeg.
 *
 * `probeError` can carry the resolved ffmpeg path. The health endpoint is
 * admin-scoped, but the same payload shape tends to get reused in support
 * bundles, so scrub it like every other surfaced subprocess message.
 */
export function mediaHealth(): HwAccelStatus {
  const status = hwAccelStatus();
  if (status.probeError === null) return status;
  return { ...status, probeError: stripInternalPaths(status.probeError) };
}
