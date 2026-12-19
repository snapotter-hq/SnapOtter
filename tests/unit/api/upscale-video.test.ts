/**
 * #1097: Upscale Video runs Real-ESRGAN over every frame of a clip. These tests
 * pin what makes that safe to offer: a GPU gate and env limits that refuse
 * before a job exists, one sidecar call (one loaded model) for the whole clip,
 * per-frame progress that reaches the job, the original audio copied across,
 * and the frame files cleaned up.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  displayHeight,
  encodeFramesArgs,
  encodeProgressPercent,
  planAudio,
  registerUpscaleVideo,
} from "../../../apps/api/src/routes/tools/upscale-video.js";

const ai = vi.hoisted(() => ({
  /** The cheap device-node guess the intake check uses. */
  gpu: true,
  /** The sidecar's own CUDA probe, asked before any decode. */
  probedGpu: true,
  probeLocalGpu: vi.fn(),
  /** First required bundle missing on this host, or null. */
  missingBundle: null as string | null,
  /** Runs in place of ffmpeg when it returns a promise. */
  ffmpegHook: null as null | ((args: string[], opts: { signal?: AbortSignal }) => unknown),
  upscaleFrames: vi.fn(),
  /** When set, probeMedia answers this instead of reading the file. */
  probe: null as null | Record<string, unknown>,
}));

vi.mock("@snapotter/media-engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("@snapotter/media-engine")>();
  return {
    ...real,
    runFfmpeg: (...args: Parameters<typeof real.runFfmpeg>) =>
      (ai.ffmpegHook?.(args[0], args[1] ?? {}) as ReturnType<typeof real.runFfmpeg> | undefined) ??
      real.runFfmpeg(...args),
    probeMedia: (...args: Parameters<typeof real.probeMedia>) =>
      ai.probe ? Promise.resolve(ai.probe as never) : real.probeMedia(...args),
  };
});

vi.mock("../../../apps/api/src/lib/feature-status.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/feature-status.js")>()),
  getFirstMissingBundleForTool: () => ai.missingBundle,
}));

vi.mock("@snapotter/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@snapotter/ai")>()),
  localGpuMayBeAvailable: () => ai.gpu,
  probeLocalGpu: ai.probeLocalGpu,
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
  ai.probedGpu = true;
  ai.missingBundle = null;
  ai.ffmpegHook = null;
  ai.probeLocalGpu.mockReset();
  ai.probeLocalGpu.mockImplementation(async () => ai.probedGpu);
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

  it("does not let the frame estimate cancel the duration slack", () => {
    // A container-probed 30.5 s clip at 30 fps is inside the 0.5 s slack; its
    // estimate must stop at the 30 s cap (900 frames), not run on to 915.
    expect(() =>
      assertVideoUpscaleAllowed({ ...hd, durationS: 30.5, fps: 30 }, 2, true),
    ).not.toThrow();
    // Past the slack the duration check still refuses.
    expect(() => assertVideoUpscaleAllowed({ ...hd, durationS: 30.6, fps: 30 }, 2, true)).toThrow(
      /30s/,
    );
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
      audioCodecs: ["aac", "mp3"],
    });
    expect(args.slice(0, 4)).toEqual(["-framerate", "30", "-i", join("/tmp/out", "f%06d.png")]);
    expect(args).toContain("/in/clip.mp4");
    const maps = args.flatMap((a, i) => (a === "-map" ? [args[i + 1]] : []));
    expect(maps).toEqual(["0:v:0", "1:a:0", "1:a:1"]);
    expect(args.slice(args.indexOf("-c:a:0"), args.indexOf("-c:a:0") + 2)).toEqual([
      "-c:a:0",
      "copy",
    ]);
    expect(args.slice(args.indexOf("-c:a:1"), args.indexOf("-c:a:1") + 2)).toEqual([
      "-c:a:1",
      "copy",
    ]);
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
      audioCodecs: ["opus"],
    });
    expect(args).not.toContain("+faststart");
    expect(args).not.toContain("libx264");
    expect(args).toContain("scale=out_color_matrix=smpte170m:out_range=tv");
  });
});

describe("display height", () => {
  it("swaps width and height for 90 and 270 degree display rotations", () => {
    expect(displayHeight({ width: 1080, height: 1920, rotation: 90 })).toBe(1080);
    expect(displayHeight({ width: 1080, height: 1920, rotation: 270 })).toBe(1080);
    expect(displayHeight({ width: 1080, height: 1920, rotation: -90 })).toBe(1080);
  });

  it("keeps the stored height when unrotated or rotated 180 degrees", () => {
    expect(displayHeight({ width: 1920, height: 1080 })).toBe(1080);
    expect(displayHeight({ width: 1920, height: 1080, rotation: 0 })).toBe(1080);
    expect(displayHeight({ width: 1920, height: 1080, rotation: 180 })).toBe(1080);
  });

  it("does not call a 480x720 clip rotated to 720x480 HD", () => {
    expect(displayHeight({ width: 480, height: 720, rotation: 90 })).toBe(480);
  });
});

describe("encode progress", () => {
  it("moves through the band when audio outruns the video instead of pinning at 99", () => {
    const percent = encodeProgressPercent(5000, 4, 10);
    expect(percent).toBeGreaterThan(90);
    expect(percent).toBeLessThan(99);
    expect(percent).toBe(95);
  });

  it("uses the video length unchanged when audio is shorter", () => {
    expect(encodeProgressPercent(2000, 4, 1)).toBe(encodeProgressPercent(2000, 4, 0));
    expect(encodeProgressPercent(2000, 4, 1)).toBe(95);
  });

  it("clamps at 99 when out_time reaches or passes the longer stream", () => {
    expect(encodeProgressPercent(15000, 4, 10)).toBe(99);
    expect(encodeProgressPercent(30000, 4, 10)).toBe(99);
  });
});

describe("audio planning", () => {
  it("copies a codec the container holds and re-encodes one it cannot, keeping every track", () => {
    const plan = planAudio(["opus", "aac", "vorbis"], ".webm");
    expect(plan.args).toEqual([
      "-map",
      "1:a:0",
      "-c:a:0",
      "copy",
      "-map",
      "1:a:1",
      "-c:a:1",
      expect.stringMatching(/opus/),
      "-map",
      "1:a:2",
      "-c:a:2",
      "copy",
    ]);
    expect(plan.notes).toEqual(["Audio track 2 (aac) is re-encoded for .webm"]);
  });

  it("re-encodes raw PCM in mp4, and copies anything into Matroska", () => {
    expect(planAudio(["pcm_s16le"], ".mp4").notes).toHaveLength(1);
    expect(planAudio(["pcm_s16le", "dts"], ".mkv").notes).toEqual([]);
    expect(planAudio([], ".mp4").args).toEqual([]);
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
    // The device node is there (the intake guess passes) but the sidecar's
    // own probe finds no CUDA: refused from the probe, with nothing decoded.
    ai.gpu = true;
    ai.probedGpu = false;

    await expect(config.processV2?.(ctx)).rejects.toThrow(/needs a GPU/);
    expect(ai.probeLocalGpu).toHaveBeenCalledWith("torch", ctx.signal);
    expect(ai.upscaleFrames).not.toHaveBeenCalled();
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
    expect(existsSync(join(scratchDir, "media"))).toBe(false);
  });

  it("refuses a missing local bundle before staging or decoding, whatever a remote worker holds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    ai.missingBundle = "upscale-enhance";

    const err = await config.processV2?.(ctx).catch((e: unknown) => e);
    expect(isToolInputError(err)).toBe(true);
    expect((err as Error).message).toMatch(/upscale-enhance/);
    expect(ai.probeLocalGpu).not.toHaveBeenCalled();
    expect(existsSync(join(scratchDir, "media"))).toBe(false);
  });

  it("removes both frame directories when the sidecar throws", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    ai.upscaleFrames.mockImplementation(async (framesDir: string, outDir: string) => {
      // Half the work is on disk when it dies.
      mkdirSync(outDir, { recursive: true });
      const [first] = readdirSync(framesDir).sort();
      writeFileSync(join(outDir, first), "partial");
      throw new Error("sidecar crashed");
    });

    await expect(config.processV2?.(ctx)).rejects.toThrow(/sidecar crashed/);
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
    expect(existsSync(join(scratchDir, "frames-out"))).toBe(false);
  }, 60_000);

  it("stops and cleans up when the job is cancelled during the upscale", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    const controller = new AbortController();
    ctx.signal = controller.signal;
    const encodes: string[][] = [];
    ai.ffmpegHook = (args) => {
      if (args.includes("-framerate")) encodes.push(args);
      return undefined;
    };
    ai.upscaleFrames.mockImplementation(
      async (_in: string, _out: string, opts: { signal?: AbortSignal }) => {
        controller.abort();
        if (opts.signal?.aborted) throw new Error("aborted");
        return { frames: 10, width: 128, height: 96 };
      },
    );

    await expect(config.processV2?.(ctx)).rejects.toThrow();
    expect(encodes).toHaveLength(0);
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
    expect(existsSync(join(scratchDir, "frames-out"))).toBe(false);
  }, 60_000);

  it("removes both frame directories when the job is cancelled during the encode", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upscale-video-src-"));
    dirs.push(dir);
    const { ctx, scratchDir } = ctxFor(makeClip(dir));
    const controller = new AbortController();
    ctx.signal = controller.signal;
    ai.upscaleFrames.mockImplementation(
      async (framesDir: string, outDir: string, options: { scale: number }) => {
        const frames = fakeSidecar(framesDir, outDir, options);
        return { frames, width: 128, height: 96 };
      },
    );
    // Cancel as the encode starts; the real runFfmpeg sees an aborted signal.
    ai.ffmpegHook = (args) => {
      if (args.includes("-framerate")) controller.abort();
      return undefined;
    };

    await expect(config.processV2?.(ctx)).rejects.toThrow();
    expect(existsSync(join(scratchDir, "frames-in"))).toBe(false);
    expect(existsSync(join(scratchDir, "frames-out"))).toBe(false);
  }, 60_000);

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
