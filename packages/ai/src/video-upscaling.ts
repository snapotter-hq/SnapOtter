import { ToolInputError } from "@snapotter/shared";
import {
  type ProgressCallback,
  parseStdoutJson,
  runPythonWithProgress,
  toSidecarError,
} from "./bridge.js";

export interface UpscaleFramesOptions {
  scale: number;
  /** Frames in the input directory; sizes the sidecar timeout. */
  frames: number;
  signal?: AbortSignal;
}

export interface UpscaleFramesResult {
  frames: number;
  width: number;
  height: number;
}

/**
 * Per-frame budget for the whole-clip sidecar call. The call is one dispatcher
 * request, so its timeout has to cover every frame: the default 600s ceiling
 * would kill a long clip and take the shared sidecar down with it. Real-ESRGAN
 * x4 on a GPU is about a second per 1080p frame, so 4s is slack for a slow card
 * and 4x output.
 */
const PER_FRAME_MS = 4_000;
const MIN_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 7_200_000;

export function upscaleFramesTimeoutMs(frames: number): number {
  const n = frames > 0 ? frames : 1;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, n * PER_FRAME_MS));
}

/**
 * Upscale every PNG in `framesDir` into `outDir` with one loaded Real-ESRGAN
 * model. Input frames are deleted as they are consumed. Progress arrives per
 * frame on `onProgress` as 5..95.
 */
export async function upscaleFrames(
  framesDir: string,
  outDir: string,
  options: UpscaleFramesOptions,
  onProgress?: ProgressCallback,
): Promise<UpscaleFramesResult> {
  const { stdout } = await runPythonWithProgress(
    "upscale_video.py",
    [framesDir, outDir, JSON.stringify({ scale: options.scale })],
    {
      onProgress,
      timeout: upscaleFramesTimeoutMs(options.frames),
      signal: options.signal,
    },
  );
  const result = parseStdoutJson(stdout);
  if (!result.success) {
    if (
      typeof result.error === "string" &&
      result.error.startsWith("Video upscaling needs a GPU")
    ) {
      throw new ToolInputError(result.error, { code: "UPSCALE_VIDEO_GPU_REQUIRED" });
    }
    throw toSidecarError(result.error, "Video upscaling failed");
  }
  return { frames: result.frames, width: result.width, height: result.height };
}
