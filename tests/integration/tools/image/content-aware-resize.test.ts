/**
 * Integration tests for the content-aware resize (seam carving via caire) API endpoint.
 *
 * This tool uses the caire Go binary. In environments where caire is not
 * installed the job fails with 503 ENGINE_UNAVAILABLE. Tests gracefully handle
 * both scenarios while still verifying route existence and input validation.
 *
 * The route runs through createToolRoute with executionHint "long", so a valid
 * request answers 202 and the carve runs on the queue (#4338). settle() waits
 * on the durable job row and hands back the old synchronous shape: 200 with
 * the result, or the status and error body the worker recorded.
 */

import { MAX_RESIZE_OUTPUT_DIMENSION } from "@snapotter/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { expectOutcomeOrSkip } from "../../../helpers/response-oracle.js";
import { settleAcceptedResponse as settle } from "../../settle-job.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG_200x150 = readFixture(fixtures.image.base.png200);
const HEIC = readFixture(fixtures.image.base.heic200);
const JPG = readFixture(fixtures.image.base.jpg100);
const PORTRAIT = readFixture(fixtures.image.portrait.jpg);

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

describe("Content-Aware Resize", () => {
  it("answers 202 with a job id, then settles on the queue (#4338)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ width: 150, height: 120, protectFaces: false }),
      },
    ]);

    const accepted = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });
    expect(accepted.statusCode, accepted.body).toBe(202);
    const acceptedBody = JSON.parse(accepted.body);
    expect(acceptedBody).toMatchObject({ async: true, jobId: expect.any(String) });
    expect(acceptedBody.progressUrl).toBe(`/api/v1/jobs/${acceptedBody.jobId}/progress`);

    const res = await settle(accepted);

    // 200 = caire available, 503 = caire not found (ENGINE_UNAVAILABLE)
    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("rejects fractional values for caire's integer-only flags", async () => {
    for (const settings of [
      { width: 100.5 },
      { height: 80.25 },
      { blurRadius: 2.5 },
      { sobelThreshold: 10.5 },
    ]) {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
        { name: "settings", content: JSON.stringify(settings) },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      });
      expect(res.statusCode, JSON.stringify(settings)).toBe(400);
    }
  }, 60_000);

  it("rejects requests without a file", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ width: 150 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects requests without width, height, or square", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ protectFaces: false }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const resBody = JSON.parse(res.body);
    expect(resBody.error).toBe("Invalid settings");
    expect(resBody.details).toContain("width, height, or square");
  });

  it("processes with only width specified", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 150, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    // Accept 200 (caire available) or 503 (caire not available)
    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      expect(resBody.width).toBe(150);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("enlarges one side while the other is 1 px without crashing caire (#6293)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ width: 400, height: 1, protectFaces: false }),
      },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.width).toBe(400);
      expect(resBody.height).toBe(1);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("resizes to 1 x 1 with Protect faces on instead of crashing caire (#6300)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "multi-face.webp",
        contentType: "image/webp",
        content: readFixture(fixtures.image.valid.multiFace),
      },
      {
        name: "settings",
        content: JSON.stringify({ width: 1, height: 1, protectFaces: true }),
      },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.width).toBe(1);
      expect(resBody.height).toBe(1);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("answers 400, not 500, when Protect faces cannot honour the size (#6294)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "portrait.jpg", contentType: "image/jpeg", content: PORTRAIT },
      { name: "settings", content: JSON.stringify({ width: 200, protectFaces: true }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [400, 503], context);
    if (res.statusCode === 400) {
      expect(JSON.parse(res.body).error).toMatch(/Protect faces/);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("processes with only height specified", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ height: 120, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      expect(resBody.height).toBe(120);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("supports enlargement via seam insertion", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 300, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    // 200 = caire enlarged successfully, 503 = caire not available
    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      expect(resBody.width).toBe(300);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("accepts blurRadius and sobelThreshold options", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({
          width: 150,
          protectFaces: false,
          blurRadius: 6,
          sobelThreshold: 4,
        }),
      },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      expect(resBody.width).toBe(150);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("supports square mode", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ square: true, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      // Square mode produces equal width and height
      expect(resBody.width).toBe(resBody.height);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("rejects invalid blurRadius", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ width: 150, blurRadius: 50 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid sobelThreshold", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ width: 150, sobelThreshold: 0 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid settings JSON", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: "not-json{{{" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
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

  it("rejects invalid image data", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "bad.png",
        contentType: "image/png",
        content: Buffer.from("not an image"),
      },
      { name: "settings", content: JSON.stringify({ width: 150 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/invalid image/i);
  });

  it("handles HEIC input (decodes before processing)", { timeout: 120_000 }, async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.heic", contentType: "image/heic", content: HEIC },
      { name: "settings", content: JSON.stringify({ width: 150, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    // HEIC decode or caire may not be available (503 ENGINE_UNAVAILABLE)
    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  });

  it("processes both width and height simultaneously", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ width: 120, height: 100, protectFaces: false }),
      },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
      expect(resBody.width).toBe(120);
      expect(resBody.height).toBe(100);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("returns expected response fields on success", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 150, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody).toHaveProperty("jobId");
      expect(resBody).toHaveProperty("downloadUrl");
      expect(resBody).toHaveProperty("originalSize");
      expect(resBody).toHaveProperty("processedSize");
      expect(resBody).toHaveProperty("width");
      expect(resBody).toHaveProperty("height");
      expect(resBody.originalSize).toBeGreaterThan(0);
      expect(resBody.processedSize).toBeGreaterThan(0);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("returns 400 when file is empty", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", contentType: "image/png", content: Buffer.alloc(0) },
      { name: "settings", content: JSON.stringify({ width: 150 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/file is empty/i);
  });

  it("processes JPEG input", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 80, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      expect(resBody.downloadUrl).toBeDefined();
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("downloads output and verifies it is a valid image", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 180, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);

    if (res.statusCode === 200) {
      const resBody = JSON.parse(res.body);
      const dlRes = await app.inject({
        method: "GET",
        url: resBody.downloadUrl,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.rawPayload.length).toBeGreaterThan(0);
    } else {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("processes with default blurRadius and sobelThreshold", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 160 }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("processes a 1x1 pixel image", async (context) => {
    const TINY = readFixture(fixtures.image.edge.px1);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
      { name: "settings", content: JSON.stringify({ square: true, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    // 1x1 may fail with 422 if caire can't shrink further, 503 if caire is absent, or 200
    expectOutcomeOrSkip(res, [200, 422, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("processes a large stress image", async (context) => {
    const LARGE = readFixture(fixtures.image.stressLarge);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "large.jpg", contentType: "image/jpeg", content: LARGE },
      { name: "settings", content: JSON.stringify({ width: 400, protectFaces: false }) },
    ]);

    // The 12 MP stress fixture is CPU-bound. A width-only request pre-resizes
    // it to 1000x3000, so caire carves 600 of 1000 columns out of 3 MP, and
    // caire gets max(120 s, source megapixels × 80 s) from seam-carving.ts
    // (#6137): the 120 s floor on the pre-resize is no longer the budget, but
    // this window stays fixed. The CI shard lowers
    // CONTENT_AWARE_TIMEOUT_S_PER_MP to 20, so the engine budget is 240 s here;
    // this window covers that plus the 30 s sync window and a cancel sweep on
    // a stuck job. A hung carve is still canceled rather than leaked.
    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
      270_000,
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 330_000);

  it("processes WebP input", async (context) => {
    const WEBP = readFixture(fixtures.image.base.webp50);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.webp", contentType: "image/webp", content: WEBP },
      { name: "settings", content: JSON.stringify({ width: 40, protectFaces: false }) },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("rejects width of 0", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 0 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects negative height", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ height: -50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it.each([
    ["width past the resize ceiling", { width: MAX_RESIZE_OUTPUT_DIMENSION + 1 }],
    ["height past the resize ceiling", { height: MAX_RESIZE_OUTPUT_DIMENSION + 1 }],
    [
      "both dimensions past the resize ceiling",
      { width: MAX_RESIZE_OUTPUT_DIMENSION + 1, height: MAX_RESIZE_OUTPUT_DIMENSION + 1 },
    ],
    ["huge width", { width: 100_000_000 }],
    ["huge height", { height: 100_000_000 }],
    ["pair over the 25 MP pixel limit", { width: 5000, height: 5001 }],
    ["8192 x 8192 pair over the 25 MP pixel limit", { width: 8192, height: 8192 }],
    [
      "both dimensions at the resize ceiling",
      { width: MAX_RESIZE_OUTPUT_DIMENSION, height: MAX_RESIZE_OUTPUT_DIMENSION },
    ],
  ])("rejects %s with 400 (#2204, #2997)", async (_label, settings) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify(settings) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid settings/i);
  });

  it("rejects a target over 2x the uploaded image with 400 and the limit message (#4366)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "settings", content: JSON.stringify({ width: 5000 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode, res.body).toBe(400);
    const resBody = JSON.parse(res.body);
    expect(resBody.error).toContain("at most 2x");
    expect(resBody.error).toContain("requested 5000 x 150 from 200 x 150");
    expect(resBody.code).toBe("INVALID_SETTINGS");
  });

  it("handles square mode with width also specified", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "settings",
        content: JSON.stringify({ square: true, width: 100, protectFaces: false }),
      },
    ]);

    const res = await settle(
      await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/content-aware-resize",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "content-type": contentType,
        },
        body,
      }),
    );

    expectOutcomeOrSkip(res, [200, 503], context);
    if (res.statusCode === 503) {
      expect(JSON.parse(res.body).code).toBe("ENGINE_UNAVAILABLE");
    }
  }, 60_000);

  it("rejects request without settings field", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/content-aware-resize",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    // No settings means no width/height/square => 400
    expect(res.statusCode).toBe(400);
  });

  it("rejects pipeline step with empty content-aware-resize settings at ingress (#2997)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "content-aware-resize", settings: {} }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": contentType,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid settings/i);
  });
});
