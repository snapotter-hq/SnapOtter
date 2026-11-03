/**
 * Integration tests for the erase-object AI tool (/api/v1/tools/image/erase-object).
 *
 * This tool requires BOTH an image and a mask file. The Python sidecar may not
 * be running, so processing tests accept both 200 (sidecar available) and
 * 501 (feature not installed). Validation paths are always testable.
 */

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
const HEIC = readFixture(fixtures.image.base.heic200);
const TINY = readFixture(fixtures.image.edge.px1);
// Use the same PNG as a mask (any valid image works for test purposes)
const MASK = readFixture(fixtures.image.base.png200);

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

describe("erase-object", () => {
  // ── Processing (sidecar-dependent) ────────────────────────────────

  it("responds to the route with image and mask (202 or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
  }, 60_000);

  it("processes with default format and quality (202 or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
    if (res.statusCode === 202) {
      const result = JSON.parse(res.body);
      expect(result.jobId).toBeDefined();
      expect(result.async).toBe(true);
    }
  }, 60_000);

  it("accepts explicit format=jpg and quality=80 (202 or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      { name: "format", content: "jpg" },
      { name: "quality", content: "80" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
  }, 60_000);

  it("accepts format=webp (202 or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      { name: "format", content: "webp" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
  }, 60_000);

  it("handles HEIC image input (202 or 501)", { timeout: 120_000 }, async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.heic", contentType: "image/heic", content: HEIC },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
  });

  it("handles 1x1 pixel image input (200, 422, or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: TINY },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 422, 501], context);
  }, 60_000);

  // ── Validation (always testable) ──────────────────────────────────

  it("rejects requests without an image file (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // 400 when sidecar is available, 501 when not (isToolInstalled check fires first)
    expectOutcomeOrSkip(res, [400, 501], context);
    if (res.statusCode === 400) {
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/no image/i);
    }
  });

  it("rejects requests without a mask file (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // 400 for missing mask or 501 for sidecar not installed
    expectOutcomeOrSkip(res, [400, 501], context);
    if (res.statusCode === 400) {
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/mask/i);
    }
  });

  it("rejects invalid format value (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      { name: "format", content: "bmp" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [400, 501], context);
  });

  it("rejects quality out of range (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      { name: "quality", content: "200" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [400, 501], context);
  });

  it("rejects unauthenticated requests (401)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });

  it("accepts format=avif (202 or 501)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      { name: "format", content: "avif" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/erase-object",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 501], context);
  }, 60_000);

  it("handles two sequential erase requests (202 or 501)", async (context) => {
    for (const filename of ["first.png", "second.png"]) {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename, contentType: "image/png", content: PNG },
        { name: "mask", filename: "mask.png", contentType: "image/png", content: MASK },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/erase-object",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });

      expectOutcomeOrSkip(res, [202, 501], context);
      if (res.statusCode === 202) {
        const result = JSON.parse(res.body);
        expect(result.jobId).toBeDefined();
        expect(result.async).toBe(true);
      }
    }
  }, 120_000);
});
