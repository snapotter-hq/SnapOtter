import { ToolInputError } from "@snapotter/shared";
import { env } from "../config.js";
import { getFirstMissingBundleForTool } from "./feature-status.js";

export interface VideoUpscaleProbe {
  width?: number | null;
  height?: number | null;
  durationS?: number | null;
  fps?: number | null;
}

/** A clip cut to the limit probes a little over it once audio padding is counted. */
const DURATION_SLACK_S = 0.5;

export const VIDEO_UPSCALE_GPU_MESSAGE =
  "Video upscaling needs a GPU, and this server has none available. A CPU run would not finish in any useful time. Use a host with an NVIDIA GPU, or upscale single frames with the Upscale tool.";

/**
 * Refuses when this host lacks a bundle the video sidecar needs. The sidecar
 * always runs here, so a bundle installed only on a remote AI worker does not
 * count; the HTTP route answers the same case with a 409 before it gets here.
 */
export function assertVideoUpscaleBundleInstalled(): void {
  const missing = getFirstMissingBundleForTool("upscale-video", { includeRemote: false });
  if (missing) {
    throw new ToolInputError(
      `Video upscaling runs on this server, not on a remote AI worker, and the "${missing}" feature is not installed here. Install it on this server first.`,
      { code: "FEATURE_NOT_INSTALLED" },
    );
  }
}

/** Frames the decoder may emit: one past the cap, so an overrun is detectable. 0 = no cap. */
export function decodeFrameBudget(): number {
  const cap = env.VIDEO_UPSCALE_MAX_FRAMES;
  return cap > 0 ? cap + 1 : 0;
}

export function assertVideoUpscaleFrameCount(frames: number): void {
  const cap = env.VIDEO_UPSCALE_MAX_FRAMES;
  if (cap > 0 && frames > cap) {
    throw new ToolInputError(
      `Video upscaling is limited to ${cap} frames per clip. Trim the clip or lower its frame rate first, or raise VIDEO_UPSCALE_MAX_FRAMES.`,
      { code: "UPSCALE_VIDEO_LIMIT" },
    );
  }
}

/**
 * Refuses a clip the sidecar could not finish before it starts a job: no GPU,
 * too long, too many frames, or frames that would come out too large. Unknown
 * fields are let through, and the frame count taken from the decoder backs up
 * a probe that reported nothing.
 */
export function assertVideoUpscaleAllowed(
  probe: VideoUpscaleProbe,
  scale: number,
  gpuAvailable: boolean,
): void {
  if (!gpuAvailable)
    throw new ToolInputError(VIDEO_UPSCALE_GPU_MESSAGE, { code: "UPSCALE_VIDEO_GPU_REQUIRED" });

  const maxDurationS = env.VIDEO_UPSCALE_MAX_DURATION_S;
  const { durationS, fps, width, height } = probe;
  if (
    maxDurationS > 0 &&
    durationS != null &&
    Number.isFinite(durationS) &&
    durationS > maxDurationS + DURATION_SLACK_S
  ) {
    throw new ToolInputError(
      `Video upscaling is limited to clips up to ${maxDurationS}s (this clip is ${Math.round(durationS)}s). Trim it first, or raise VIDEO_UPSCALE_MAX_DURATION_S.`,
      { code: "UPSCALE_VIDEO_LIMIT" },
    );
  }

  if (durationS != null && fps != null && Number.isFinite(durationS) && Number.isFinite(fps)) {
    // The duration check above forgives DURATION_SLACK_S, so the estimate stops
    // at the cap: a clip cut to the limit must not trip the frame count on the
    // same padding.
    const effectiveS = maxDurationS > 0 ? Math.min(durationS, maxDurationS) : durationS;
    assertVideoUpscaleFrameCount(Math.ceil(effectiveS * fps));
  }

  const maxPixels = env.VIDEO_UPSCALE_MAX_OUTPUT_PIXELS;
  if (maxPixels > 0 && width && height && width * height * scale * scale > maxPixels) {
    throw new ToolInputError(
      `A ${scale}x upscale would make ${width * scale}x${height * scale} frames, over the ${maxPixels.toLocaleString("en-US")} pixel limit. Use a smaller scale or clip, or raise VIDEO_UPSCALE_MAX_OUTPUT_PIXELS.`,
      { code: "UPSCALE_VIDEO_LIMIT" },
    );
  }
}
