/**
 * Bundle-gated custom routes must validate the request body before they answer
 * 409 FEATURE_NOT_INSTALLED (#4367).
 *
 * `createToolRoute` already parses settings before its bundle check. The
 * hand-written AI routes used to run their gate first, so an invalid setting or
 * a garbage upload was reported as "feature not installed" until the bundle was
 * installed. These tests force the not-installed state (the per-fork DATA_DIR
 * starts empty) and prove that:
 *   - invalid settings or a bad file answer 400, and
 *   - valid settings still answer 409 with the same FEATURE_NOT_INSTALLED body.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const VIDEO = readFixture(fixtures.video.speech.mp4);
const AUDIO = readFixture(fixtures.audio.speech.wav);
const GARBAGE = Buffer.from("this is not an image");

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  await testApp.cleanup();
});

function post(url: string, fields: Parameters<typeof createMultipartPayload>[0]) {
  const { body, contentType } = createMultipartPayload(fields);
  return app.inject({
    method: "POST",
    url,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

function postImage(
  toolId: string,
  settings: Record<string, unknown>,
  file: { content: Buffer; filename: string } = { content: PNG, filename: "photo.png" },
) {
  return post(`/api/v1/tools/image/${toolId}`, [
    { name: "file", filename: file.filename, contentType: "image/png", content: file.content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
}

function expectNotInstalled(res: { statusCode: number; body: string }) {
  expect(res.statusCode).toBe(409);
  expect(JSON.parse(res.body)).toMatchObject({
    error: "Feature not installed",
    code: "FEATURE_NOT_INSTALLED",
    feature: expect.any(String),
    featureName: expect.any(String),
    estimatedSize: expect.any(String),
  });
}

function expectInvalidSettings(res: { statusCode: number; body: string }) {
  expect(res.statusCode).toBe(400);
  const body = JSON.parse(res.body);
  expect(body.error).toBe("Invalid settings");
  expect(body.code).not.toBe("FEATURE_NOT_INSTALLED");
}

// [toolId, invalid settings, valid settings]. The valid case must clear every
// route-local check so it reaches the bundle gate.
const SETTINGS_CASES: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
  ["remove-background", { model: "not-a-model" }, {}],
  ["blur-faces", { blurRadius: 0 }, {}],
  ["upscale", { faceEnhance: "maybe" }, {}],
  ["noise-removal", { tier: "ultra" }, {}],
  ["colorize", { intensity: 1.5 }, {}],
  ["transparency-fixer", { outputFormat: "jpg" }, {}],
  ["restore-photo", { fidelity: 1.5 }, {}],
  ["enhance-faces", { strength: 2 }, {}],
  ["background-replace", { color: "red" }, {}],
  ["blur-background", { intensity: 0 }, {}],
  ["red-eye-removal", { sensitivity: 200 }, {}],
  ["ai-canvas-expand", { tier: "ultra" }, { extendLeft: 20 }],
];

describe("bundle-gated image tools validate before the feature gate", () => {
  describe.each(SETTINGS_CASES)("%s", (toolId, invalidSettings, validSettings) => {
    it("answers 400 for invalid settings instead of 409", async () => {
      expectInvalidSettings(await postImage(toolId, invalidSettings));
    });

    it("still answers 409 for valid settings when the bundle is missing", async () => {
      expectNotInstalled(await postImage(toolId, validSettings));
    });
  });

  it("remove-background rejects a garbage file with 400 before the gate", async () => {
    const res = await postImage("remove-background", {}, { content: GARBAGE, filename: "bad.png" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid image/i);
  });

  it("erase-object validates settings and both images before the gate", async () => {
    const fields = (quality: string) => [
      { name: "file", filename: "photo.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: PNG },
      { name: "format", content: "png" },
      { name: "quality", content: quality },
      { name: "qualityMode", content: "fast" },
    ];

    // The route defaults a falsy quality to 95, so use a value above the cap.
    expectInvalidSettings(await post("/api/v1/tools/image/erase-object", fields("200")));
    expectNotInstalled(await post("/api/v1/tools/image/erase-object", fields("95")));
  });

  it("passport-photo analyze rejects a garbage file with 400 before the gate", async () => {
    const fields = [
      { name: "file", filename: "bad.png", contentType: "image/png", content: GARBAGE },
    ];
    const res = await post("/api/v1/tools/image/passport-photo/analyze", fields);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid image/i);
  });

  it("passport-photo analyze keeps the valid-file 409 path", async () => {
    const fields = [
      { name: "file", filename: "photo.png", contentType: "image/png", content: PNG },
    ];
    expectNotInstalled(await post("/api/v1/tools/image/passport-photo/analyze", fields));
  });
});

describe("bundle-gated media tools validate settings before the feature gate", () => {
  it("transcribe-audio answers 400 for invalid settings and 409 for valid ones", async () => {
    const postAudio = (settings: Record<string, unknown>) =>
      post("/api/v1/tools/audio/transcribe-audio", [
        {
          name: "file",
          filename: "speech.wav",
          contentType: "audio/wav",
          content: AUDIO,
        },
        { name: "settings", content: JSON.stringify(settings) },
      ]);

    expectInvalidSettings(await postAudio({ outputFormat: "pdf" }));
    expectNotInstalled(await postAudio({}));
  });

  it("auto-subtitles answers 400 for invalid settings and 409 for valid ones", async () => {
    const postVideo = (settings: Record<string, unknown>) =>
      post("/api/v1/tools/video/auto-subtitles", [
        { name: "file", filename: "speech.mp4", contentType: "video/mp4", content: VIDEO },
        { name: "settings", content: JSON.stringify(settings) },
      ]);

    expectInvalidSettings(await postVideo({ format: "pdf" }));
    expectNotInstalled(await postVideo({}));
  });
});
