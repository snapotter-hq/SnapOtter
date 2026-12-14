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
        // Place -ss AFTER -i (output-side seeking) so ffmpeg decodes from
        // the start.  Input-side seeking relies on a keyframe index which FLV
        // (and some other legacy containers) often lack, causing zero decoded
        // frames and exit 234.
        // Bound the clip by frame count rather than -t: the fps filter emits
        // frames at a fixed rate, so the count is the duration, and a window
        // shorter than the gap before the first frame still yields one frame
        // instead of an empty GIF (#6010).
        return [
          "-fflags",
          "+genpts",
          "-i",
          inPath,
          "-ss",
          formatFfmpegSeconds(settings.startS),
          "-frames:v",
          String(gifFrameCount(settings.durationS, settings.fps)),
          "-vf",
          `fps=${settings.fps},scale=${settings.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
          out,
        ];
      });
      return { scratchPath: outPath, filename: outName, contentType: "image/gif" };
    },
  });
}
