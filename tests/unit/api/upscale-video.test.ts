/**
 * #1097: Upscale Video runs Real-ESRGAN over every frame of a clip. These tests
 * pin what makes that safe to offer: a GPU gate and env limits that refuse
 * before a job exists, one sidecar call (one loaded model) for the whole clip,
 * per-frame progress that reaches the job, the original audio copied across,
 * and the frame files cleaned up.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { isToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  assertVideoUpscaleAllowed,
  decodeFrameBudget,
  VIDEO_UPSCALE_GPU_MESSAGE,
} from "../../../apps/api/src/lib/video-upscale-limit.js";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import {
  decodeFramesArgs,
  encodeFramesArgs,
  registerUpscaleVideo,
} from "../../../apps/api/src/routes/tools/upscale-video.js";

const ai = vi.hoisted(() => ({
  gpu: true,
  upscaleFrames: vi.fn(),
  /** When set, probeMedia answers this instead of reading the file. */
  probe: null as null | Record<string, unknown>,
}));

vi.mock("@snapotter/media-engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("@snapotter/media-engine")>();
  return {
    ...real,
    probeMedia: (...args: Parameters<typeof real.probeMedia>) =>
      ai.probe ? Promise.resolve(ai.probe as never) : real.probeMedia(...args),
  };
});

vi.mock("@snapotter/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/ai")>()),
  localGpuMayBeAvailable: () => ai.gpu,
  upscaleFrames: ai.upscaleFrames,
}));

type Config = NonNullable<ReturnType<typeof getToolConfig>>;
let config: Config;

beforeAll(() => {
  registerUpscaleVideo({ post: vi.fn() } as unknown as FastifyInstance);
  const registered = getToolConfig("upscale-video");
  if (!registered) throw new Error("upscale-video was not registered");
  config = registered;
});

const original = {
  duration: env.VIDEO_UPSCALE_MAX_DURATION_S,
  frames: env.VIDEO_UPSCALE_MAX_FRAMES,
  pixels: env.VIDEO_UPSCALE_MAX_OUTPUT_PIXELS,
};

beforeEach(() => {
  ai.gpu = true;
  ai.probe = null;
  ai.upscaleFrames.mockReset();
});

afterEach(() => {
  env.VIDEO_UPSCALE_MAX_DURATION_S = original.duration;
  env.VIDEO_UPSCALE_MAX_FRAMES = original.frames;
  env.VIDEO_UPSCALE_MAX_OUTPUT_PIXELS = original.pixels;
});

function refusal(fn: () => void): Error {
  try {
    fn();
  } catch (err) {
    expect(isToolInputError(err)).toBe(true);
    return err as Error;
  }
  throw new Error("expected a refusal");
}

describe("env limits", () => {
  it("defaults to 30 s, 900 frames and about 4K of output", () => {
    expect(original).toEqual({ duration: 30, frames: 900, pixels: 8_847_360 });
  });
});

describe("assertVideoUpscaleAllowed", () => {
  const hd = { width: 1920, height: 1080, durationS: 10, fps: 30 };

  it("accepts 1080p 2x at the default limits", () => {
    expect(() => assertVideoUpscaleAllowed(hd, 2, true)).not.toThrow();
  });

  it("refuses a CPU-only host with a message that says why and what to do", () => {
    const err = refusal(() => assertVideoUpscaleAllowed(hd, 2, false));
    expect(err.message).toBe(VIDEO_UPSCALE_GPU_MESSAGE);
    expect(err.message).toMatch(/needs a GPU/);
    expect(err.message).toMatch(/Upscale tool/);
  });

  it("lets a clip trimmed to the cap through despite audio padding in its probed length", () => {
    expect(() =>
      assertVideoUpscaleAllowed({ ...hd, durationS: 30.03, fps: 1 }, 2, true),
    ).not.toThrow();
  });

  it("refuses a clip over the duration cap and names the variable", () => {
    expect(() =>
      assertVideoUpscaleAllowed({ ...hd, durationS: 30, fps: 1 }, 2, true),
    ).not.toThrow();
    const err = refusal(() => assertVideoUpscaleAllowed({ ...hd, durationS: 31, fps: 1 }, 2, true));
    expect(err.message).toContain("30s");
    expect(err.message).toContain("VIDEO_UPSCALE_MAX_DURATION_S");
  });

  it("refuses more frames than the frame cap, from duration times rate", () => {
    env.VIDEO_UPSCALE_MAX_DURATION_S = 0;
    expect(() =>
      assertVideoUpscaleAllowed({ ...hd, durationS: 30, fps: 30 }, 2, true),
    ).not.toThrow();
    const err = refusal(() =>
      assertVideoUpscaleAllowed({ ...hd, durationS: 30.1, fps: 30 }, 2, true),
    );
    expect(err.message).toContain("900 frames");
    expect(err.message).toContain("VIDEO_UPSCALE_MAX_FRAMES");
  });

  it("refuses output frames over the pixel cap", () => {
    // 1080p x2 is 3840x2160 = 8,294,400, under the 8,847,360 default.
    expect(() => assertVideoUpscaleAllowed(hd, 2, true)).not.toThrow();
    const err = refusal(() => assertVideoUpscaleAllowed(hd, 4, true));
    expect(err.message).toContain("7680x4320");
    expect(err.message).toContain("VIDEO_UPSCALE_MAX_OUTPUT_PIXELS");
  });

  it("treats 0 as no limit for each cap", () => {
    env.VIDEO_UPSCALE_MAX_DURATION_S = 0;
    env.VIDEO_UPSCALE_MAX_FRAMES = 0;
    env.VIDEO_UPSCALE_MAX_OUTPUT_PIXELS = 0;
    expect(() =>
      assertVideoUpscaleAllowed({ width: 7680, height: 4320, durationS: 9999, fps: 120 }, 4, true),
    ).not.toThrow();
    expect(decodeFrameBudget()).toBe(0);
  });

  it("lets unknown fields through; the decoded frame count backs them up", () => {
    expect(() => assertVideoUpscaleAllowed({}, 2, true)).not.toThrow();
    expect(decodeFrameBudget()).toBe(901);
  });

  it("still refuses the GPU case when nothing else is known", () => {
    expect(() => assertVideoUpscaleAllowed({}, 2, false)).toThrow(/needs a GPU/);
  });
});

describe("route config", () => {
  it("accepts only 2x and 4x and defaults to 2x", () => {
    const schema = config.settingsSchema;
    expect(schema.parse({})).toEqual({ scale: 2 });
    expect(schema.parse({ scale: 4 })).toEqual({ scale: 4 });
    expect(schema.safeParse({ scale: 3 }).success).toBe(false);
    expect(schema.safeParse({ scale: "4" }).success).toBe(false);
  });

  it("refuses before a job exists when the host has no GPU", async () => {
    ai.gpu = false;
    const run = () =>
      config.preValidate?.({
        inputs: [
          { filename: "a.mp4", buffer: Buffer.alloc(0), width: 640, height: 360, durationS: 5 },
        ],
        settings: { scale: 2 },
      });
    await expect(Promise.resolve().then(run)).rejects.toThrow(/needs a GPU/);
  });

  it("refuses an oversize 4x clip from the intake probe, and passes a normal one", async () => {
    const check = async (width: number, height: number, scale: 2 | 4) =>
      config.preValidate?.({
        inputs: [{ filename: "a.mp4", buffer: Buffer.alloc(0), width, height, durationS: 5 }],
        settings: { scale },
      });
    await expect(check(1920, 1080, 4)).rejects.toThrow(/pixel limit/);
    await expect(check(1280, 720, 2)).resolves.toBeUndefined();
  });
});

describe("ffmpeg arguments", () => {
  it("decodes the first video stream to numbered PNGs at a constant rate, capped one frame past the limit", () => {
    const args = decodeFramesArgs("/in/clip.mp4", "/tmp/frames", 29.97, 901);
    expect(args).toContain("-an");
    expect(args.slice(args.indexOf("-map"), args.indexOf("-map") + 2)).toEqual(["-map", "0:V:0"]);
    expect(args.slice(args.indexOf("-pix_fmt"), args.indexOf("-pix_fmt") + 2)).toEqual([
      "-pix_fmt",
      "rgb24",
    ]);
    expect(args.slice(args.indexOf("-fps_mode"), args.indexOf("-fps_mode") + 2)).toEqual([
      "-fps_mode",
      "cfr",
    ]);
    expect(args.slice(args.indexOf("-r"), args.indexOf("-r") + 2)).toEqual(["-r", "29.97"]);
    expect(args.slice(args.indexOf("-frames:v"), args.indexOf("-frames:v") + 2)).toEqual([
      "-frames:v",
      "901",
    ]);
    expect(args.at(-1)).toBe(join("/tmp/frames", "f%06d.png"));
  });

  it("omits the frame cap when it is 0", () => {
    expect(decodeFramesArgs("/in/clip.mp4", "/tmp/frames", 30, 0)).not.toContain("-frames:v");
  });

  it("copies every audio stream from the source and writes faststart mp4", () => {
    const args = encodeFramesArgs({
      framesDir: "/tmp/out",
      inPath: "/in/clip.mp4",
      outPath: "/tmp/clip_upscaled.mp4",
      fps: 30,
      ext: ".mp4",
      hd: true,
    });
    expect(args.slice(0, 4)).toEqual(["-framerate", "30", "-i", join("/tmp/out", "f%06d.png")]);
    expect(args).toContain("/in/clip.mp4");
    const maps = args.flatMap((a, i) => (a === "-map" ? [args[i + 1]] : []));
    expect(maps).toEqual(["0:v:0", "1:a?"]);
    expect(args.slice(args.indexOf("-c:a"), args.indexOf("-c:a") + 2)).toEqual(["-c:a", "copy"]);
    expect(args).toContain("+faststart");
    expect(args).toContain("scale=out_color_matrix=bt709:out_range=tv");
    expect(args.at(-1)).toBe("/tmp/clip_upscaled.mp4");
  });

  it("skips faststart for containers that do not take it and picks WebM-safe video args", () => {
    const args = encodeFramesArgs({
      framesDir: "/tmp/out",
      inPath: "/in/clip.webm",
      outPath: "/tmp/clip_upscaled.webm",
      fps: 24,
      ext: ".webm",
      hd: false,
    });
    expect(args).not.toContain("+faststart");
    expect(args).not.toContain("libx264");
    expect(args).toContain("scale=out_color_matrix=smpte170m:out_range=tv");
  });
});

/** A clip with a known size, rate, frame count and a sine track. */
function makeClip(dir: string): string {
  const file = join(dir, "clip.mp4");
  const result = spawnSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=64x48:rate=10",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=44100",
    "-t",
    "1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    file,
  ]);
  if (result.status !== 0) throw new Error(`ffmpeg fixture failed: ${result.stderr.toString()}`);
  return file;
}

function probe(file: string) {
  const out = spawnSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,avg_frame_rate,nb_frames,duration",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(out.stdout.toString()) as { streams: Array<Record<string, string | number>> };
}

/**
 * Stands in for the Python sidecar: doubles each PNG with ffmpeg, deleting the
 * input as the real script does. Sizes come from the files, not from the test.
 */
function fakeSidecar(framesDir: string, outDir: string, options: { scale: number }) {
  mkdirSync(outDir, { recursive: true });
  const names = readdirSync(framesDir).sort();
  for (const name of names) {
    const src = join(framesDir, name);
    const res = spawnSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      src,
      "-vf",
      `scale=iw*${options.scale}:ih*${options.scale}`,
      join(outDir, name),
    ]);
    if (res.status !== 0) throw new Error(res.stderr.toString());
    rmSync(src);
  }
  return names.length;
}

describe.skipIf(!ffmpegAvailable())("processV2 with a stand-in sidecar (requires ffmpeg)", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  function ctxFor(clip: string, settings: unknown = { scale: 2 }) {
    const scratchDir = mkdtempSync(join(tmpdir(), "upscale-video-scratch-"));
    dirs.push(scratchDir);
    const reports: Array<[number, string | undefined]> = [];
    const buffer = readFileSync(clip);
    return {
      scratchDir,
      reports,
      ctx: {
        inputs: [{ filename: "clip.mp4", buffer, ref: "uploads/job/clip.mp4" }],
        settings,
        scratchDir,
        signal: new AbortController().signal,
        report: (percent: number, stage?: string) => reports.push([percent, stage]),
      },
    };
  }

  it("upscales every frame in one sidecar call and keeps rate, length and audio", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const clip = makeClip(dir);
    const { ctx, reports, scratchDir } = ctxFor(clip);

    ai.upscaleFrames.mockImplementation(
      async (
        framesDir: string,
        outDir: string,
        options: { scale: number; frames: number },
        onProgress?: (percent: number, stage: string) => void,
      ) => {
        const frames = fakeSidecar(framesDir, outDir, options);
        onProgress?.(50, "Upscaling frame 5 of 10");
        onProgress?.(95, "Upscaling frame 10 of 10");
        return { frames, width: 128, height: 96 };
      },
    );

    const result = await config.processV2?.(ctx);
    if (!result?.scratchPath) throw new Error("no scratch output");

    // One call for the whole clip, so the model loads once.
    expect(ai.upscaleFrames).toHaveBeenCalledTimes(1);
    expect(ai.upscaleFrames.mock.calls[0][2]).toMatchObject({ scale: 2, frames: 10 });

    expect(result.filename).toBe("clip_upscaled.mp4");
    expect(result.contentType).toBe("video/mp4");
    const info = probe(result.scratchPath);
    const video = info.streams.find((s) => s.codec_type === "video");
    const audio = info.streams.find((s) => s.codec_type === "audio");
    expect(video).toMatchObject({ width: 128, height: 96, avg_frame_rate: "10/1" });
    expect(Number(video?.nb_frames)).toBe(10);
    expect(audio?.codec_name).toBe("aac");
    expect(Number(audio?.duration)).toBeCloseTo(1, 1);

    // The sidecar's per-frame stage text reaches the job, and the bar only moves forward.
    expect(reports.map(([, stage]) => stage)).toContain("Upscaling frame 5 of 10");
    const percents = reports.map(([p]) => p);
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
    expect(Math.max(...percents)).toBeLessThanOrEqual(99);

    // Frames are the bulk of the job's disk and are gone before the upload.
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
    expect(existsSync(join(scratchDir, "frames-out"))).toBe(false);
  }, 120_000);

  it("refuses a CPU host before decoding anything", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    ai.gpu = false;

    await expect(config.processV2?.(ctx)).rejects.toThrow(/needs a GPU/);
    expect(ai.upscaleFrames).not.toHaveBeenCalled();
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
  });

  it("stops the decoder at the frame cap and refuses before the sidecar runs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    // 10 frames in the clip. The probe-based check passes at 10 <= 10 only when
    // the cap allows it, so cap below that and let the probe refuse first.
    env.VIDEO_UPSCALE_MAX_FRAMES = 5;

    await expect(config.processV2?.(ctx)).rejects.toThrow(/limited to 5 frames/);
    expect(ai.upscaleFrames).not.toHaveBeenCalled();
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
  });

  it("refuses when the decoder yields more frames than the cap although the probe passed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    // The probe claims half a second (5 frames), so the preflight admits the
    // clip; the file really holds 10. A container that lied about its length
    // must still be caught by the decoder's own count.
    ai.probe = {
      container: "mov",
      durationS: 0.5,
      bitrateKbps: null,
      streams: [{ type: "video", codec: "h264", width: 64, height: 48, fps: 10 }],
    };
    env.VIDEO_UPSCALE_MAX_FRAMES = 7;

    await expect(config.processV2?.(ctx)).rejects.toThrow(/limited to 7 frames/);
    expect(ai.upscaleFrames).not.toHaveBeenCalled();
    expect(readdirSync(join(scratchDir, "media")).length).toBeGreaterThan(0);
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
  }, 60_000);
});
