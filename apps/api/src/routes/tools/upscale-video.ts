import { mkdir, readdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { localGpuMayBeAvailable, probeLocalGpu, upscaleFrames } from "@snapotter/ai";
import { probeMedia, runFfmpeg, withVaapiEncodeArgs } from "@snapotter/media-engine";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  audioEncodeArgsForContainer,
  stageMediaInputs,
  videoContentType,
  videoEncodeArgsForContainer,
} from "../../lib/media-tool.js";
import { probeSmartCutSource } from "../../lib/smart-cut.js";
import {
  assertVideoUpscaleAllowed,
  assertVideoUpscaleBundleInstalled,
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

const MP4_AUDIO = ["aac", "mp3", "mp2", "ac3", "eac3", "alac", "opus", "flac"];

/**
 * Audio codecs a restricted output container can hold untouched. A container
 * not listed here (Matroska, MPEG-TS and the like) takes any codec.
 */
const COPYABLE_AUDIO: Record<string, (codec: string) => boolean> = {
  ".mp4": (c) => MP4_AUDIO.includes(c),
  ".m4v": (c) => MP4_AUDIO.includes(c),
  ".mov": (c) => MP4_AUDIO.includes(c) || c.startsWith("pcm_"),
  ".webm": (c) => c === "opus" || c === "vorbis",
  ".ogv": (c) => c === "vorbis" || c === "opus" || c === "flac",
  ".ogg": (c) => c === "vorbis" || c === "opus" || c === "flac",
  ".mpg": (c) => c === "mp2" || c === "mp3" || c === "ac3",
  ".mpeg": (c) => c === "mp2" || c === "mp3" || c === "ac3",
  ".avi": (c) => c === "mp3" || c === "mp2" || c === "ac3" || c === "aac" || c.startsWith("pcm_"),
};

export interface AudioPlan {
  /** Output-side ffmpeg arguments: one -map and codec choice per audio stream. */
  args: string[];
  /** One line per stream that is re-encoded rather than copied, for the job's stage text. */
  notes: string[];
}

/**
 * Per audio stream: copy it when the output container can hold its codec, else
 * re-encode it to the container's own audio codec. Nothing is dropped, and no
 * codec is forced into a container that would refuse it at the muxer.
 */
export function planAudio(codecs: string[], ext: string): AudioPlan {
  const lower = ext.toLowerCase();
  const canCopy = COPYABLE_AUDIO[lower];
  const args: string[] = [];
  const notes: string[] = [];
  codecs.forEach((codec, i) => {
    args.push("-map", `1:a:${i}`);
    if (!canCopy || canCopy(codec.toLowerCase())) {
      args.push(`-c:a:${i}`, "copy");
      return;
    }
    const encode = audioEncodeArgsForContainer(lower);
    for (let j = 0; j < encode.length; j += 2) {
      args.push(encode[j].replace("-c:a", `-c:a:${i}`).replace("-b:a", `-b:a:${i}`), encode[j + 1]);
    }
    notes.push(`Audio track ${i + 1} (${codec || "unknown"}) is re-encoded for ${lower}`);
  });
  return { args, notes };
}

/**
 * Encode the upscaled frames back into the source's container. Audio streams
 * the container can hold are copied across untouched, so the soundtrack keeps
 * its codec and sync; the rest are re-encoded (see planAudio).
 */
export function encodeFramesArgs(opts: {
  framesDir: string;
  inPath: string;
  outPath: string;
  fps: number;
  ext: string;
  /** Source is 720 lines or taller, so players expect BT.709 rather than BT.601. */
  hd: boolean;
  /** Codec names of the source's audio streams, in stream order. */
  audioCodecs: string[];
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
    ...planAudio(opts.audioCodecs, opts.ext).args,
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

/**
 * Height of the frame as the viewer sees it. A 90 or 270 degree display
 * rotation swaps the stored width and height.
 */
export function displayHeight(video: {
  width?: number;
  height?: number;
  rotation?: number;
}): number {
  const sideways = Math.abs(video.rotation ?? 0) % 180 === 90;
  return (sideways ? video.width : video.height) ?? 0;
}

/**
 * Encode progress percentage on the 90-99 band. The denominator is the longer
 * of the video and audio tracks, because out_time keeps running through an
 * audio tail past the end of the video.
 */
export function encodeProgressPercent(
  outTimeMs: number,
  videoDurationS: number,
  audioDurationS = 0,
): number {
  const durationS = Math.max(videoDurationS, audioDurationS);
  if (!(durationS > 0)) return ENCODE_END;
  return bandPercent(UPSCALE_END, ENCODE_END, outTimeMs / (durationS * 1000));
}

export function registerUpscaleVideo(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "upscale-video",
    localBundleOnly: true,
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

      // Batch and pipeline runs skip the route's bundle guard and preValidate,
      // so both gates run here, and before anything is staged or decoded. The
      // GPU answer comes from the sidecar's own probe, not a device node.
      assertVideoUpscaleBundleInstalled();
      const gpuAvailable = await probeLocalGpu("torch", ctx.signal);
      // Nothing is known about the clip yet, so this only refuses a missing GPU.
      assertVideoUpscaleAllowed({}, settings.scale, gpuAvailable);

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
      const audioStreams = info.streams.filter((s) => s.type === "audio");
      const audioCodecs = audioStreams.map((s) => s.codec);
      const audioDurationS = Math.max(0, ...audioStreams.map((s) => s.durationS ?? 0));
      const encodeStage = ["Encoding video", ...planAudio(audioCodecs, origExt).notes].join(". ");

      assertVideoUpscaleAllowed(
        {
          width: video.width,
          height: video.height,
          durationS: video.durationS ?? info.durationS,
          fps,
        },
        settings.scale,
        gpuAvailable,
      );
      const rotation = (await probeSmartCutSource(inPath, ctx.signal))?.rotation ?? 0;
      const hd = displayHeight({ width: video.width, height: video.height, rotation }) >= 720;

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
        const videoDurationS = frames / fps;

        await upscaleFrames(
          framesDir,
          upscaledDir,
          { scale: settings.scale, frames, signal: ctx.signal },
          (percent, stage) =>
            ctx.report(bandPercent(DECODE_END, UPSCALE_END, (percent - 5) / 90), stage),
        );

        ctx.report(UPSCALE_END, encodeStage);
        await runFfmpeg(
          withVaapiEncodeArgs(
            encodeFramesArgs({
              framesDir: upscaledDir,
              inPath,
              outPath,
              fps,
              ext: origExt,
              hd,
              audioCodecs,
            }),
          ),
          {
            signal: ctx.signal,
            timeoutMs: 30 * 60_000,
            onProgress: (p) => {
              if (p.outTimeMs !== null) {
                ctx.report(
                  encodeProgressPercent(p.outTimeMs, videoDurationS, audioDurationS),
                  encodeStage,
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
