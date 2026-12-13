/**
 * Integration tests for the OCR AI tool (/api/v1/tools/image/ocr).
 *
 * OCR is always accepted asynchronously. Fast is built in; Balanced and Best
 * return 409 when the optional accurate runtime is unavailable.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../../apps/api/src/config.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { expectOutcomeOrSkip } from "../../../helpers/response-oracle.js";
import {
  AcceptedJobTimeoutError,
  cancelAcceptedJobAndWait,
  waitForAcceptedJobOrCancel,
} from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const HEIC = readFixture(fixtures.image.base.heic200);
const TINY = readFixture(fixtures.image.edge.px1);
const MULTIPAGE_TIFF = readFixture(fixtures.image.multipageTiff);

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

async function awaitOcrResult(
  response: { statusCode: number; body: string },
  options: { allowFailure?: boolean; timeoutMs?: number } = {},
): Promise<Record<string, unknown> | undefined> {
  if (response.statusCode === 409 || response.statusCode === 501) return undefined;

  expect(response.statusCode).toBe(202);
  const accepted = JSON.parse(response.body) as { jobId?: string; async?: boolean };
  expect(accepted).toMatchObject({ jobId: expect.any(String), async: true });
  try {
    const result = await waitForAcceptedJobOrCancel(
      accepted.jobId as string,
      "ai",
      options.timeoutMs ?? 25_000,
    );
    return (result?.resultPayload ?? {}) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof AcceptedJobTimeoutError) throw error;
    if (options.allowFailure) return undefined;
    throw error;
  }
}

describe("ocr", () => {
  // ── Processing (sidecar-dependent) ────────────────────────────────

  it("accepts built-in Fast OCR asynchronously", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ quality: "fast", language: "en" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    const result = await awaitOcrResult(res);
    expect(result).toMatchObject({ requestedQuality: "fast", actualQuality: "fast" });
  }, 60_000);

  it("processes with default settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    const result = await awaitOcrResult(res);
    expect(result?.text).toBeDefined();
    expect(result?.engine).toBeDefined();
  }, 60_000);

  it("accepts quality=fast", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ quality: "fast", language: "en" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    await awaitOcrResult(res);
  }, 60_000);

  it("accepts quality=best or reports the optional runtime unavailable", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ quality: "best" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [202, 409, 501], context);
    await awaitOcrResult(res);
  }, 60_000);

  it("accepts explicit language and enhance=false", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ language: "en", enhance: false }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    await awaitOcrResult(res);
  }, 60_000);

  it("accepts the backward-compatible engine param", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ engine: "tesseract", language: "en" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    await awaitOcrResult(res);
  }, 60_000);

  it("handles HEIC input asynchronously", { timeout: 120_000 }, async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.heic", contentType: "image/heic", content: HEIC },
      { name: "settings", content: JSON.stringify({ quality: "fast", language: "en" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    await awaitOcrResult(res);
  });

  // #4364: only page 1 of a multi-page TIFF used to reach the OCR engine.
  it("reads every page of a multi-page TIFF", { timeout: 360_000 }, async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "multipage.tiff",
        contentType: "image/tiff",
        content: MULTIPAGE_TIFF,
      },
      { name: "settings", content: JSON.stringify({ quality: "fast", language: "en" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // Ten pages of OCR, two Tesseract passes each. On an idle hosted shard
    // the job measured 28.8 s (2026-12-13, run 49151747427); on a loaded one
    // it outlasted the old 100 s window on three PRs (#6233). It gets its own
    // budget rather than the shared 25 s default, and a stuck job is still
    // canceled and failed well inside the shard's 45-minute job timeout.
    const result = await awaitOcrResult(res, { timeoutMs: 300_000 });
    const text = String(result?.text ?? "");
    expect(text.match(/^--- Page \d+ ---$/gm)).toHaveLength(10);
    expect(text).toMatch(/--- Page 10 ---\s+Multipage[\s\S]*Page\s*10/);
    expect(result?.warnings).toEqual([]);
  });

  it("handles a 1x1 pixel input without leaking its async job", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
      { name: "settings", content: JSON.stringify({ quality: "fast", language: "en" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    await awaitOcrResult(res, { allowFailure: true });
  }, 60_000);

  // ── Validation (always testable) ──────────────────────────────────

  it("rejects requests without a file (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ quality: "fast" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // 400 when sidecar is available, 409 when not (isToolInstalled check fires first)
    expectOutcomeOrSkip(res, [400, 409], context);
    if (res.statusCode === 400) {
      const json = JSON.parse(res.body);
      expect(json.error).toMatch(/no image/i);
    }
  });

  it("rejects invalid settings JSON (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "{{bad json}}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [400, 409], context);
  });

  it("rejects invalid quality value (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ quality: "ultra" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [400, 409], context);
  });

  it("rejects invalid language value (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        content: JSON.stringify({ language: "klingon" }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [400, 409], context);
  });

  it("rejects unauthenticated requests (401)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });
});

/**
 * #4425: the 40 MP cap used to run only in the worker, so an over-limit upload
 * got a 202 and a failed job. The route now reads the header and answers 400
 * before enqueueing, and the cap follows MAX_OCR_INPUT_PIXELS.
 */
describe("OCR pixel limits (#4425)", () => {
  let overLimit: Buffer;
  let atLimit: Buffer;

  beforeAll(async () => {
    const png = (width: number, height: number) =>
      sharp({ create: { width, height, channels: 3, background: "#000" } })
        .png({ compressionLevel: 9 })
        .toBuffer();
    overLimit = await png(7_500, 6_000);
    atLimit = await png(6_000, 5_000);
  });

  async function submit(content: Buffer, filename: string) {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename, contentType: "image/png", content },
      { name: "settings", content: JSON.stringify({ quality: "fast", language: "en" }) },
    ]);
    return app.inject({
      method: "POST",
      url: "/api/v1/tools/image/ocr",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });
  }

  async function cancelAccepted(res: { statusCode: number; body: string }) {
    expect(res.statusCode, res.body).toBe(202);
    const accepted = JSON.parse(res.body) as { jobId: string; async: boolean };
    expect(accepted.async).toBe(true);
    await cancelAcceptedJobAndWait(accepted.jobId, "ai");
  }

  it("refuses a 45 MP image at submit with a 400 that names the limit", async () => {
    const res = await submit(overLimit, "limits-45mp.png");

    expect(res.statusCode, res.body).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({
      error: "Image exceeds the 40,000,000 pixel safety limit (7500x6000)",
      code: "IMAGE_TOO_LARGE",
    });
  });

  it("accepts a 30 MP image", async () => {
    await cancelAccepted(await submit(atLimit, "limits-30mp.png"));
  });

  it("follows a raised MAX_OCR_INPUT_PIXELS", async () => {
    const previous = env.MAX_OCR_INPUT_PIXELS;
    env.MAX_OCR_INPUT_PIXELS = 50_000_000;
    try {
      await cancelAccepted(await submit(overLimit, "limits-45mp.png"));
    } finally {
      env.MAX_OCR_INPUT_PIXELS = previous;
    }
  });

  it("treats MAX_OCR_INPUT_PIXELS=0 as no OCR-specific limit", async () => {
    const previous = env.MAX_OCR_INPUT_PIXELS;
    env.MAX_OCR_INPUT_PIXELS = 0;
    try {
      await cancelAccepted(await submit(overLimit, "limits-45mp.png"));
    } finally {
      env.MAX_OCR_INPUT_PIXELS = previous;
    }
  });
});
