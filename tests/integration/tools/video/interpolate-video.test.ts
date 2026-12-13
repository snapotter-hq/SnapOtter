import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const TINY = readFixture(fixtures.video.tiny("mp4"));

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(settings: Record<string, unknown>, filename = "tiny.mp4", content = TINY) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "video/mp4", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/video/interpolate-video",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
  // executionHint "long" always answers 202 and streams progress over SSE.
  expect(res.statusCode).toBe(202);
  const { jobId } = JSON.parse(res.body) as { jobId: string };
  const artifact = await waitForDownloadedJobArtifact(
    testApp.app,
    adminToken,
    "interpolate-video",
    jobId,
  );
  return artifact.buffer;
}

function probeVideo(file: string, entries: string) {
  const out = spawnSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "json", file]);
  return JSON.parse(out.stdout.toString()) as {
    streams: Array<Record<string, string | number>>;
    format?: Record<string, string>;
  };
}

/** Decodes an mp4 to raw rgb24 frames and returns each frame's byte length. */
function frameBytes(file: string, frameSize: number): Buffer[] {
  const out = spawnSync(
    "ffmpeg",
    ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 200 * 1024 * 1024 },
  );
  const raw = out.stdout;
  const frames: Buffer[] = [];
  for (let offset = 0; offset + frameSize <= raw.length; offset += frameSize) {
    frames.push(raw.subarray(offset, offset + frameSize));
  }
  return frames;
}

/** Mean absolute per-channel difference between two equally sized rgb24 frames. */
function meanAbsoluteDifference(a: Buffer, b: Buffer): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}

/** A 30 fps, one-second, moving test pattern with a 440 Hz tone. */
function makeThirtyFpsClip(dir: string): string {
  const file = join(dir, "thirty.mp4");
  const result = spawnSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x120:rate=30",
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

describe.skipIf(!ffmpegAvailable())("interpolate-video (requires ffmpeg)", () => {
  it("turns 30 fps into 60 fps with real intermediate frames, not duplicated pairs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "interp-30-60-"));
    const input = makeThirtyFpsClip(dir);
    const source = readFileSync(input);

    const out = await runTool({ mode: "fps", fps: 60 }, "thirty.mp4", source);
    const outFile = join(dir, "out.mp4");
    writeFileSync(outFile, out);

    const info = probeVideo(outFile, "stream=codec_type,avg_frame_rate,nb_frames");
    const video = info.streams.find((s) => s.codec_type === "video");
    expect(video?.avg_frame_rate).toBe("60/1");
    expect(Number(video?.nb_frames)).toBeGreaterThanOrEqual(50);

    // A duplicated pair costs almost nothing to encode a second time, so its
    // decoded frames differ only by quantisation noise (measured at a mean
    // absolute difference under 0.5 on this fixture). A genuinely interpolated
    // pair moves pixels by several levels. Counting near-identical pairs is
    // what separates the two: duplication makes about 30 of them, interpolation
    // makes none.
    const frames = frameBytes(outFile, 160 * 120 * 3);
    expect(frames.length).toBeGreaterThanOrEqual(50);
    let nearIdentical = 0;
    for (let i = 1; i < frames.length; i++) {
      if (meanAbsoluteDifference(frames[i - 1], frames[i]) < 0.5) nearIdentical++;
    }
    expect(nearIdentical).toBeLessThan(10);
  }, 180_000);

  it("keeps the audio track at the original duration", async () => {
    const out = await runTool({ mode: "multiplier", multiplier: 2 });
    const dir = mkdtempSync(join(tmpdir(), "interp-audio-"));
    const outFile = join(dir, "out.mp4");
    writeFileSync(outFile, out);

    const info = probeVideo(outFile, "stream=codec_type,codec_name,duration:format=duration");
    const audio = info.streams.find((s) => s.codec_type === "audio");
    expect(audio).toBeDefined();
    expect(audio?.codec_name).toBe("aac");
    expect(Number(audio?.duration)).toBeCloseTo(1, 1);
    expect(Number(info.format?.duration)).toBeCloseTo(1, 1);
  }, 120_000);

  it("treats a 2x multiplier the same as the matching absolute target", async () => {
    const byMultiplier = await runTool({ mode: "multiplier", multiplier: 2 });
    const byTarget = await runTool({ mode: "fps", fps: 16 });

    const dir = mkdtempSync(join(tmpdir(), "interp-agree-"));
    const a = join(dir, "multiplier.mp4");
    const b = join(dir, "target.mp4");
    writeFileSync(a, byMultiplier);
    writeFileSync(b, byTarget);

    const entries = "stream=codec_type,avg_frame_rate,nb_frames";
    const fromMultiplier = probeVideo(a, entries).streams.find((s) => s.codec_type === "video");
    const fromTarget = probeVideo(b, entries).streams.find((s) => s.codec_type === "video");

    expect(fromMultiplier?.avg_frame_rate).toBe("16/1");
    expect(fromTarget?.avg_frame_rate).toBe("16/1");
    expect(fromMultiplier?.nb_frames).toBe(fromTarget?.nb_frames);
  }, 120_000);
});
