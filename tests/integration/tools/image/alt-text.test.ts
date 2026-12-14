/**
 * Integration tests for the alt-text AI tool (/api/v1/tools/image/alt-text).
 *
 * Missing-bundle contracts run when `blip-image-captioning` is absent; the
 * installed happy path runs when it is detected or REQUIRE_AI_FEATURES makes
 * absence a release failure. The caption post-processing itself is covered by
 * packages/ai/python/tests/test_alt_text.py.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isToolInstalled } from "../../../../apps/api/src/lib/feature-status.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { installedAiCapabilityGate } from "../../../helpers/installed-ai-capability-gate.js";
import { waitForDownloadedJobArtifact } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate("alt-text", REQUIRE_AI_FEATURES, isToolInstalled);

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

function upload(settings: Record<string, unknown> = {}) {
  return createMultipartPayload([
    { name: "file", filename: "photo.png", contentType: "image/png", content: PNG },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
}

describe("alt-text", () => {
  // -- Missing-capability contract --

  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "returns 409 FEATURE_NOT_INSTALLED when the bundle is absent",
    async () => {
      const { body, contentType } = upload({ length: "short", style: "neutral" });

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/alt-text",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(409);
      const json = JSON.parse(res.body);
      expect(json.code).toBe("FEATURE_NOT_INSTALLED");
      expect(json.feature).toBe("blip-image-captioning");
      expect(json.featureName).toBe("AI Alt Text");
      expect(json.estimatedSize).toBe("2-3 GB");
    },
  );

  // -- Auth gate --

  it("rejects unauthenticated requests (401)", async () => {
    const { body, contentType } = upload();

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/alt-text",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  // -- Validation: settings parse before the bundle gate --

  it("rejects an unknown length with 400 before checking the bundle", async () => {
    const { body, contentType } = upload({ length: "tiny" });

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/alt-text",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Invalid settings");
    expect(json.code).not.toBe("FEATURE_NOT_INSTALLED");
  });

  // -- Installed bundle --

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)("with blip-image-captioning", () => {
    it("returns a plain-text caption capped at the selected length", async () => {
      const { body, contentType } = upload({ length: "short", style: "neutral" });

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/alt-text",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expect(res.statusCode).toBe(202);
      const json = JSON.parse(res.body);
      expect(json.jobId).toBeDefined();

      const artifact = await waitForDownloadedJobArtifact(
        app,
        adminToken,
        "alt-text",
        json.jobId as string,
        300_000,
      );
      expect(artifact.filename).toBe("photo_alt_text.txt");
      expect(artifact.contentType).toBe("text/plain");
      const caption = artifact.buffer.toString("utf8").trim();
      expect(caption.length).toBeGreaterThan(0);
      expect(caption.length).toBeLessThanOrEqual(80);
      expect(caption.endsWith(".") || /[!?]$/.test(caption)).toBe(true);
      expect(artifact.result.resultPayload?.caption).toBe(caption);
      expect(artifact.result.resultPayload?.model).toBe("blip-image-captioning-base");
    }, 360_000);
  });
});
