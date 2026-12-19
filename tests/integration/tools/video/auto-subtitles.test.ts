/**
 * Integration tests for the auto-subtitles tool (/api/v1/tools/video/auto-subtitles).
 *
 * Missing-bundle contracts run only when the transcription capability is
 * absent. Installed happy paths run when the capability is detected or when
 * REQUIRE_AI_FEATURES makes its absence a release-gate failure.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isToolInstalled } from "../../../../apps/api/src/lib/feature-status.js";
import { fixtures } from "../../../fixtures/index.js";
import { installedAiCapabilityGate } from "../../../helpers/installed-ai-capability-gate.js";
import {
  expectKnownTranscript,
  expectSrtArtifact,
  expectVttArtifact,
} from "../../../helpers/installed-ai-output-oracles.js";
import { settledJobRow, waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const MP4 = readFileSync(fixtures.video.tiny("mp4"));
const SPEECH_MP4 = readFileSync(fixtures.video.speech.mp4);
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate(
  "auto-subtitles",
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

describe("auto-subtitles", () => {
  // -- Missing-capability contract --

  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 409 FEATURE_NOT_INSTALLED when bundle is absent",
    async () => {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "tiny.mp4",
          contentType: "video/mp4",
          content: MP4,
        },
        { name: "settings", content: JSON.stringify({}) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/video/auto-subtitles",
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
    "returns 400 even with invalid format (validates before the gate)",
    async () => {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "tiny.mp4",
          contentType: "video/mp4",
          content: MP4,
        },
        {
          name: "settings",
          content: JSON.stringify({ format: "ass" }),
        },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/video/auto-subtitles",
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
        filename: "tiny.mp4",
        contentType: "video/mp4",
        content: MP4,
      },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/video/auto-subtitles",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  // Installed-only: the route has to get past the bundle gate to admit the file.
  // Kept above the installed-contract marker, whose oracle accounting covers
  // only transcript-producing jobs.
  describe.skipIf(!AI_CAPABILITY.runInstalledContract)("with no audio track", () => {
    it.skipIf(!ffmpegAvailable())(
      "fails a video with no audio track as a 400 input error",
      async () => {
        const dir = mkdtempSync(join(tmpdir(), "auto-subtitles-silent-"));
        const silentPath = join(dir, "silent.mp4");
        const made = spawnSync(
          "ffmpeg",
          ["-f", "lavfi", "-i", "color=red:s=64x64:d=1", "-an", "-y", silentPath],
          { timeout: 15_000 },
        );
        expect(made.status, made.stderr?.toString()).toBe(0);

        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "silent.mp4",
            contentType: "video/mp4",
            content: readFileSync(silentPath),
          },
          { name: "settings", content: JSON.stringify({}) },
        ]);
        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/video/auto-subtitles",
          headers: {
            authorization: `Bearer ${adminToken}`,
            "content-type": contentType,
          },
          body,
        });

        // The route admits the file (ingress doesn't look for audio); the job
        // then refuses it with the 400 video-loudnorm answers for the same file.
        expect(res.statusCode).toBe(202);
        const { jobId } = JSON.parse(res.body) as { jobId: string };
        await expect(
          waitForDownloadedJobArtifact(app, adminToken, "auto-subtitles", jobId, 60_000),
        ).rejects.toThrow();
        const row = await settledJobRow(jobId);
        expect(row?.status).toBe("failed");
        expect((row?.error as { httpStatus?: number } | null)?.httpStatus).toBe(400);
      },
      90_000,
    );
  });

  // -- Installed/required capability contract --

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)(
    "with transcription bundle installed",
    () => {
      it("generates subtitles from video (202 + async)", async () => {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "speech-10s.mp4",
            contentType: "video/mp4",
            content: SPEECH_MP4,
          },
          {
            name: "settings",
            content: JSON.stringify({ format: "srt" }),
          },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/video/auto-subtitles",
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
          "auto-subtitles",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("speech-10s.srt");
        expect(artifact.contentType).toBe("application/x-subrip");
        const subtitles = artifact.buffer.toString("utf8");
        expectSrtArtifact(subtitles);
        expectKnownTranscript(subtitles);
      }, 300_000);

      it("generates VTT subtitles from video", async () => {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "speech-10s.mp4",
            contentType: "video/mp4",
            content: SPEECH_MP4,
          },
          {
            name: "settings",
            content: JSON.stringify({ format: "vtt" }),
          },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/video/auto-subtitles",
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
          "auto-subtitles",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("speech-10s.vtt");
        expect(artifact.contentType).toBe("text/vtt");
        const subtitles = artifact.buffer.toString("utf8");
        expectVttArtifact(subtitles);
        expectKnownTranscript(subtitles);
      }, 300_000);
    },
  );
});
