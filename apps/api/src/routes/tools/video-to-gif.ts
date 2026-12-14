import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  assertStartWithinDuration,
  formatFfmpegSeconds,
  runMediaTool,
} from "../../lib/media-tool.js";
import { createToolRoute } from "../tool-factory.js";

export const videoToGifSettingsSchema = z.object({
  fps: z.number().int().min(1).max(30).default(12),
  width: z.number().int().min(64).max(1280).default(480),
  startS: z.number().finite().min(0).default(0),
  durationS: z.number().positive().max(60).default(5),
});

/**
 * Frames in a durationS clip at fps, never fewer than one. The epsilon keeps
 * float noise (0.1 * 30 is 3.0000000000000004) from adding a frame.
 */
export function gifFrameCount(durationS: number, fps: number): number {
  return Math.max(1, Math.ceil(durationS * fps - 1e-9));
}

/**
 * Seconds of clip the GIF covers: the requested duration, cut short where the
 * source's video ends. The filter graph pads the end with the last frame so a
 * start after the last frame still has a picture, and this keeps that padding
 * from showing up as a frozen tail on an ordinary clip. An unknown source
 * duration leaves the request as is.
 */
export function gifWindowS(
  startS: number,
  durationS: number,
  sourceDurationS: number | null,
): number {
  if (sourceDurationS === null) return durationS;
  return Math.min(durationS, sourceDurationS - startS);
}

export function registerVideoToGif(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "video-to-gif",
    settingsSchema: videoToGifSettingsSchema,
    // The intake probe already read the duration, so a start past the end is
    // refused before enqueue instead of failing the job a client must poll.
    preValidate: ({ inputs, settings }) => {
      assertStartWithinDuration(settings.startS, inputs[0]?.durationS ?? null);
    },
    process: async () => {
      throw new Error("video-to-gif is v2-only");
    },
    processV2: async (ctx) => {
      const settings = videoToGifSettingsSchema.parse(ctx.settings);
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}.gif`;

      const { outPath } = await runMediaTool(ctx, outName, (inPath, out, info) => {
        // Batch and pipeline runs skip preValidate, so keep the guard here too.
        assertStartWithinDuration(settings.startS, info.durationS);
        // Trim inside the filter graph rather than with -ss. An output-side
        // -ss runs after the fps filter, whose frame grid starts at 0, so a
        // start between two output frames got none of them (#6275). Trimming
        // first, then resetting timestamps, starts the grid at the requested
        // start. Seeking on the input side instead relies on a keyframe index
        // that FLV and other legacy containers often lack (exit 234).
        // tpad clones the last frame so a start that lands after the last
        // decoded frame, but before the container's end, still has a picture.
        // Bound the clip by frame count rather than -t: a window shorter than
        // the gap before the first frame still yields one frame (#6010).
        // The video can stop before the container does when the audio runs
        // longer. A start in that audio-only tail is pulled back to the end of
        // the video, where the tpad clone gives it the last picture (#6282).
        const videoEndS = info.video?.durationS ?? info.durationS;
        const startS = videoEndS === null ? settings.startS : Math.min(settings.startS, videoEndS);
        const windowS = gifWindowS(startS, settings.durationS, videoEndS);
        return [
          "-fflags",
          "+genpts",
          "-i",
          inPath,
          "-frames:v",
          String(gifFrameCount(windowS, settings.fps)),
          "-vf",
          `tpad=stop_mode=clone:stop_duration=1,trim=start=${formatFfmpegSeconds(startS)},setpts=PTS-STARTPTS,fps=${settings.fps},scale=${settings.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
          out,
        ];
      });
      return { scratchPath: outPath, filename: outName, contentType: "image/gif" };
    },
  });
}
