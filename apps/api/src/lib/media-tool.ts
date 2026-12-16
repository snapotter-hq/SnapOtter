import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isVaapiEncoder,
  type MediaStreamInfo,
  probeMedia,
  resolveEncoder,
  runFfmpeg,
  videoCodecArgs,
  withVaapiEncodeArgs,
} from "@snapotter/media-engine";
import { ToolInputError } from "@snapotter/shared";
import { InputValidationError } from "../modality/contract.js";
import type { ToolProcessCtxV2 } from "../routes/tool-factory.js";

const EXT_VIDEO_CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".3gp": "video/3gpp",
  ".flv": "video/x-flv",
  ".wmv": "video/x-ms-wmv",
  ".mpg": "video/mpeg",
  ".mpeg": "video/mpeg",
  ".ts": "video/mp2t",
  ".mts": "video/mp2t",
  ".m2ts": "video/mp2t",
  ".ogv": "video/ogg",
};

/** Content type for a preserved-container video output; mp4 fallback. */
export function videoContentType(ext: string): string {
  return EXT_VIDEO_CONTENT_TYPES[ext.toLowerCase()] || "video/mp4";
}

/**
 * Fixed video track timescale for re-encoded mp4/m4v/mov outputs (#2426).
 * Without it ffmpeg derives the track timescale from the source's
 * avg_frame_rate, which on VFR screen recordings is an odd rational such as
 * 24339600/652277. A long static stretch (no frames for ~2 minutes) then
 * overflows the 32-bit sample delta in the stts box and the muxer fails with
 * "Not yet implemented in FFmpeg". 90000 keeps VFR timing and allows gaps of
 * up to ~6.6 hours (INT_MAX ticks). Other containers get no args.
 */
export function mp4TimescaleArgs(ext: string): string[] {
  const lower = ext.toLowerCase();
  return lower === ".mp4" || lower === ".m4v" || lower === ".mov"
    ? ["-video_track_timescale", "90000"]
    : [];
}

/**
 * libvpx-vp9 constant-quality args. With only -crf, libvpx runs at its
 * slowest settings: noisy 1080p encoded at about 29x realtime, so a 150 s
 * clip sat at 41% after half an hour (#4347). cpu-used 4 with row
 * multithreading measured about 9x faster at near-identical size; 5 was
 * slower on the same noisy clip, so 4 is the pick.
 */
export function vp9EncodeArgs(crf: number): string[] {
  return [
    "-c:v",
    resolveEncoder("vp9"),
    "-crf",
    String(crf),
    "-b:v",
    "0",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    "-row-mt",
    "1",
  ];
}

/**
 * Video encode args valid for the given OUTPUT container extension.
 * WebM accepts only VP8/VP9/AV1, OGV only Theora; everything else
 * (mp4/mov/mkv/avi/ts) gets H.264. Hardcoding H.264 into a preserved
 * non-mp4 container is a real bug: ffmpeg cannot mux H.264 into WebM and
 * fails the header write ("Invalid argument", exit 234). Arg sets mirror
 * the tested convert-video encoders. mp4/m4v/mov also get mp4TimescaleArgs.
 */
export function videoEncodeArgsForContainer(ext: string): string[] {
  const lower = ext.toLowerCase();
  if (lower === ".mpg" || lower === ".mpeg") {
    return ["-c:v", "mpeg2video", "-q:v", "4", "-pix_fmt", "yuv420p"];
  }
  if (lower === ".webm") {
    return vp9EncodeArgs(30);
  }
  if (lower === ".ogv" || lower === ".ogg") {
    return ["-c:v", resolveEncoder("theora"), "-q:v", "7"];
  }
  const codecArgs = videoCodecArgs("h264", 20);
  const pixFmtArgs = isVaapiEncoder(codecArgs[1]) ? [] : ["-pix_fmt", "yuv420p"];
  return [...codecArgs, ...pixFmtArgs, ...mp4TimescaleArgs(lower)];
}

/**
 * Audio encode args valid for the given OUTPUT container, for tools that
 * must (re-)encode the audio stream (tempo/reverse/loudnorm/replace).
 * WebM needs Opus, OGV needs Vorbis, everything else gets AAC. When the
 * source audio stream is untouched and the container is preserved, use
 * ["-c:a", "copy"] directly instead -- it is always valid there.
 */
export function audioEncodeArgsForContainer(ext: string): string[] {
  const lower = ext.toLowerCase();
  if (lower === ".mpg" || lower === ".mpeg") return ["-c:a", "mp2", "-b:a", "192k"];
  if (lower === ".webm") return ["-c:a", resolveEncoder("opus")];
  if (lower === ".ogv" || lower === ".ogg") return ["-c:a", resolveEncoder("vorbis")];
  return ["-c:a", resolveEncoder("aac")];
}

const EXT_AUDIO_CONTENT_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/opus",
  ".wma": "audio/x-ms-wma",
  ".aiff": "audio/aiff",
  ".aif": "audio/aiff",
};

/** Content type for a preserved-container audio output; mpeg fallback. */
export function audioContentType(ext: string): string {
  return EXT_AUDIO_CONTENT_TYPES[ext.toLowerCase()] || "audio/mpeg";
}

const FFMPEG_SECONDS_FORMATTER = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumFractionDigits: 6,
});

/** Format seconds as a plain microsecond-precision decimal accepted by FFmpeg. */
export function formatFfmpegSeconds(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError("FFmpeg seconds must be finite");
  }
  const formatted = FFMPEG_SECONDS_FORMATTER.format(value);
  return formatted === "-0" ? "0" : formatted;
}

/** atempo only accepts 0.5..100; chain factors of 0.5 until in range. */
export function buildAtempoChain(factor: number): string {
  const parts: string[] = [];
  let f = factor;
  while (f < 0.5) {
    parts.push("atempo=0.5");
    f /= 0.5;
  }
  parts.push(`atempo=${f}`);
  return parts.join(",");
}

export interface AudioOutput {
  ext: string;
  contentType: string;
  encodeArgs: string[];
}

/** Narrowest first, so the index doubles as a rank when sources are mixed. */
const WAV_PCM_CODECS = ["pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le"] as const;

function wavPcmRank(stream: MediaStreamInfo | undefined): number {
  const bits = stream?.bitsPerSample;
  // Lossy codecs probe with no depth: more than 16 bits buys nothing there.
  if (!bits || bits <= 16) return 0;
  if (/^(flt|dbl)/.test(stream?.sampleFmt ?? "")) return 3;
  return bits > 24 ? 2 : 1;
}

/**
 * WAV PCM codec that keeps the resolution of the widest source, so a 24-bit
 * FLAC or AIFF doesn't come back truncated to 16 bits (#4969).
 */
export function wavPcmCodec(streams: Array<MediaStreamInfo | undefined>): string {
  return WAV_PCM_CODECS[Math.max(0, ...streams.map(wavPcmRank))];
}

/** AIFF is big-endian PCM, so it takes WAV's depth in the matching be codec. */
function aiffPcmCodec(stream: MediaStreamInfo | undefined): string {
  return wavPcmCodec([stream]).replace(/le$/, "be");
}

/**
 * `encodeArgs` is a function so the encoder is resolved when a job builds its
 * command line, not when this module loads: resolving probes the ffmpeg
 * build, and a missing encoder throws (#1270).
 */
const AUDIO_OUTPUTS: Record<
  string,
  Omit<AudioOutput, "encodeArgs"> & {
    encodeArgs: (audio: MediaStreamInfo | undefined) => string[];
  }
> = {
  ".mp3": {
    ext: ".mp3",
    contentType: "audio/mpeg",
    encodeArgs: () => ["-c:a", resolveEncoder("mp3"), "-b:a", "192k"],
  },
  ".wav": {
    ext: ".wav",
    contentType: "audio/wav",
    encodeArgs: (audio) => ["-c:a", wavPcmCodec([audio])],
  },
  ".ogg": {
    ext: ".ogg",
    contentType: "audio/ogg",
    // Quality-based VBR, not a fixed bitrate: libvorbis fails with "encoder setup
    // failed" when a high fixed bitrate (192k) is requested for a low sample rate
    // (e.g. 8 kHz mono). -q:a 6 is ~192 kbps for normal audio and adapts to the rate.
    encodeArgs: () => ["-c:a", resolveEncoder("vorbis"), "-q:a", "6"],
  },
  ".opus": {
    ext: ".opus",
    contentType: "audio/opus",
    encodeArgs: () => ["-c:a", resolveEncoder("opus"), "-b:a", "128k"],
  },
  ".flac": { ext: ".flac", contentType: "audio/flac", encodeArgs: () => ["-c:a", "flac"] },
  ".m4a": {
    ext: ".m4a",
    contentType: "audio/mp4",
    encodeArgs: () => ["-c:a", "aac", "-b:a", "192k"],
  },
  ".aac": {
    ext: ".m4a",
    contentType: "audio/mp4",
    encodeArgs: () => ["-c:a", "aac", "-b:a", "192k"],
  },
  ".aiff": {
    ext: ".aiff",
    contentType: "audio/aiff",
    encodeArgs: (audio) => ["-c:a", aiffPcmCodec(audio)],
  },
  ".aif": {
    ext: ".aif",
    contentType: "audio/aiff",
    encodeArgs: (audio) => ["-c:a", aiffPcmCodec(audio)],
  },
};

/**
 * Encoder selection for filtered (re-encoded) audio outputs, keyed by the
 * SOURCE extension. Decode-only sources (wma/amr/ape/...) fall back to mp3.
 * Pass the probed source stream so WAV and AIFF keep its bit depth (#5123);
 * without one they're 16-bit.
 */
export function audioOutputFor(srcExt: string, audio?: MediaStreamInfo): AudioOutput {
  const spec = AUDIO_OUTPUTS[srcExt.toLowerCase()] ?? AUDIO_OUTPUTS[".mp3"];
  return { ext: spec.ext, contentType: spec.contentType, encodeArgs: spec.encodeArgs(audio) };
}

export interface MediaRunResult {
  outPath: string;
  durationS: number | null;
}

/** Stages every ctx input into scratch (in-<i>-<sanitized>) and returns the paths. */
export async function stageMediaInputs(ctx: ToolProcessCtxV2): Promise<string[]> {
  const dir = join(ctx.scratchDir, "media");
  await mkdir(dir, { recursive: true });
  const paths: string[] = [];
  for (let i = 0; i < ctx.inputs.length; i++) {
    const safe = ctx.inputs[i].filename.replace(/[^A-Za-z0-9._-]/g, "_");
    const p = join(dir, `in-${i}-${safe}`);
    await writeFile(p, ctx.inputs[i].buffer);
    paths.push(p);
  }
  return paths;
}

/** Progress-mapped runFfmpeg (5..95%) against a known duration; 30 min default timeout. */
export async function runFfmpegWithProgress(
  ctx: ToolProcessCtxV2,
  args: string[],
  durationS: number | null,
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  ctx.report(5, "Preparing");
  return runFfmpeg(withVaapiEncodeArgs(args), {
    signal: ctx.signal,
    timeoutMs: opts.timeoutMs ?? 30 * 60_000,
    onProgress: (p) => {
      if (p.outTimeMs !== null && durationS) {
        const pct = Math.min(95, 5 + Math.round((p.outTimeMs / (durationS * 1000)) * 90));
        ctx.report(pct, "Processing");
      }
    },
  });
}

/**
 * Stages the primary input in the scratch dir, probes it, runs ffmpeg with
 * progress mapped onto ctx.report (5..95%), and returns the output path for
 * a scratchPath result. argsFor receives the staged input/output paths.
 */
export async function runMediaTool(
  ctx: ToolProcessCtxV2,
  outName: string,
  argsFor: (
    inPath: string,
    outPath: string,
    info: {
      durationS: number | null;
      audioSampleRate: number | null;
      hasAudio: boolean;
      audio: MediaStreamInfo | undefined;
      video: MediaStreamInfo | undefined;
    },
  ) => string[],
  opts: { timeoutMs?: number } = {},
): Promise<MediaRunResult> {
  const dir = join(ctx.scratchDir, "media");
  await mkdir(dir, { recursive: true });
  const inPath = join(dir, `in-${ctx.inputs[0].filename.replace(/[^A-Za-z0-9._-]/g, "_")}`);
  await writeFile(inPath, ctx.inputs[0].buffer);
  const info = await probeMedia(inPath);
  const outPath = join(dir, outName);
  const audio = info.streams.find((s) => s.type === "audio");
  const video = info.streams.find((s) => s.type === "video" && !s.attachedPic);
  await runFfmpegWithProgress(
    ctx,
    argsFor(inPath, outPath, {
      durationS: info.durationS,
      audioSampleRate: audio?.sampleRate ?? null,
      hasAudio: audio !== undefined,
      audio,
      video,
    }),
    info.durationS,
    opts,
  );
  return { outPath, durationS: info.durationS };
}

/**
 * Throws when a start offset is at or past the end, with the message the tools
 * use. Both the pre-enqueue check (which reads the intake probe) and the job
 * (batch and pipeline runs skip preValidate) call it, so they answer alike.
 * A null duration is an unknown end, not a zero one, so it stays permissive.
 */
export function assertStartWithinDuration(
  startS: number,
  durationS: number | null,
  noun: "video" | "audio" = "video",
): void {
  if (startS >= (durationS ?? Infinity)) {
    throw new InputValidationError(`Start is beyond the end of the ${noun}`);
  }
}

export const TARGETS = {
  "16:9": [16, 9],
  "9:16": [9, 16],
  "1:1": [1, 1],
  "4:5": [4, 5],
  "4:3": [4, 3],
  "3:4": [3, 4],
} as const;
export type TargetKey = keyof typeof TARGETS;

/** Output canvas for a source WxH fitted into ratio rw:rh (even dims). */
export function canvasFor(
  w: number,
  h: number,
  rw: number,
  rh: number,
): { cw: number; ch: number } {
  let cw: number;
  let ch: number;
  if (w * rh >= h * rw) {
    cw = w;
    ch = Math.round((w * rh) / rw);
  } else {
    ch = h;
    cw = Math.round((h * rw) / rh);
  }
  cw += cw % 2;
  ch += ch % 2;
  return { cw, ch };
}

/**
 * Largest canvas at ratio rw:rh that fits inside a WxH source, for crop-to-fill.
 * The source is scaled to cover it and the overflow is cropped, so a cropped
 * result never upscales past the source's own resolution.
 */
export function coverCanvasFor(
  w: number,
  h: number,
  rw: number,
  rh: number,
): { cw: number; ch: number } {
  let cw: number;
  let ch: number;
  if (w * rh >= h * rw) {
    ch = h;
    cw = Math.round((h * rw) / rh);
  } else {
    cw = w;
    ch = Math.round((w * rh) / rw);
  }
  cw += cw % 2;
  ch += ch % 2;
  return { cw, ch };
}

/**
 * Upper bounds for an aspect-padded video canvas (#5971).
 *
 * `aspect-pad` accepts custom ratios up to 100:1, which turns a 1080p clip into
 * a 1920x192000 (~369 MP, ~1.5 GB RGBA) frame before FFmpeg even starts.
 * 8192 per side matches H.264 Level 6.2's dimension ceiling, and 33,554,432
 * pixels (8192 x 4096) comfortably covers 4K landscape at 9:16 (3840x6828,
 * 26.2 MP), DCI 4K at 9:16 (4096x7282, 29.8 MP), and 8K UHD (7680x4320,
 * 33.2 MP) while rejecting extreme custom canvases before FFmpeg runs.
 */
export const MAX_ASPECT_CANVAS_SIDE = 8192;
export const MAX_ASPECT_CANVAS_PIXELS = 33_554_432;

/**
 * Reject an aspect-padded video canvas whose side length or pixel count exceeds
 * the video frame budget (#5971).
 */
export function assertAspectCanvasFits(cw: number, ch: number): void {
  if (cw > MAX_ASPECT_CANVAS_SIDE || ch > MAX_ASPECT_CANVAS_SIDE) {
    throw new ToolInputError(
      `The output video canvas would be ${cw} x ${ch} pixels, over the ${MAX_ASPECT_CANVAS_SIDE}-pixel side limit. Use a less extreme aspect ratio.`,
      { code: "RESULT_TOO_LARGE" },
    );
  }
  const pixels = cw * ch;
  if (!Number.isSafeInteger(pixels) || pixels > MAX_ASPECT_CANVAS_PIXELS) {
    throw new ToolInputError(
      `The output video canvas would be ${cw} x ${ch} pixels, over the ${MAX_ASPECT_CANVAS_PIXELS.toLocaleString("en-US")} pixel limit. Use a less extreme aspect ratio.`,
      { code: "RESULT_TOO_LARGE" },
    );
  }
}

export type AspectFill = "pad" | "blur" | "crop";

export interface AspectFillFilter {
  /** A plain -vf chain, or a filtergraph with the split/overlay shape when complex. */
  filter: string;
  complex: boolean;
}

/**
 * FFmpeg filter for a video fitted to cw x ch. `pad` keeps the frame at native
 * size over a solid colour, `blur` keeps it over a blurred cover copy, and
 * `crop` scales it to cover the canvas and crops the overflow.
 */
export function aspectFillFilter(
  cw: number,
  ch: number,
  fill: AspectFill,
  color: string,
  blur: number,
): AspectFillFilter {
  if (fill === "crop") {
    return {
      filter: `scale=${cw}:${ch}:force_original_aspect_ratio=increase,crop=${cw}:${ch}`,
      complex: false,
    };
  }
  if (fill === "blur") {
    return {
      filter: `[0:v]split[bg][fg];[bg]scale=${cw}:${ch}:force_original_aspect_ratio=increase,crop=${cw}:${ch},gblur=sigma=${blur}[b];[b][fg]overlay=(W-w)/2:(H-h)/2[v]`,
      complex: true,
    };
  }
  const c = color.replace("#", "0x");
  return {
    filter: `pad=${cw}:${ch}:(ow-iw)/2:(oh-ih)/2:color=${c}`,
    complex: false,
  };
}
