import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, probeMedia } from "@snapotter/media-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP4 = readFixture(fixtures.video.tiny("mp4"));
const MP3 = readFixture(fixtures.audio.tiny("mp3"));
// 30.1 s of video against 6.66 s of audio: the case from #4372.
const LONG_VIDEO = readFixture(fixtures.video.hero.mp4);
const SHORT_AUDIO = readFixture(fixtures.audio.speech.wav);
const SHORT_VIDEO = readFixture(fixtures.video.speech.mp4);
const LONG_AUDIO = readFixture(fixtures.audio.music.wav);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

describe.skipIf(!ffmpegAvailable())("replace-audio (requires ffmpeg)", () => {
  it("replaces video audio with the supplied audio track", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      { name: "file", filename: "tiny.mp3", contentType: "audio/mpeg", content: MP3 },
      { name: "settings", content: JSON.stringify({}) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/replace-audio",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // replace-audio is fast-hint, so expect 200 (sync window)
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.length).toBeGreaterThan(100);

    // Probe the output: must have both video and audio streams
    const tmpDir = mkdtempSync(join(tmpdir(), "replace-audio-test-"));
    const probeFile = join(tmpDir, "replaced.mp4");
    writeFileSync(probeFile, dl.rawPayload);
    const info = await probeMedia(probeFile);
    expect(info.streams.some((s) => s.type === "video")).toBe(true);
    expect(info.streams.some((s) => s.type === "audio")).toBe(true);
  }, 60_000);

  it("pads a short replacement track with silence so the video keeps its duration", async () => {
    const sourceInfo = await probeMedia(fixtures.video.hero.mp4);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "long.mp4", contentType: "video/mp4", content: LONG_VIDEO },
      { name: "file", filename: "short.wav", contentType: "audio/wav", content: SHORT_AUDIO },
      { name: "settings", content: JSON.stringify({}) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/replace-audio",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);

    const tmpDir = mkdtempSync(join(tmpdir(), "replace-audio-duration-"));
    const probeFile = join(tmpDir, "replaced.mp4");
    writeFileSync(probeFile, dl.rawPayload);
    const info = await probeMedia(probeFile);

    expect(sourceInfo.durationS).not.toBeNull();
    expect(info.durationS).not.toBeNull();
    // The 6.66 s track must not cut the 30.1 s video short (#4372).
    expect(Math.abs((info.durationS as number) - (sourceInfo.durationS as number))).toBeLessThan(
      0.2,
    );
    expect(info.streams.some((s) => s.type === "audio")).toBe(true);
  }, 120_000);

  it("trims a longer replacement track to the video duration", async () => {
    const sourceInfo = await probeMedia(fixtures.video.speech.mp4);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "short.mp4", contentType: "video/mp4", content: SHORT_VIDEO },
      { name: "file", filename: "long.wav", contentType: "audio/wav", content: LONG_AUDIO },
      { name: "settings", content: JSON.stringify({}) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/replace-audio",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);

    const tmpDir = mkdtempSync(join(tmpdir(), "replace-audio-trim-"));
    const probeFile = join(tmpDir, "replaced.mp4");
    writeFileSync(probeFile, dl.rawPayload);
    const info = await probeMedia(probeFile);

    expect(sourceInfo.durationS).not.toBeNull();
    expect(info.durationS).not.toBeNull();
    expect(Math.abs((info.durationS as number) - (sourceInfo.durationS as number))).toBeLessThan(
      0.2,
    );
  }, 120_000);

  it("rejects when files are in wrong order (mp3 first, mp4 second)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp3", contentType: "audio/mpeg", content: MP3 },
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      { name: "settings", content: JSON.stringify({}) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/replace-audio",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // The inputKinds seam validates input 0 as kind "video".
    // mp3 has no video stream, so the handler rejects before processV2.
    // InputValidationError defaults to 400.
    expect(res.statusCode).toBe(400);
    const parsed = JSON.parse(res.body);
    expect(parsed.error).toMatch(/no video stream/i);
  }, 60_000);

  it("rejects when only one file is provided", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", contentType: "video/mp4", content: MP4 },
      { name: "settings", content: JSON.stringify({}) },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/video/replace-audio",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    const parsed = JSON.parse(res.body);
    expect(parsed.error).toMatch(/at least 2 files/i);
  }, 60_000);
});
