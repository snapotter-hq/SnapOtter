/**
 * Integration tests for the smart-crop tool (/api/v1/tools/image/smart-crop).
 *
 * Smart crop has three modes:
 *   - subject (Sharp attention/entropy strategy)
 *   - face (AI face detection via MediaPipe, falls back to subject)
 *   - trim (Sharp trim with optional pad-to-square)
 *
 * The "face" mode requires the Python sidecar. "subject" and "trim" are
 * Sharp-only and always work. The tool goes through createToolRoute which
 * checks TOOL_BUNDLE_MAP, so 501 is possible when the bundle is not installed.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { expectOutcome, expectOutcomeOrSkip } from "../../../helpers/response-oracle.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const _JPG = readFixture(fixtures.image.base.jpg100);
const HEIC = readFixture(fixtures.image.base.heic200);
const TINY = readFixture(fixtures.image.edge.px1);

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

describe("Smart Crop", () => {
  // ── Processing ───────────────────────────────────────────────────

  it("route exists and responds to POST", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);
  }, 60_000);

  it("accepts default settings (subject mode)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);

    if (res.statusCode === 200) {
      const result = JSON.parse(res.body);
      expect(result.downloadUrl).toBeDefined();
      expect(result.processedSize).toBeGreaterThan(0);
    }

    if (res.statusCode === 501) {
      const result = JSON.parse(res.body);
      expect(result.code).toBe("FEATURE_NOT_INSTALLED");
    }
  }, 60_000);

  it("subject mode with explicit dimensions", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ mode: "subject", width: 100, height: 100 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);

    if (res.statusCode === 200) {
      const result = JSON.parse(res.body);
      const dlRes = await app.inject({
        method: "GET",
        url: result.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const meta = await sharp(dlRes.rawPayload).metadata();
      expect(meta.width).toBe(100);
      expect(meta.height).toBe(100);
    }
  }, 60_000);

  it("subject mode with entropy strategy", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({
          mode: "subject",
          strategy: "entropy",
          width: 120,
          height: 120,
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);
  }, 60_000);

  it("subject mode with padding", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ mode: "subject", width: 80, height: 80, padding: 10 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);

    if (res.statusCode === 200) {
      const result = JSON.parse(res.body);
      const dlRes = await app.inject({
        method: "GET",
        url: result.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const meta = await sharp(dlRes.rawPayload).metadata();
      expect(meta.width).toBe(80);
      expect(meta.height).toBe(80);
    }
  }, 60_000);

  it("face mode (AI-dependent, falls back to subject)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({
          mode: "face",
          width: 100,
          height: 100,
          facePreset: "head-shoulders",
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);
  }, 60_000);

  it("trim mode removes whitespace", async (context) => {
    const BLANK = readFixture(fixtures.image.edge.blank);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test-blank.png", contentType: "image/png", content: BLANK },
      {
        name: "settings",
        content: JSON.stringify({ mode: "trim", threshold: 30 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    // trim on a blank image may 422 or succeed with a tiny result
    expectOutcomeOrSkip(res, [200, 202, 422, 501], context);
  }, 60_000);

  it("trim mode with padToSquare and targetSize", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({
          mode: "trim",
          padToSquare: true,
          targetSize: 256,
          padColor: "#ffffff",
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);

    if (res.statusCode === 200) {
      const result = JSON.parse(res.body);
      const dlRes = await app.inject({
        method: "GET",
        url: result.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const meta = await sharp(dlRes.rawPayload).metadata();
      expect(meta.width).toBe(256);
      expect(meta.height).toBe(256);
    }
  }, 60_000);

  it("trim mode keeps a margin that grows with padding (#1194)", async () => {
    const red = await sharp({
      create: { width: 50, height: 30, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer();
    const product = await sharp({
      create: { width: 200, height: 100, channels: 3, background: "#808080" },
    })
      .composite([{ input: red, left: 60, top: 20 }])
      .png()
      .toBuffer();

    for (const [padding, expected] of [
      [0, [50, 30]],
      [20, [60, 36]],
    ] as const) {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "product.png", contentType: "image/png", content: product },
        { name: "settings", content: JSON.stringify({ mode: "trim", padding }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/smart-crop",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      });

      expect([200, 202]).toContain(res.statusCode);

      if (res.statusCode === 200) {
        const result = JSON.parse(res.body);
        const dlRes = await app.inject({
          method: "GET",
          url: result.downloadUrl,
          headers: { authorization: `Bearer ${adminToken}` },
        });
        const meta = await sharp(dlRes.rawPayload).metadata();
        expect([meta.width, meta.height]).toEqual(expected);
      }
    }
  }, 60_000);

  it("handles HEIC input", { timeout: 120_000 }, async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.heic", contentType: "image/heic", content: HEIC },
      {
        name: "settings",
        content: JSON.stringify({ mode: "subject", width: 100, height: 100 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 501], context);
  });

  it("handles 1x1 pixel input", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expectOutcomeOrSkip(res, [200, 202, 422, 501], context);
  }, 60_000);

  // ── Validation (always testable) ─────────────────────────────────

  it("rejects requests without a file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/no file/i);
  });

  it("rejects invalid settings JSON", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "not json{{{" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/json/i);
  });

  it("rejects padding out of range", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ padding: 100 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/invalid settings/i);
  });

  // Sharp throws a bare Error or allocates unbounded memory for these, which
  // used to reach the worker as a server fault instead of a 400 (#2064, #2203).
  it.each([
    ["a width past Sharp's own limit", { width: 100_000_001, height: 10 }],
    ["a targetSize past the square ceiling", { mode: "trim", padToSquare: true, targetSize: 8193 }],
    ["an unpadded pair over the 64 MP output pixel limit", { width: 8192, height: 8193 }],
    ["a padded pair over the 64 MP pixel limit", { width: 8000, height: 8000, padding: 10 }],
  ])("answers 400 for %s", async (_label, settings) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify(settings) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid settings/i);
  });

  // padColor went to Sharp as three hex slices with nothing in front of them,
  // so "#fff" became NaN and failed in the worker instead of here (#2201).
  it("answers 400 naming padColor for a colour that is not #rrggbb", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ mode: "trim", padToSquare: true, padColor: "#fff" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/invalid settings/i);
    expect(result.details).toMatch(/^padColor: Use a six-digit hex color/);
  });

  it("rejects unauthenticated requests", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/smart-crop",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });
});
