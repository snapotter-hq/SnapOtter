import { extname, join } from "node:path";
import { probeMedia } from "@snapotter/media-engine";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  runFfmpegWithProgress,
  stageMediaInputs,
  videoContentType,
  videoEncodeArgsForContainer,
} from "../../lib/media-tool.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  mode: z.enum(["fps", "multiplier"]).default("fps"),
  fps: z.number().min(1).max(240).default(60),
  multiplier: z.union([z.literal(2), z.literal(4)]).default(2),
  quality: z.enum(["standard", "high"]).default("standard"),
});

type Settings = z.infer<typeof settingsSchema>;

/**
 * minterpolate's motion estimation and compensation modes, collapsed into two
 * presets. `standard` is FFmpeg's default search; `high` widens the search and
 * turns on adaptive overlapped compensation and variable-size blocks, which
 * costs several times the CPU for cleaner edges around occlusion.
 */
export const MINTERPOLATE_PRESETS = {
  standard: {
    mi_mode: "mci",
    mc_mode: "obmc",
    me_mode: "bilat",
    me: "epzs",
    search_param: 32,
  },
  high: {
    mi_mode: "mci",
    mc_mode: "aobmc",
    me_mode: "bilat",
    me: "umh",
    search_param: 64,
    vsbmc: 1,
  },
} as const;

/** Rounded to 3 decimals so a 30000/1001 source doesn't hand FFmpeg a long float. */
function roundFps(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Output frame rate for the chosen mode. A multiplier needs the source rate,
 * which ffprobe can omit for a still image or a corrupt header.
 */
export function interpolationTargetFps(settings: Settings, sourceFps: number | undefined): number {
  if (settings.mode === "multiplier") {
    if (sourceFps === undefined) {
      throw new ToolInputError(
        "Could not read the source frame rate. Pick a target frame rate instead of a multiplier.",
        { code: "SOURCE_FPS_UNKNOWN" },
      );
    }
    return roundFps(sourceFps * settings.multiplier);
  }
  return settings.fps;
}

/** The `minterpolate` filter string for a target rate and quality preset. */
export function minterpolateFilter(fps: number, quality: Settings["quality"]): string {
  const preset = MINTERPOLATE_PRESETS[quality];
  const options = Object.entries(preset).map(([key, value]) => `${key}=${value}`);
  return `minterpolate=fps=${fps}:${options.join(":")}`;
}

/**
 * mp4/mov muxers write the moov atom at the end of the file by default, so a
 * progressive player cannot start or seek until the whole file downloads.
 * Mirrors stabilize-video (#588).
 */
function faststartArgs(ext: string): string[] {
  const lower = ext.toLowerCase();
  return lower === ".mp4" || lower === ".m4v" || lower === ".mov"
    ? ["-movflags", "+faststart"]
    : [];
}

export function registerInterpolateVideo(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "interpolate-video",
    settingsSchema,
    process: async () => {
      throw new Error("interpolate-video is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const origExt = extname(ctx.inputs[0].filename) || ".mp4";
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}_interpolated${origExt}`;
      const contentType = videoContentType(origExt);

      const [inPath] = await stageMediaInputs(ctx);
      const info = await probeMedia(inPath, { signal: ctx.signal });
      const sourceFps = info.streams.find((s) => s.type === "video")?.fps;
      const targetFps = interpolationTargetFps(settings, sourceFps);
      const outPath = join(ctx.scratchDir, "media", outName);

      await runFfmpegWithProgress(
        ctx,
        [
          "-i",
          inPath,
          "-vf",
          minterpolateFilter(targetFps, settings.quality),
          ...videoEncodeArgsForContainer(origExt),
          "-c:a",
          "copy",
          ...faststartArgs(origExt),
          outPath,
        ],
        info.durationS,
      );

      return { scratchPath: outPath, filename: outName, contentType };
    },
  });
}
