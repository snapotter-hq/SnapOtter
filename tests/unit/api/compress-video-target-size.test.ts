import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * #1060: compress-video gains a target-file-size mode. The route is a closure
 * handed to createToolRoute, so the factory only records the config; the
 * runMediaTool stub hands it fake paths and the info the budget needs, then
 * the argument list it built is checked. The real encode lives in
 * compress-video-target-size-ffmpeg.test.ts.
 */

type RouteConfig = { toolId: string; processV2: (ctx: unknown) => Promise<unknown> };
type MediaInfo = { durationS: number | null; hasAudio: boolean; audioSampleRate: number | null };

const registered: RouteConfig[] = [];
let builtArgs: string[] = [];
let builtArgCalls: string[][] = [];
let outSizes: number[] = [];
let mediaInfo: MediaInfo = { durationS: 60, hasAudio: true, audioSampleRate: 48_000 };

vi.mock("../../../apps/api/src/routes/tool-factory.js", () => ({
  createToolRoute: vi.fn((_app: unknown, config: RouteConfig) => {
    registered.push(config);
  }),
}));

vi.mock("../../../apps/api/src/lib/media-tool.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/media-tool.js")>();
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "snapotter-compress-video-args-"));
  let seq = 0;
  return {
    ...actual,
    runMediaTool: vi.fn(
      async (
        _ctx: unknown,
        _outName: string,
        argsFor: (inPath: string, outPath: string, info: MediaInfo) => string[],
      ) => {
        // The route measures its output, so the stub has to leave a real file
        // under the target instead of a path that exists only in the argument
        // list.
        const { writeFileSync } = await import("node:fs");
        const outPath = join(dir, `out-${seq++}.mp4`);
        // A test can queue the size of each pass; the default always fits.
        writeFileSync(outPath, Buffer.alloc(outSizes.shift() ?? 1000));
        builtArgs = argsFor("in.mp4", outPath, mediaInfo);
        builtArgCalls.push(builtArgs);
        return { outPath, durationS: mediaInfo.durationS };
      },
    ),
  };
});

const { registerCompressVideo, videoBitrateForTarget } = await import(
  "../../../apps/api/src/routes/tools/compress-video.js"
);

async function runRoute(settings: Record<string, unknown>): Promise<unknown> {
  registered.length = 0;
  builtArgs = [];
  builtArgCalls = [];
  registerCompressVideo({} as never);
  const route = registered.find((r) => r.toolId === "compress-video");
  if (!route) throw new Error("compress-video did not register");
  return route.processV2({
    settings,
    inputs: [{ filename: "clip.mp4" }],
  });
}

function valueAfter(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i === -1 ? undefined : args[i + 1];
}

beforeEach(() => {
  delete process.env.SNAPOTTER_HW_ACCEL;
  mediaInfo = { durationS: 60, hasAudio: true, audioSampleRate: 48_000 };
  outSizes = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("compress-video quality mode stays as it was", () => {
  it("keeps the default CRF and emits no bitrate cap", async () => {
    await runRoute({});

    expect(valueAfter(builtArgs, "-crf")).toBe("28");
    expect(valueAfter(builtArgs, "-b:v")).toBeUndefined();
    expect(valueAfter(builtArgs, "-maxrate")).toBeUndefined();
  });

  it("keeps the light and strong CRF levels", async () => {
    await runRoute({ quality: "light" });
    expect(valueAfter(builtArgs, "-crf")).toBe("23");

    await runRoute({ quality: "strong" });
    expect(valueAfter(builtArgs, "-crf")).toBe("33");
  });

  it("passes its options on to the encode unchanged", async () => {
    await runRoute({ quality: "balanced", resolution: "720p" });

    expect(valueAfter(builtArgs, "-vf")).toBe("scale=-2:'min(ih,720)'");
    expect(valueAfter(builtArgs, "-b:a")).toBe("96k");
  });
});

describe("compress-video target-size mode", () => {
  it("spends the budget as a capped bitrate instead of a CRF", async () => {
    await runRoute({ mode: "targetSize", targetSizeKb: 10_000 });

    expect(valueAfter(builtArgs, "-crf")).toBeUndefined();
    // 10,000,000 bytes * 8 * 0.95 / 60 s - 96 kbps of audio, rounded to kbps.
    expect(valueAfter(builtArgs, "-b:v")).toBe("1171000");
    expect(valueAfter(builtArgs, "-maxrate")).toBe("1463000");
    expect(valueAfter(builtArgs, "-bufsize")).toBe("2341000");
  });

  it("requires a target size", async () => {
    await expect(runRoute({ mode: "targetSize" })).rejects.toThrow(/targetSizeKb/);
  });

  it("refuses a target too small to fund a watchable picture", async () => {
    await expect(runRoute({ mode: "targetSize", targetSizeKb: 5 })).rejects.toMatchObject({
      isToolInputError: true,
      code: "TARGET_SIZE_EXCEEDED",
    });
  });

  it("still applies a requested resolution ceiling", async () => {
    await runRoute({ mode: "targetSize", targetSizeKb: 10_000, resolution: "480p" });

    expect(valueAfter(builtArgs, "-vf")).toBe("scale=-2:'min(ih,480)'");
  });

  it("re-encodes once at the measured overshoot and lands under target", async () => {
    mediaInfo = { durationS: 2, hasAudio: true, audioSampleRate: 48_000 };
    outSizes = [120_000, 95_000];

    const result = (await runRoute({ mode: "targetSize", targetSizeKb: 100 })) as {
      resultPayload?: Record<string, unknown>;
    };

    expect(builtArgCalls).toHaveLength(2);
    const first = valueAfter(builtArgCalls[0], "-b:v");
    const second = valueAfter(builtArgCalls[1], "-b:v");
    // 100,000 over 120,000 measured, with the 3% margin the route applies.
    const factor = (100_000 / 120_000) * 0.97;
    const expected = String(
      Math.round(videoBitrateForTarget(100_000, 2, true, factor) / 1000) * 1000,
    );
    expect(second).toBe(expected);
    expect(Number(second)).toBeLessThan(Number(first));
    expect(result.resultPayload).toEqual({ targetKb: 100, targetMet: true });
  });

  it("fails when the second pass is still over target", async () => {
    mediaInfo = { durationS: 2, hasAudio: true, audioSampleRate: 48_000 };
    outSizes = [120_000, 110_000];

    await expect(runRoute({ mode: "targetSize", targetSizeKb: 100 })).rejects.toMatchObject({
      isToolInputError: true,
      code: "TARGET_SIZE_EXCEEDED",
    });
    expect(builtArgCalls).toHaveLength(2);
  });
});

describe("videoBitrateForTarget", () => {
  it("subtracts the audio track's share of the budget", () => {
    expect(videoBitrateForTarget(10_000_000, 60, true)).toBe(1_170_666);
    expect(videoBitrateForTarget(10_000_000, 60, false)).toBe(1_266_666);
  });

  it("scales down when a measured encode overshot", () => {
    expect(videoBitrateForTarget(10_000_000, 60, true, 0.5)).toBe(585_333);
  });

  it("refuses a bitrate below the usable floor", () => {
    expect(() => videoBitrateForTarget(5_000, 2, true)).toThrow(/too small/);
  });

  it("refuses a video whose duration could not be read", () => {
    expect(() => videoBitrateForTarget(10_000_000, null, true)).toThrow(/duration/);
  });

  it("passes the computed bitrate to the encoder", async () => {
    await runRoute({ mode: "targetSize", targetSizeKb: 25_000 });
    const expected = String(Math.round(videoBitrateForTarget(25_000_000, 60, true) / 1000) * 1000);
    expect(valueAfter(builtArgs, "-b:v")).toBe(expected);
  });
});
