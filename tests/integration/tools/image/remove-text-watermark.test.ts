/**
 * Integration tests for remove-text-watermark (/api/v1/tools/image/remove-text-watermark, #779).
 *
 * The tool needs the object-eraser-colorize bundle for every image. The
 * missing-bundle contract runs only when that capability is absent; the
 * installed lanes run when it is detected or REQUIRE_AI_FEATURES makes absence
 * a release failure. Detection also needs the bundled Tesseract binary, so
 * that lane skips on a machine without it.
 */

import { spawnSync } from "node:child_process";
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
const REQUIRE_AI_FEATURES = process.env.REQUIRE_AI_FEATURES === "1";
const AI_CAPABILITY = installedAiCapabilityGate(
  "remove-text-watermark",
  REQUIRE_AI_FEATURES,
  isToolInstalled,
);
const HAS_TESSERACT = spawnSync("tesseract", ["--version"], { stdio: "ignore" }).status === 0;
const URL = "/api/v1/tools/image/remove-text-watermark";
const W = 600;
const H = 400;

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

/** A flat grey photo with black "SAMPLE" lettering in the bottom-right corner. */
async function watermarked(): Promise<Buffer> {
  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#9a9a9a"/>
    <text x="400" y="370" font-family="DejaVu Sans, Arial, sans-serif" font-size="56" font-weight="bold" fill="#000000">SAMPLE</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function mean(
  buffer: Buffer,
  region: { left: number; top: number; width: number; height: number },
) {
  const { channels } = await sharp(buffer).extract(region).stats();
  return channels[0].mean;
}

describe("remove-text-watermark", () => {
  it.skipIf(!AI_CAPABILITY.runUnavailableContract)(
    "answers 409 FEATURE_NOT_INSTALLED naming the Object Eraser bundle",
    async () => {
      const res = await post(PNG, "test.png", "image/png", {
        regions: [{ x: 0, y: 0, width: 0.5, height: 0.5 }],
      });
      expect(res.statusCode).toBe(409);
      const json = JSON.parse(res.body);
      expect(json.code).toBe("FEATURE_NOT_INSTALLED");
      expect(json.feature).toBe("object-eraser-colorize");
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
    const res = await post(PNG, "test.png", "image/png", {
      regions: [{ x: 0.9, y: 0, width: 0.5, height: 0.5 }],
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe("Invalid settings");
  });

  describe.skipIf(!AI_CAPABILITY.runInstalledContract)(
    "with the object-eraser-colorize bundle installed",
    () => {
      it("erases a fixed region and leaves the rest of the photo alone", async () => {
        const input = await watermarked();
        const res = await post(input, "shoe.png", "image/png", {
          regions: [{ x: 0.62, y: 0.8, width: 0.36, height: 0.18 }],
        });
        expect(res.statusCode).toBe(202);
        const artifact = await waitForDownloadedJobArtifact(
          app,
          adminToken,
          "remove-text-watermark",
          JSON.parse(res.body).jobId as string,
          240_000,
        );
        expect(artifact.filename).toBe("shoe_erased.png");
        const lettering = { left: 400, top: 325, width: 190, height: 50 };
        // Black ink on grey: the erased area should be close to the grey backdrop.
        expect(await mean(input, lettering)).toBeLessThan(120);
        expect(await mean(artifact.buffer, lettering)).toBeGreaterThan(140);
        const away = { left: 0, top: 0, width: 300, height: 200 };
        expect(await mean(artifact.buffer, away)).toBeCloseTo(await mean(input, away), 0);
      }, 300_000);

      it.skipIf(!HAS_TESSERACT)(
        "finds the text itself when detection is on",
        async () => {
          const input = await watermarked();
          const res = await post(input, "shoe.png", "image/png", {
            detect: true,
            sensitivity: 80,
            regions: [{ x: 0.5, y: 0.7, width: 0.5, height: 0.3 }],
          });
          expect(res.statusCode).toBe(202);
          const artifact = await waitForDownloadedJobArtifact(
            app,
            adminToken,
            "remove-text-watermark",
            JSON.parse(res.body).jobId as string,
            240_000,
          );
          const lettering = { left: 400, top: 325, width: 190, height: 50 };
          expect(await mean(artifact.buffer, lettering)).toBeGreaterThan(140);
        },
        300_000,
      );
    },
  );
});
