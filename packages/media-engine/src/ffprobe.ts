import { spawn } from "node:child_process";
import { engineCrashError, engineCrashSignal, wrapWithMemoryLimit } from "@snapotter/shared/server";
import { resolveFfprobe } from "./binaries.js";
import { markIfInputError } from "./ffmpeg.js";

export interface MediaStreamInfo {
  type: "video" | "audio" | "other";
  codec: string;
  width?: number;
  height?: number;
  /** Average frame rate for a video stream, from avg_frame_rate. */
  fps?: number;
  /**
   * The stream's own length, which can be shorter than the container's (video
   * that stops before its audio). Unset when the container doesn't record one
   * per stream, as Matroska and WebM don't.
   */
  durationS?: number;
  sampleRate?: number;
  channels?: number;
  /** ffmpeg sample format, e.g. "s16", "s32", "flt", "fltp". */
  sampleFmt?: string;
  /** Source bit depth. Unset for lossy codecs, which have none. */
  bitsPerSample?: number;
  /**
   * True for cover art, which ffprobe reports as a video stream on an audio
   * file. A preset that promises an audio container must not read it as video.
   */
  attachedPic?: boolean;
}

export interface MediaInfo {
  container: string;
  durationS: number | null;
  bitrateKbps: number | null;
  streams: MediaStreamInfo[];
  tags?: Record<string, string>;
}

export interface ProbeOptions {
  signal?: AbortSignal;
  timeoutMs?: number; // default 15s
}

/**
 * An ffprobe invocation outlived its time budget and was killed. Distinct from
 * a parse failure or a missing engine.
 */
export class FfprobeTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FfprobeTimeoutError";
  }
}

const FFPROBE_CRASHED_MESSAGE = "The media engine (ffprobe) crashed while processing this file.";

function ffprobeSpawnFailure(
  bin: string,
  code: null | 126 | 127,
  signal: NodeJS.Signals | null,
  output: string,
): NodeJS.ErrnoException {
  const errno = code === 127 ? "ENOENT" : code === 126 ? "ENOEXEC" : "ENOMEM";
  const detail = output.slice(-1000).trim();
  const msg = detail ? `ffprobe exited ${code ?? signal}: ${detail}` : `spawn ${bin} ${errno}`;
  return Object.assign(new Error(msg), {
    code: errno,
    syscall: "spawn",
    path: bin,
    ...(signal ? { signal } : {}),
  });
}

function abortError(): Error {
  const error = new Error("ffprobe canceled");
  error.name = "AbortError";
  return error;
}

/**
 * Runs ffprobe with `args` under the memory limit and time budget, resolving
 * with its stdout. Failures carry the same crash, spawn and input-error
 * shapes as probeMedia.
 */
export async function runFfprobe(args: string[], opts: ProbeOptions = {}): Promise<string> {
  if (opts.signal?.aborted) throw abortError();
  const bin = resolveFfprobe();
  if (!bin) throw new Error("ffprobe binary not found (set FFPROBE_PATH or install ffmpeg)");
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return new Promise<string>((resolvePromise, reject) => {
    const [limBin, limArgs] = wrapWithMemoryLimit(bin, args);
    const child = spawn(limBin, limArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      child.kill("SIGKILL");
      reject(error);
    };
    const onAbort = () => fail(abortError());
    const timer = setTimeout(() => {
      fail(new FfprobeTimeoutError(`ffprobe timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    if (opts.signal?.aborted) onAbort();
    child.stdout.on("data", (c: Buffer) => {
      out += c.toString("utf8");
    });
    child.stderr.on("data", (c: Buffer) => {
      err = (err + c.toString("utf8")).slice(-4096);
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(e);
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (code === 0) {
        resolvePromise(out);
        return;
      }
      const detail = err.slice(-1000).trim() ? err.slice(-1000) : out.slice(-1000);
      const crashSignal = engineCrashSignal(code, signal);
      if (crashSignal) {
        reject(engineCrashError(FFPROBE_CRASHED_MESSAGE, "ffprobe", crashSignal, detail));
        return;
      }
      if (code === null || code === 126 || code === 127) {
        reject(ffprobeSpawnFailure(bin, code, signal, detail));
        return;
      }
      const probeErr = new Error(`ffprobe exited ${code}: ${err.slice(-1000)}`);
      reject(markIfInputError(probeErr, err));
    });
  });
}

/**
 * ffprobe reports frame rates as a rational such as "30000/1001" and uses
 * "0/0" for a stream with no usable rate (a still image, or an audio file's
 * `other` streams). Only a finite, positive value becomes a frame rate.
 */
function parseFrameRate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [num, den] = value.split("/").map(Number);
  const fps = den === undefined ? num : num / den;
  return Number.isFinite(fps) && fps > 0 ? fps : undefined;
}

/** Capped, time-limited ffprobe of a file path (spec 4.7). */
export async function probeMedia(filePath: string, opts: ProbeOptions = {}): Promise<MediaInfo> {
  const stdout = await runFfprobe(
    [
      "-v",
      "error",
      "-analyzeduration",
      "10M",
      "-probesize",
      "25M",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ],
    opts,
  );
  const parsed = JSON.parse(stdout) as {
    format?: {
      format_name?: string;
      duration?: string;
      bit_rate?: string;
      tags?: Record<string, unknown>;
    };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      sample_rate?: string;
      channels?: number;
      sample_fmt?: string;
      bits_per_sample?: number;
      bits_per_raw_sample?: string;
      disposition?: { attached_pic?: number };
    }>;
  };
  const duration = parsed.format?.duration ? Number(parsed.format.duration) : null;
  const bitRate = parsed.format?.bit_rate ? Number(parsed.format.bit_rate) : null;
  const rawTags = (parsed.format?.tags ?? {}) as Record<string, unknown>;
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawTags)) {
    if (typeof v === "string" && v.length > 0) tags[k.toLowerCase()] = v;
  }
  return {
    container: parsed.format?.format_name ?? "unknown",
    durationS: Number.isFinite(duration as number) ? (duration as number) : null,
    bitrateKbps: Number.isFinite(bitRate as number) ? Math.round((bitRate as number) / 1000) : null,
    streams: (parsed.streams ?? []).map((s) => {
      const sr = s.sample_rate ? Number(s.sample_rate) : undefined;
      // FLAC and ALAC carry their depth in bits_per_raw_sample and report 0 in
      // bits_per_sample; PCM codecs fill bits_per_sample and may leave the raw one "N/A".
      const raw = Number(s.bits_per_raw_sample);
      const bits = raw > 0 ? raw : (s.bits_per_sample ?? 0);
      const streamDuration = Number(s.duration);
      return {
        type: s.codec_type === "video" ? "video" : s.codec_type === "audio" ? "audio" : "other",
        codec: s.codec_name ?? "unknown",
        width: s.width,
        height: s.height,
        fps: parseFrameRate(s.avg_frame_rate ?? s.r_frame_rate),
        sampleRate: Number.isFinite(sr) && (sr as number) > 0 ? sr : undefined,
        channels: typeof s.channels === "number" && s.channels > 0 ? s.channels : undefined,
        sampleFmt: s.sample_fmt,
        bitsPerSample: bits > 0 ? bits : undefined,
        ...(Number.isFinite(streamDuration) && streamDuration > 0
          ? { durationS: streamDuration }
          : {}),
        ...(s.disposition?.attached_pic ? { attachedPic: true } : {}),
      } as MediaStreamInfo;
    }),
    tags: Object.keys(tags).length > 0 ? tags : undefined,
  };
}
