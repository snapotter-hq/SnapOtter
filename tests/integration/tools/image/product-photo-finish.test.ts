/**
 * Integration tests for product-photo-finish (/api/v1/tools/image/product-photo-finish, #1195).
 *
 * The tool needs the background-removal bundle for every image. Missing-bundle
 * contracts run only when that capability is absent; the installed happy path
 * runs when it is detected or REQUIRE_AI_FEATURES makes absence a release
 * failure. CI shards have no rembg, so only the first lane runs there.
 */

import sharp from "sharp";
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
const PORTRAIT = readFixture(fixtures.image.portrait.jpg);
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate(
  "product-photo-finish",
  REQUIRE_AI_FEATURES,
  isToolInstalled,
);
const URL = "/api/v1/tools/image/product-photo-finish";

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

function post(content: Buffer, filename: string, contentType: string, settings: unknown) {
  const { body, contentType: type } = createMultipartPayload([
    { name: "file", filename, contentType, content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return app.inject({
    method: "POST",
    url: URL,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": type },
    body,
  });
}

describe("product-photo-finish", () => {
  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "answers 409 FEATURE_NOT_INSTALLED naming background-removal, not face-detection",
    async () => {
      const res = await post(PNG, "test.png", "image/png", {});
      expect(res.statusCode).toBe(409);
      const json = JSON.parse(res.body);
      expect(json.code).toBe("FEATURE_NOT_INSTALLED");
      expect(json.feature).toBe("background-removal");
      expect(json.featureName).toBe("Background Removal");
    },
  );

  it("rejects unauthenticated requests (401)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "{}" },
    ]);
    const res = await app.inject({
      method: "POST",
      url: URL,
      headers: { "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates settings before the bundle gate", async () => {
    const res = await post(PNG, "test.png", "image/png", { margin: 99 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe("Invalid settings");
  });

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)(
    "with background-removal bundle installed",
    () => {
      it("crops around the subject and returns a smaller image", async () => {
        const res = await post(PORTRAIT, "portrait.jpg", "image/jpeg", {
          margin: 6,
          outputFormat: "jpeg",
        });
        expect(res.statusCode).toBe(202);
        const json = JSON.parse(res.body);
        const artifact = await waitForDownloadedJobArtifact(
          app,
          adminToken,
          "product-photo-finish",
          json.jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("portrait_finished.jpg");
        expect(artifact.contentType).toBe("image/jpeg");
        const before = await sharp(PORTRAIT).metadata();
        const after = await sharp(artifact.buffer).metadata();
        expect(after.width as number).toBeLessThanOrEqual(before.width as number);
        expect(after.height as number).toBeLessThanOrEqual(before.height as number);
      }, 300_000);
    },
  );
});
