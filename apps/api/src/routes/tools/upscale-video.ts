import { mkdir, readdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { localGpuMayBeAvailable, upscaleFrames } from "@snapotter/ai";
import { probeMedia, runFfmpeg, withVaapiEncodeArgs } from "@snapotter/media-engine";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  stageMediaInputs,
  videoContentType,
  videoEncodeArgsForContainer,
} from "../../lib/media-tool.js";
import {
  assertVideoUpscaleAllowed,
  assertVideoUpscaleFrameCount,
  decodeFrameBudget,
} from "../../lib/video-upscale-limit.js";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  scale: z.union([z.literal(2), z.literal(4)]).default(2),
});

const FRAME_PATTERN = "f%06d.png";

/** Rounded to 3 decimals so a 30000/1001 source doesn't hand FFmpeg a long float. */
function roundFps(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Decode the first video stream to numbered PNGs at a constant rate, so a
 * variable-frame-rate source keeps its timing against the copied audio. The
 * frame budget stops the decoder one past the cap, which bounds disk when the
 * container's length or rate lied.
 */
export function decodeFramesArgs(
  inPath: string,
  framesDir: string,
  fps: number,
  frameBudget: number,
): string[] {
  return [
    "-i",
    inPath,
    "-map",
    "0:V:0",
    "-an",
    "-fps_mode",
    "cfr",
    "-r",
    String(fps),
    ...(frameBudget > 0 ? ["-frames:v", String(frameBudget)] : []),
    "-pix_fmt",
    "rgb24",
    "-c:v",
    "png",
    "-compression_level",
    "1",
    join(framesDir, FRAME_PATTERN),
  ];
}

/**
 * Encode the upscaled frames back into the source's container and copy every
 * audio stream across untouched, so the soundtrack keeps its codec and sync.
 */
export function encodeFramesArgs(opts: {
  framesDir: string;
  inPath: string;
  outPath: string;
  fps: number;
  ext: string;
  /** Source is 720 lines or taller, so players expect BT.709 rather than BT.601. */
  hd: boolean;
}): string[] {
  const matrix = opts.hd ? "bt709" : "smpte170m";
  const lower = opts.ext.toLowerCase();
  const faststart = lower === ".mp4" || lower === ".m4v" || lower === ".mov";
  return [
    "-framerate",
    String(opts.fps),
    "-i",
    join(opts.framesDir, FRAME_PATTERN),
    "-i",
    opts.inPath,
    "-map",
    "0:v:0",
    "-map",
    "1:a?",
    // The PNG frames are RGB, so the YUV matrix is chosen here. Left to ffmpeg
    // it is BT.601 with no tag, which shifts the colours of every HD source.
    "-vf",
    `scale=out_color_matrix=${opts.hd ? "bt709" : "smpte170m"}:out_range=tv`,
    "-colorspace",
    matrix,
    "-color_primaries",
    matrix,
    "-color_trc",
    matrix,
    ...videoEncodeArgsForContainer(opts.ext),
    "-c:a",
    "copy",
    ...(faststart ? ["-movflags", "+faststart"] : []),
    opts.outPath,
  ];
}

// The job's bar: decode 0-10, per-frame upscale 10-90, encode 90-99.
const DECODE_END = 10;
const UPSCALE_END = 90;
const ENCODE_END = 99;

function bandPercent(from: number, to: number, fraction: number): number {
  const clamped = Math.min(1, Math.max(0, fraction));
  return Math.round(from + (to - from) * clamped);
}

export function registerUpscaleVideo(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "upscale-video",
    settingsSchema,
    // Refuse before a job exists: a CPU-only host or an oversize clip would
    // otherwise queue, then fail minutes later behind other AI work.
    preValidate: ({ inputs, settings }) => {
      assertVideoUpscaleAllowed(
        { width: inputs[0]?.width, height: inputs[0]?.height, durationS: inputs[0]?.durationS },
        settings.scale,
        localGpuMayBeAvailable("torch"),
      );
    },
    process: async () => {
      throw new Error("upscale-video is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const origExt = extname(ctx.inputs[0].filename) || ".mp4";
      const base = ctx.inputs[0].filename.replace(/\.[^.]+$/, "");
      const outName = `${base}_upscaled${origExt}`;
      const contentType = videoContentType(origExt);

      const [inPath] = await stageMediaInputs(ctx);
      const info = await probeMedia(inPath, { signal: ctx.signal });
      const video = info.streams.find((s) => s.type === "video" && !s.attachedPic);
      if (!video?.fps) {
        throw new ToolInputError(
          "Could not read the frame rate of this video, so it can't be upscaled frame by frame.",
          { code: "VIDEO_FRAMES_UNREADABLE" },
        );
      }
      const fps = roundFps(video.fps);

      // Batch and pipeline runs skip preValidate, so the same gate runs here.
      assertVideoUpscaleAllowed(
        {
          width: video.width,
          height: video.height,
          durationS: video.durationS ?? info.durationS,
          fps,
        },
        settings.scale,
        localGpuMayBeAvailable("torch"),
      );

      const framesDir = join(ctx.scratchDir, "frames-in");
      const upscaledDir = join(ctx.scratchDir, "frames-out");
      const outPath = join(ctx.scratchDir, "media", outName);
      await mkdir(framesDir, { recursive: true });
      await mkdir(upscaledDir, { recursive: true });

      try {
        ctx.report(2, "Extracting frames");
        await runFfmpeg(decodeFramesArgs(inPath, framesDir, fps, decodeFrameBudget()), {
          signal: ctx.signal,
          timeoutMs: 30 * 60_000,
          onProgress: (p) => {
            if (p.outTimeMs !== null && info.durationS) {
              ctx.report(
                bandPercent(2, DECODE_END, p.outTimeMs / (info.durationS * 1000)),
                "Extracting frames",
              );
            }
          },
        });

        const frames = (await readdir(framesDir)).length;
        if (frames === 0)
          throw new ToolInputError("No video frames could be read from this file.", {
            code: "VIDEO_FRAMES_UNREADABLE",
          });
        assertVideoUpscaleFrameCount(frames);

        await upscaleFrames(
          framesDir,
          upscaledDir,
          { scale: settings.scale, frames, signal: ctx.signal },
          (percent, stage) =>
            ctx.report(bandPercent(DECODE_END, UPSCALE_END, (percent - 5) / 90), stage),
        );

        ctx.report(UPSCALE_END, "Encoding video");
        await runFfmpeg(
          withVaapiEncodeArgs(
            encodeFramesArgs({
              framesDir: upscaledDir,
              inPath,
              outPath,
              fps,
              ext: origExt,
              hd: (video.height ?? 0) >= 720,
            }),
          ),
          {
            signal: ctx.signal,
            timeoutMs: 30 * 60_000,
            onProgress: (p) => {
              if (p.outTimeMs !== null) {
                ctx.report(
                  bandPercent(UPSCALE_END, ENCODE_END, p.outTimeMs / ((frames / fps) * 1000)),
                  "Encoding video",
                );
              }
            },
          },
        );
      } finally {
        // The frames are the bulk of the job's disk; free them before the
        // result uploads rather than when the scratch dir is swept.
        await rm(framesDir, { recursive: true, force: true });
        await rm(upscaledDir, { recursive: true, force: true });
      }

      return { scratchPath: outPath, filename: outName, contentType };
    },
  });
}
