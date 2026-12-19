import { stat } from "node:fs/promises";
import {
  resolveEncoder,
  videoBitrateArgs,
  videoCodecArgs,
  withVaapiEncodeArgs,
} from "@snapotter/media-engine";
import { kbToBytes, ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { mp4TimescaleArgs, runMediaTool } from "../../lib/media-tool.js";
import { createToolRoute } from "../tool-factory.js";

// Mirrors the image "compress" tool: compress by a quality level or to a target
// file size. Quality mode maps its three levels onto CRF and is unchanged.
// Target-size mode turns the byte budget into a video bitrate, splits off the
// audio track's share, and encodes once. A second pass at a rate scaled by the
// measured overshoot handles the bytes the estimate missed; a target too small
// for a usable bitrate is refused instead of producing a slideshow (#1060).
const settingsSchema = z
  .object({
    mode: z.enum(["quality", "targetSize"]).default("quality"),
    quality: z.enum(["light", "balanced", "strong"]).default("balanced"),
    resolution: z.enum(["original", "1080p", "720p", "480p"]).default("original"),
    targetSizeKb: z.number().positive().finite().optional(),
  })
  .refine((s) => s.mode !== "targetSize" || s.targetSizeKb !== undefined, {
    message: "targetSizeKb is required when mode is targetSize",
    path: ["targetSizeKb"],
  });

const CRF: Record<string, number> = {
  light: 23,
  balanced: 28,
  strong: 33,
};

const TARGET_HEIGHT: Record<string, number> = {
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
};

/** Matches the `-b:a` below, so the audio share of the budget is a known constant. */
const AUDIO_BITRATE_BPS = 96_000;

/**
 * Below this the picture stops being video: at 100 kbps a 720p frame has
 * barely enough bits for its motion vectors. A target that cannot fund it is
 * a request the tool answers instead of quietly shipping a slideshow.
 */
const MIN_VIDEO_BITRATE_BPS = 100_000;

/**
 * The share of the budget the video bitrate may claim. The rest covers mp4
 * muxing (moov, faststart copy) and the encoder's own overshoot on a short
 * clip. 5% under is invisible on a 1 GB target and buys the cap headroom on a
 * 10 MB one.
 */
const BUDGET_HEADROOM = 0.95;

/**
 * Video bitrate that should land a clip of `durationS` at or under
 * `targetBytes`, with the audio track's fixed share subtracted. Exported so a
 * test can pin the arithmetic without an encode.
 */
export function videoBitrateForTarget(
  targetBytes: number,
  durationS: number | null,
  hasAudio: boolean,
  factor = 1,
): number {
  if (durationS === null || !Number.isFinite(durationS) || durationS <= 0) {
    throw new ToolInputError(
      "This video has no readable duration, so a target file size cannot be planned.",
      { code: "MEDIA_UNDECODABLE" },
    );
  }
  const audioBps = hasAudio ? AUDIO_BITRATE_BPS : 0;
  const totalBps = (targetBytes * 8 * BUDGET_HEADROOM) / durationS;
  const videoBps = Math.floor((totalBps - audioBps) * factor);
  if (videoBps < MIN_VIDEO_BITRATE_BPS) {
    throw new ToolInputError(
      "That target size is too small for this video. Choose a larger target or a lower resolution.",
      { code: "TARGET_SIZE_EXCEEDED" },
    );
  }
  return videoBps;
}

/** The quotes keep ffmpeg from reading the comma in min() as a filter separator. */
function downscaleFilter(height: number): string {
  return `scale=-2:'min(ih,${height})'`;
}

export function registerCompressVideo(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "compress-video",
    settingsSchema,
    process: async () => {
      throw new Error("compress-video is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}_compressed.mp4`;
      const targetBytes =
        settings.mode === "targetSize" && settings.targetSizeKb !== undefined
          ? kbToBytes(settings.targetSizeKb)
          : undefined;

      // A factor below 1 asks for a proportionally lower bitrate. Target mode
      // uses it for the retry; quality mode ignores it.
      const encode = async (factor: number) => {
        const { outPath } = await runMediaTool(ctx, outName, (inPath, out, info) => {
          const args = ["-i", inPath];
          if (targetBytes !== undefined) {
            args.push(
              ...videoBitrateArgs(
                "h264",
                videoBitrateForTarget(targetBytes, info.durationS, info.hasAudio, factor),
              ),
            );
          } else {
            args.push(...videoCodecArgs("h264", CRF[settings.quality]));
          }
          args.push("-pix_fmt", "yuv420p", ...mp4TimescaleArgs(".mp4"));
          if (settings.resolution !== "original") {
            args.push("-vf", downscaleFilter(TARGET_HEIGHT[settings.resolution]));
          }
          args.push("-c:a", resolveEncoder("aac"), "-b:a", "96k", "-movflags", "+faststart", out);
          return withVaapiEncodeArgs(args);
        });
        return outPath;
      };

      if (targetBytes === undefined) {
        const outPath = await encode(1);
        return { scratchPath: outPath, filename: outName, contentType: "video/mp4" };
      }

      let outPath = await encode(1);
      const firstSize = (await stat(outPath)).size;
      if (firstSize > targetBytes) {
        // The measured overshoot is more accurate than the estimate that
        // produced it, so scale the bitrate by it and try once more.
        const factor = Math.min(1, (targetBytes / firstSize) * 0.97);
        outPath = await encode(factor);
        const secondSize = (await stat(outPath)).size;
        if (secondSize > targetBytes) {
          throw new ToolInputError(
            "The compressed video is still over the target size. Choose a larger target or a lower resolution.",
            { code: "TARGET_SIZE_EXCEEDED" },
          );
        }
      }

      return {
        scratchPath: outPath,
        filename: outName,
        contentType: "video/mp4",
        resultPayload: { targetKb: settings.targetSizeKb, targetMet: true },
      };
    },
  });
}
