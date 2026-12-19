/**
 * Integration tests for the transcribe-audio tool (/api/v1/tools/audio/transcribe-audio).
 *
 * Missing-bundle contracts run only when the transcription capability is
 * absent. Installed happy paths run when the capability is detected or when
 * REQUIRE_AI_FEATURES makes its absence a release-gate failure.
 */

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isToolInstalled } from "../../../../apps/api/src/lib/feature-status.js";
import { fixtures } from "../../../fixtures/index.js";
import { installedAiCapabilityGate } from "../../../helpers/installed-ai-capability-gate.js";
import {
  expectKnownTranscript,
  expectSrtArtifact,
} from "../../../helpers/installed-ai-output-oracles.js";
import { waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP3 = readFileSync(fixtures.audio.tiny("mp3"));
const SPEECH_WAV = readFileSync(fixtures.audio.speech.wav);
const ZERO_LENGTH_PACKET_OGG = readFileSync(fixtures.audio.zeroLengthPacketOgg);
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate(
  "transcribe-audio",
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

describe("transcribe-audio", () => {
  // -- Missing-capability contract --

  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 409 FEATURE_NOT_INSTALLED when bundle is absent",
    async () => {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "tiny.mp3",
          contentType: "audio/mpeg",
          content: MP3,
        },
        { name: "settings", content: JSON.stringify({}) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/audio/transcribe-audio",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      });

      expect(res.statusCode).toBe(409);
      const json = JSON.parse(res.body);
      expect(json.code).toBe("FEATURE_NOT_INSTALLED");
      expect(json.feature).toBe("transcription");
      expect(json.featureName).toBe("Transcription");
      expect(json.estimatedSize).toBeDefined();
    },
  );

  // -- Validation (settings are parsed before the bundle gate, so these are 400) --

  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 400 for an unsupported model size (validates before the gate)",
    async () => {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "tiny.mp3",
          contentType: "audio/mpeg",
          content: MP3,
        },
        {
          name: "settings",
          content: JSON.stringify({ model: "huge" }),
        },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/audio/transcribe-audio",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      });

      expect(res.statusCode).toBe(400);
      const json = JSON.parse(res.body);
      expect(json.error).toBe("Invalid settings");
      expect(json.code).not.toBe("FEATURE_NOT_INSTALLED");
    },
  );

  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 400 even with invalid outputFormat (validates before the gate)",
    async () => {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "tiny.mp3",
          contentType: "audio/mpeg",
          content: MP3,
        },
        {
          name: "settings",
          content: JSON.stringify({ outputFormat: "doc" }),
        },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/audio/transcribe-audio",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      });

      // 400 because settings are validated before the bundle gate
      expect(res.statusCode).toBe(400);
      const json = JSON.parse(res.body);
      expect(json.error).toBe("Invalid settings");
      expect(json.code).not.toBe("FEATURE_NOT_INSTALLED");
    },
  );

  it("rejects unauthenticated requests (401)", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "tiny.mp3",
        contentType: "audio/mpeg",
        content: MP3,
      },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/audio/transcribe-audio",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  // -- Installed/required capability contract --

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)(
    "with transcription bundle installed",
    () => {
      it("transcribes audio to txt (202 + async)", async () => {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "speech-10s.wav",
            contentType: "audio/wav",
            content: SPEECH_WAV,
          },
          {
            name: "settings",
            content: JSON.stringify({ outputFormat: "txt" }),
          },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/audio/transcribe-audio",
          headers: {
            authorization: `Bearer ${adminToken}`,
            "content-type": contentType,
          },
          body,
        });

        expect(res.statusCode).toBe(202);
        const json = JSON.parse(res.body);
        expect(json.jobId).toBeDefined();
        expect(json.async).toBe(true);
        const artifact = await waitForDownloadedJobArtifact(
          app,
          adminToken,
          "transcribe-audio",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("speech-10s.txt");
        expect(artifact.contentType).toBe("text/plain");
        expect(artifact.result.resultPayload?.segments).toEqual(expect.any(Number));
        expect(artifact.result.resultPayload?.segments as number).toBeGreaterThan(0);
        expectKnownTranscript(artifact.buffer.toString("utf8"));
      }, 300_000);

      it("transcribes audio to srt with correct structure", async () => {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "speech-10s.wav",
            contentType: "audio/wav",
            content: SPEECH_WAV,
          },
          {
            name: "settings",
            content: JSON.stringify({ outputFormat: "srt" }),
          },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/audio/transcribe-audio",
          headers: {
            authorization: `Bearer ${adminToken}`,
            "content-type": contentType,
          },
          body,
        });

        expect(res.statusCode).toBe(202);
        const json = JSON.parse(res.body);
        expect(json.jobId).toBeDefined();
        const artifact = await waitForDownloadedJobArtifact(
          app,
          adminToken,
          "transcribe-audio",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("speech-10s.srt");
        expect(artifact.contentType).toBe("application/x-subrip");
        const subtitles = artifact.buffer.toString("utf8");
        expectSrtArtifact(subtitles);
        expectKnownTranscript(subtitles);
      }, 300_000);

      // PyAV refuses this file even though ffmpeg plays it (#4980).
      it("transcribes an Ogg that only the ffmpeg CLI can decode", async () => {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "speech-zero-length-packet.ogg",
            contentType: "audio/ogg",
            content: ZERO_LENGTH_PACKET_OGG,
          },
          {
            name: "settings",
            content: JSON.stringify({ outputFormat: "txt" }),
          },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/audio/transcribe-audio",
          headers: {
            authorization: `Bearer ${adminToken}`,
            "content-type": contentType,
          },
          body,
        });

        expect(res.statusCode).toBe(202);
        const json = JSON.parse(res.body);
        const artifact = await waitForDownloadedJobArtifact(
          app,
          adminToken,
          "transcribe-audio",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("speech-zero-length-packet.txt");
        expectKnownTranscript(artifact.buffer.toString("utf8"));
      }, 300_000);
    },
  );
});
