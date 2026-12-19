import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, probeMedia, resolveFfmpeg } from "@snapotter/media-engine";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../../apps/api/src/config.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP4 = readFixture(fixtures.video.tiny("mp4"));

let testApp: TestApp;
let adminToken: string;
let sourceDurationS: number;
let longClip: Buffer;

const originalLimit = env.REVERSE_VIDEO_MAX_DURATION_S;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);

  const tmpDir = mkdtempSync(join(tmpdir(), "rev-src-"));
  const srcFile = join(tmpDir, "tiny.mp4");
  writeFileSync(srcFile, MP4);
  const info = await probeMedia(srcFile);
  sourceDurationS = info.durationS ?? 1;

  if (ffmpegAvailable()) {
    // #4374: just over the default 300 s cap, small enough to generate fast.
    const longFile = join(tmpDir, "long.mp4");
    execFileSync(resolveFfmpeg() ?? "ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=301:size=160x120:rate=5",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      longFile,
    ]);
    longClip = readFileSync(longFile);
  }
});

afterEach(() => {
  env.REVERSE_VIDEO_MAX_DURATION_S = originalLimit;
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(
  settings: Record<string, unknown>,
  content: Buffer = MP4,
  filename = "tiny.mp4",
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "video/mp4", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/video/reverse-video",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe.skipIf(!ffmpegAvailable())("reverse-video (requires ffmpeg)", () => {
  it("reverses a clip and returns 200 with similar duration", async () => {
    const res = await runTool({});
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.length).toBeGreaterThan(100);

    const tmpDir = mkdtempSync(join(tmpdir(), "rev-test-"));
    const probeFile = join(tmpDir, "reversed.mp4");
    writeFileSync(probeFile, dl.rawPayload);
    const info = await probeMedia(probeFile);
    expect(info.durationS).not.toBeNull();

    const tolerance = sourceDurationS * 0.3;
    expect(info.durationS as number).toBeGreaterThan(sourceDurationS - tolerance);
    expect(info.durationS as number).toBeLessThan(sourceDurationS + tolerance);
  }, 60_000);

  it("refuses a clip over the default 300 s limit, naming the configured limit", async () => {
    const res = await runTool({}, longClip, "long.mp4");
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/Reverse is limited to clips up to 300s/);
    expect(JSON.parse(res.body).error).toMatch(/REVERSE_VIDEO_MAX_DURATION_S/);
  }, 60_000);

  it("accepts a clip over the old cap once REVERSE_VIDEO_MAX_DURATION_S is raised", async () => {
    env.REVERSE_VIDEO_MAX_DURATION_S = 600;
    const res = await runTool({}, longClip, "long.mp4");
    expect(res.statusCode).toBe(200);
  }, 120_000);

  it("treats REVERSE_VIDEO_MAX_DURATION_S=0 as unlimited", async () => {
    env.REVERSE_VIDEO_MAX_DURATION_S = 0;
    const res = await runTool({}, longClip, "long.mp4");
    expect(res.statusCode).toBe(200);
  }, 120_000);

  it("names a lowered configured limit in the 400", async () => {
    env.REVERSE_VIDEO_MAX_DURATION_S = 0.001;
    const res = await runTool({});
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/Reverse is limited to clips up to 0\.001s/);
  }, 60_000);
});
