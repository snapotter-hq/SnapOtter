import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable, probeMedia } from "@snapotter/media-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canvasFor, coverCanvasFor } from "../../../../apps/api/src/lib/media-tool.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP4 = readFixture(fixtures.video.tiny("mp4"));
const HERO_MP4 = readFixture(fixtures.video.hero.mp4);

let testApp: TestApp;
let adminToken: string;
let sourceW: number;
let sourceH: number;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);

  const tmpDir = mkdtempSync(join(tmpdir(), "apad-src-"));
  const srcFile = join(tmpDir, "tiny.mp4");
  writeFileSync(srcFile, MP4);
  const info = await probeMedia(srcFile);
  const v = info.streams.find((s) => s.type === "video");
  sourceW = v?.width ?? 0;
  sourceH = v?.height ?? 0;
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(
  settings: Record<string, unknown>,
  file: { filename: string; content: Buffer } = { filename: "tiny.mp4", content: MP4 },
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: file.filename, contentType: "video/mp4", content: file.content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/video/aspect-pad",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

/** Runs the tool, downloads the result, and returns its probed video stream. */
async function runAndProbe(settings: Record<string, unknown>, label: string) {
  const res = await runTool(settings);
  expect(res.statusCode).toBe(200);
  const envelope = JSON.parse(res.body);
  expect(envelope.downloadUrl).toBeDefined();

  const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
  expect(dl.statusCode).toBe(200);
  expect(dl.rawPayload.length).toBeGreaterThan(100);

  const tmpDir = mkdtempSync(join(tmpdir(), `apad-${label}-`));
  const probeFile = join(tmpDir, "result.mp4");
  writeFileSync(probeFile, dl.rawPayload);
  const info = await probeMedia(probeFile);
  return info.streams.find((s) => s.type === "video");
}

describe.skipIf(!ffmpegAvailable())("aspect-pad (requires ffmpeg)", () => {
  it("pads the default 9:16 preset to the canvasFor canvas", async () => {
    const v = await runAndProbe({}, "default-916");
    const expected = canvasFor(sourceW, sourceH, 9, 16);
    expect(v?.width).toBe(expected.cw);
    expect(v?.height).toBe(expected.ch);
  }, 60_000);

  it("pads to 9:16, 4:5, 1:1, and 16:9 at their canvas dimensions", async () => {
    const presets: Array<{ target: string; rw: number; rh: number }> = [
      { target: "9:16", rw: 9, rh: 16 },
      { target: "4:5", rw: 4, rh: 5 },
      { target: "1:1", rw: 1, rh: 1 },
      { target: "16:9", rw: 16, rh: 9 },
    ];
    for (const { target, rw, rh } of presets) {
      const v = await runAndProbe({ target, fill: "pad" }, target.replace(":", "x"));
      const expected = canvasFor(sourceW, sourceH, rw, rh);
      expect({ target, width: v?.width, height: v?.height }).toEqual({
        target,
        width: expected.cw,
        height: expected.ch,
      });
    }
  }, 120_000);

  it("crops to fill at the largest canvas that fits inside the source", async () => {
    for (const { target, rw, rh } of [
      { target: "9:16", rw: 9, rh: 16 },
      { target: "4:5", rw: 4, rh: 5 },
    ]) {
      const v = await runAndProbe({ target, fill: "crop" }, `crop-${target.replace(":", "x")}`);
      const expected = coverCanvasFor(sourceW, sourceH, rw, rh);
      expect({ target, width: v?.width, height: v?.height }).toEqual({
        target,
        width: expected.cw,
        height: expected.ch,
      });
    }
  }, 120_000);

  it("blur-fills the bars at the canvasFor canvas", async () => {
    const v = await runAndProbe({ target: "9:16", fill: "blur", blur: 24 }, "blur-916");
    const expected = canvasFor(sourceW, sourceH, 9, 16);
    expect(v?.width).toBe(expected.cw);
    expect(v?.height).toBe(expected.ch);
  }, 60_000);

  it("pads to a custom ratio", async () => {
    const v = await runAndProbe({ target: "custom", ratioW: 21, ratioH: 9 }, "custom-219");
    const expected = canvasFor(sourceW, sourceH, 21, 9);
    expect(v?.width).toBe(expected.cw);
    expect(v?.height).toBe(expected.ch);
  }, 60_000);

  it("rejects invalid color with 400", async () => {
    const res = await runTool({ color: "red" });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an unknown fill mode with 400", async () => {
    const res = await runTool({ fill: "stretch" });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an extreme custom ratio canvas with 400 RESULT_TOO_LARGE before FFmpeg runs (#5971)", async () => {
    // media-30s.mp4 is 480x270, so 1:100 would request a 480x48000 canvas.
    const res = await runTool(
      { target: "custom", ratioW: 1, ratioH: 100, fill: "pad" },
      { filename: "hero.mp4", content: HERO_MP4 },
    );
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("RESULT_TOO_LARGE");
    expect(body.error).toContain("480 x 48000");
  });
});
