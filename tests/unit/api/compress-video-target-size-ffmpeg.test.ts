import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * #1060: the target-size mode has to prove its own promise. The unit test pins
 * the arithmetic and the argument list; this one runs the real route, with the
 * real runMediaTool and ffmpeg, and measures the bytes it produced.
 */

type RouteConfig = { toolId: string; processV2: (ctx: unknown) => Promise<unknown> };

const registered: RouteConfig[] = [];

vi.mock("../../../apps/api/src/routes/tool-factory.js", () => ({
  createToolRoute: vi.fn((_app: unknown, config: RouteConfig) => {
    registered.push(config);
  }),
}));

const { registerCompressVideo } = await import(
  "../../../apps/api/src/routes/tools/compress-video.js"
);

const ffmpegPresent = spawnSync("ffmpeg", ["-version"]).status === 0;

interface TargetResult {
  scratchPath: string;
  resultPayload?: Record<string, unknown>;
}

describe.skipIf(!ffmpegPresent)("compress-video target size against real ffmpeg", () => {
  let dir: string;
  let source: Buffer;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "snapotter-compress-target-"));
    const src = join(dir, "source.mp4");
    // 2 s of moving noise with a real audio track, so the budget test exercises
    // the audio subtraction rather than a silent clip.
    const made = spawnSync("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=30:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-shortest",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      src,
    ]);
    expect(made.status, made.stderr.toString()).toBe(0);
    source = readFileSync(src);
    // The fixture must start above the target, or landing under it proves nothing.
    expect(source.length).toBeGreaterThan(200_000);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function encode(settings: Record<string, unknown>): Promise<TargetResult> {
    registered.length = 0;
    registerCompressVideo({} as never);
    const route = registered.find((r) => r.toolId === "compress-video");
    if (!route) throw new Error("compress-video did not register");
    const scratchDir = mkdtempSync(join(dir, "scratch-"));
    return (await route.processV2({
      settings,
      inputs: [{ buffer: source, filename: "clip.mp4" }],
      scratchDir,
      signal: new AbortController().signal,
      report: () => {},
    })) as TargetResult;
  }

  it("lands the encode at or under the target", async () => {
    const result = await encode({ mode: "targetSize", targetSizeKb: 200 });
    const size = statSync(result.scratchPath).size;

    expect(size).toBeLessThanOrEqual(200_000);
    expect(result.resultPayload).toEqual({ targetKb: 200, targetMet: true });
  });

  // #6008: 300 MB over a 2 s clip asks for ~1.14 Gbit/s, whose doubled
  // -bufsize used to overflow ffmpeg's int32 and fail the encode.
  it("lands far under a target much larger than the clip needs", async () => {
    const result = await encode({ mode: "targetSize", targetSizeKb: 300_000 });
    const size = statSync(result.scratchPath).size;

    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(300_000_000);
    expect(result.resultPayload).toEqual({ targetKb: 300_000, targetMet: true });
  });

  it("refuses a target it cannot reach instead of returning a slideshow", async () => {
    await expect(encode({ mode: "targetSize", targetSizeKb: 1 })).rejects.toMatchObject({
      isToolInputError: true,
      code: "TARGET_SIZE_EXCEEDED",
    });
  });

  it("keeps quality mode's re-encode working", async () => {
    const result = await encode({ quality: "balanced", resolution: "480p" });
    const size = statSync(result.scratchPath).size;

    expect(size).toBeGreaterThan(0);
    expect(result.resultPayload).toBeUndefined();
  });
});
