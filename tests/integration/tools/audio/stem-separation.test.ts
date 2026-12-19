/**
 * Integration tests for the stem-separation AI tool (/api/v1/tools/audio/stem-separation).
 *
 * Missing-bundle contracts run when `stem-separation` is absent; the installed
 * happy paths run when it is detected or REQUIRE_AI_FEATURES makes absence a
 * release failure. The bundle is not published yet, so CI exercises the
 * missing-bundle lane; the sidecar maths is covered by
 * packages/ai/python/tests/test_stem_separation.py.
 */

import { readFileSync } from "node:fs";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isToolInstalled } from "../../../../apps/api/src/lib/feature-status.js";
import { fixtures } from "../../../fixtures/index.js";
import { installedAiCapabilityGate } from "../../../helpers/installed-ai-capability-gate.js";
import { waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP3 = readFileSync(fixtures.audio.tiny("mp3"));
const SPEECH_WAV = readFileSync(fixtures.audio.speech.wav);
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate(
  "stem-separation",
  REQUIRE_AI_FEATURES,
  isToolInstalled,
);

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

function upload(settings: Record<string, unknown> = {}, content: Buffer = MP3) {
  return createMultipartPayload([
    { name: "file", filename: "song.mp3", contentType: "audio/mpeg", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
}

function post(payload: { body: Buffer; contentType: string }, token: string | null = adminToken) {
  return app.inject({
    method: "POST",
    url: "/api/v1/tools/audio/stem-separation",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": payload.contentType,
    },
    body: payload.body,
  });
}

describe("stem-separation", () => {
  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 409 FEATURE_NOT_INSTALLED when the bundle is absent",
    async () => {
      const res = await post(upload({ mode: "four-stem" }));

      expect(res.statusCode).toBe(409);
      const json = JSON.parse(res.body);
      expect(json.code).toBe("FEATURE_NOT_INSTALLED");
      expect(json.feature).toBe("stem-separation");
      expect(json.featureName).toBe("Stem Separation");
      expect(json.estimatedSize).toBe("2-3 GB");
    },
  );

  it("rejects unauthenticated requests (401)", async () => {
    const res = await post(upload(), null);
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ["mode", { mode: "six-stem" }],
    ["model", { model: "mdx_extra_q" }],
    ["outputFormat", { outputFormat: "ogg" }],
  ])("rejects an unsupported %s with 400 before checking the bundle", async (_name, settings) => {
    const res = await post(upload(settings));

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.code).not.toBe("FEATURE_NOT_INSTALLED");
  });

  it("answers 400 when no file is sent", async () => {
    const payload = createMultipartPayload([{ name: "settings", content: "{}" }]);
    const res = await post(payload);
    expect(res.statusCode).toBe(400);
  });

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)("with stem-separation installed", () => {
    it("returns vocals and accompaniment as separate files in a ZIP", async () => {
      const res = await post(upload({ mode: "two-stem", outputFormat: "wav" }, SPEECH_WAV));
      expect(res.statusCode).toBe(202);
      const json = JSON.parse(res.body);

      const artifact = await waitForDownloadedJobArtifact(
        app,
        adminToken,
        "stem-separation",
        json.jobId as string,
        900_000,
      );
      expect(artifact.filename).toBe("song_stems.zip");
      expect(artifact.contentType).toBe("application/zip");
      const names = new AdmZip(artifact.buffer).getEntries().map((e) => e.entryName);
      expect(names.sort()).toEqual(["song_accompaniment.wav", "song_vocals.wav"]);
    }, 960_000);

    it("returns drums, bass, other and vocals in four-stem mode", async () => {
      const res = await post(upload({ mode: "four-stem", outputFormat: "flac" }, SPEECH_WAV));
      expect(res.statusCode).toBe(202);
      const json = JSON.parse(res.body);

      const artifact = await waitForDownloadedJobArtifact(
        app,
        adminToken,
        "stem-separation",
        json.jobId as string,
        900_000,
      );
      const names = new AdmZip(artifact.buffer).getEntries().map((e) => e.entryName);
      expect(names.sort()).toEqual([
        "song_bass.flac",
        "song_drums.flac",
        "song_other.flac",
        "song_vocals.flac",
      ]);
      expect(artifact.result.resultPayload?.stems).toEqual(["drums", "bass", "other", "vocals"]);
    }, 960_000);
  });
});
