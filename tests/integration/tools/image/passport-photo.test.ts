/**
 * Integration tests for the passport-photo AI tool.
 *
 * Two-phase flow:
 *   Phase 1: POST /api/v1/tools/image/passport-photo/analyze (face detection + bg removal)
 *   Phase 2: POST /api/v1/tools/image/passport-photo/generate (crop/resize, JSON body)
 *
 * The Python sidecar may not be running, so processing tests accept both
 * 200 (sidecar available) and 409 (feature not installed). Validation paths
 * are always testable.
 */

import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../../apps/api/src/config.js";
import { db, schema } from "../../../../apps/api/src/db/index.js";
import {
  getObjectBuffer,
  listObjects,
  putObject,
} from "../../../../apps/api/src/lib/object-storage.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { expectOutcome, expectOutcomeOrSkip } from "../../../helpers/response-oracle.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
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

describe("passport-photo/analyze", () => {
  // ── Processing (sidecar-dependent) ────────────────────────────────

  it("responds to the analyze route (200, 422, or 409)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    // 200 = success with face, 422 = no face detected or processing error, 409 = sidecar not installed
    expectOutcomeOrSkip(res, [200, 422, 409], context);
  }, 60_000);

  it("returns landmarks and preview on success", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [200, 422, 409], context);
    if (res.statusCode === 200) {
      const json = JSON.parse(res.body);
      expect(json.jobId).toBeDefined();
      expect(json.landmarks).toBeDefined();
      expect(json.preview).toBeDefined();
      expect(json.imageWidth).toBeDefined();
      expect(json.imageHeight).toBeDefined();
    }
  }, 60_000);

  it("handles HEIC input (200, 422, or 409)", { timeout: 120_000 }, async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "photo.heic", contentType: "image/heic", content: HEIC },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [200, 422, 409], context);
  });

  it("handles 1x1 pixel input (200, 422, or 409)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.png", contentType: "image/png", content: TINY },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      body,
    });

    expectOutcomeOrSkip(res, [200, 422, 409], context);
  }, 60_000);

  // ── Validation (always testable) ──────────────────────────────────

  it("rejects requests without a file (400)", async (context) => {
    const { body, contentType } = createMultipartPayload([
      { name: "clientJobId", content: "test-123" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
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

  it("rejects unauthenticated requests to analyze (401)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/analyze",
      headers: { "content-type": contentType },
      body,
    });

    expect(res.statusCode).toBe(401);
  });
});

describe("passport-photo/generate", () => {
  // ── Validation (always testable, JSON body endpoint) ──────────────

  it("rejects missing required fields (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/invalid settings/i);
  });

  it("rejects unknown country code without custom dimensions (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {
        jobId: "nonexistent-job-id",
        filename: "test.png",
        countryCode: "XX",
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          rightEye: { x: 0.7, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.8 },
          forehead: { x: 0.5, y: 0.2 },
          crown: { x: 0.5, y: 0.15 },
          nose: { x: 0.5, y: 0.6 },
          faceCenterX: 0.5,
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });

    // 400 for unknown country code or 422 for missing workspace
    expectOutcome(res, [400, 422]);
  });

  it("rejects invalid dpi value (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {
        jobId: "test-job",
        filename: "test.png",
        countryCode: "US",
        dpi: 50,
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          rightEye: { x: 0.7, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.8 },
          forehead: { x: 0.5, y: 0.2 },
          crown: { x: 0.5, y: 0.15 },
          nose: { x: 0.5, y: 0.6 },
          faceCenterX: 0.5,
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid zoom value (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {
        jobId: "test-job",
        filename: "test.png",
        countryCode: "US",
        zoom: 10,
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          rightEye: { x: 0.7, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.8 },
          forehead: { x: 0.5, y: 0.2 },
          crown: { x: 0.5, y: 0.15 },
          nose: { x: 0.5, y: 0.6 },
          faceCenterX: 0.5,
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects unauthenticated requests to generate (401)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: { "content-type": "application/json" },
      payload: {
        jobId: "test-job",
        filename: "test.png",
        countryCode: "US",
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          rightEye: { x: 0.7, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.8 },
          forehead: { x: 0.5, y: 0.2 },
          crown: { x: 0.5, y: 0.15 },
          nose: { x: 0.5, y: 0.6 },
          faceCenterX: 0.5,
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });

    expect(res.statusCode).toBe(401);
  });

  it("rejects missing landmarks fields (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {
        jobId: "test-job",
        filename: "test.png",
        countryCode: "US",
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          // Missing required fields
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });

    expect(res.statusCode).toBe(400);
  });

  function generateFor(jobId: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      payload: {
        jobId,
        filename: "test.png",
        countryCode: "US",
        landmarks: {
          leftEye: { x: 0.3, y: 0.4 },
          rightEye: { x: 0.7, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.8 },
          forehead: { x: 0.5, y: 0.2 },
          crown: { x: 0.5, y: 0.15 },
          nose: { x: 0.5, y: 0.6 },
          faceCenterX: 0.5,
        },
        imageWidth: 200,
        imageHeight: 150,
      },
    });
  }

  it("answers 410 ANALYSIS_EXPIRED when the analyze output is gone (#1674)", async () => {
    // No analyze ever stored test_nobg.png for this job, the same state as
    // one whose output expired between analyze and generate.
    const res = await generateFor(randomUUID());

    expect(res.statusCode).toBe(410);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("ANALYSIS_EXPIRED");
    // The raw ENOENT carried the absolute data path; nothing of it leaks.
    expect(res.body).not.toMatch(/ENOENT|outputs\//);
  });

  it("lets a storage fault reading the analyze output reach the error handler (#1674)", async () => {
    // A directory where the PNG should be makes the read fail with EISDIR:
    // the object exists but can't be read, which is the server's fault.
    // Built on disk directly, since putObject refuses a nested key. Assumes
    // the local backend, which every integration run uses.
    const jobId = randomUUID();
    await mkdir(join(env.WORKSPACE_PATH, "outputs", jobId, "test_nobg.png"), { recursive: true });

    const res = await generateFor(jobId);

    // EISDIR is not an operational write errno, so the production handler
    // masks it behind the generic sentence (#1243).
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: "Internal server error" });
  });
});

describe("passport-photo/generate maxFileSizeKb (#1288)", () => {
  // Seeds the analyze phase's output directly (a background-removed PNG), so
  // the crop, resize and size cap run without the face-detection model.
  async function seedNobg(): Promise<{ jobId: string; w: number; h: number }> {
    const w = 900;
    const h = 1200;
    const raw = Buffer.alloc(w * h * 4);
    let s = 4242;
    for (let i = 0; i < raw.length; i += 4) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = s & 0xff;
      raw[i + 1] = (s >> 8) & 0xff;
      raw[i + 2] = (s >> 16) & 0xff;
      raw[i + 3] = 255;
    }
    const nobg = await sharp(raw, { raw: { width: w, height: h, channels: 4 } })
      .png()
      .toBuffer();
    const jobId = randomUUID();
    await putObject(`outputs/${jobId}/photo_nobg.png`, nobg);
    return { jobId, w, h };
  }

  const point = (x: number, y: number) => ({ x, y });

  async function generate(maxFileSizeKb: number) {
    const { jobId, w, h } = await seedNobg();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      payload: {
        jobId,
        filename: "photo.jpg",
        countryCode: "US",
        maxFileSizeKb,
        imageWidth: w,
        imageHeight: h,
        landmarks: {
          leftEye: point(0.42, 0.4),
          rightEye: point(0.58, 0.4),
          eyeCenter: point(0.5, 0.4),
          chin: point(0.5, 0.62),
          forehead: point(0.5, 0.25),
          crown: point(0.5, 0.18),
          nose: point(0.5, 0.5),
          faceCenterX: 0.5,
        },
      },
    });
    return { res };
  }

  it("counts the cap in 1000-byte KB, the way upload portals do", async () => {
    // Quality steps of 5 put this 600x600 photo's sizes about 10% apart
    // (~108 KB, ~120 KB, ~135 KB). A size S slips past 1024-byte KB for every
    // cap between S/1024 and S/1000, a window about 3 KB wide near 120 KB, so
    // sweeping 110-130 KB catches the old math on any sharp/libvips build
    // instead of betting on one exact byte count.
    const over: string[] = [];
    for (let kb = 110; kb <= 130; kb++) {
      const { res } = await generate(kb);
      expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
      const { jobId } = JSON.parse(res.body) as { jobId: string };
      const out = await getObjectBuffer(`outputs/${jobId}/photo_passport.jpg`);
      if (out.length > kb * 1000) over.push(`${kb} KB -> ${out.length} bytes`);
    }
    expect(over).toEqual([]);
  }, 120_000);

  it("fails clearly instead of returning a photo over the cap", async () => {
    // A 600x600 px JPEG of noise can't get under 1 KB, even at quality 1.
    const { res } = await generate(1);
    expect(res.statusCode).toBe(422);
    const body = JSON.parse(res.body);
    expect(body.details).toBe(
      "Couldn't get this photo under 1 KB at the required dimensions. Try a larger size limit.",
    );
  });
});

describe("passport-photo/generate Phase 1 ownership", () => {
  // generate takes analyze's jobId from the client, so it used to read any
  // user's background-removed portrait and write into their prefix.
  let owner: { token: string; userId: string };
  let intruder: { token: string; userId: string };

  beforeAll(async () => {
    owner = await createUserAndLogin(app, "passportowner");
    intruder = await createUserAndLogin(app, "passportintruder");
  });

  async function seedAnalysis(ownerId: string | null): Promise<string> {
    const jobId = randomUUID();
    if (ownerId) {
      await db.insert(schema.jobs).values({
        id: jobId,
        userId: ownerId,
        toolId: "passport-photo",
        type: "single",
        status: "completed",
        inputRefs: [],
        completedAt: new Date(),
      });
    }
    const nobg = await sharp({
      create: {
        width: 600,
        height: 800,
        channels: 4,
        background: { r: 90, g: 80, b: 70, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await putObject(`outputs/${jobId}/face_nobg.png`, nobg);
    return jobId;
  }

  function generateAs(token: string, jobId: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/tools/image/passport-photo/generate",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: {
        jobId,
        filename: "face.jpg",
        countryCode: "US",
        imageWidth: 600,
        imageHeight: 800,
        landmarks: {
          leftEye: { x: 0.42, y: 0.4 },
          rightEye: { x: 0.58, y: 0.4 },
          eyeCenter: { x: 0.5, y: 0.4 },
          chin: { x: 0.5, y: 0.62 },
          forehead: { x: 0.5, y: 0.25 },
          crown: { x: 0.5, y: 0.18 },
          nose: { x: 0.5, y: 0.5 },
          faceCenterX: 0.5,
        },
      },
    });
  }

  it("answers 404 to another user and writes nothing into the owner's prefix", async () => {
    const jobId = await seedAnalysis(owner.userId);

    const res = await generateAs(intruder.token, jobId);

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body)).toMatchObject({ error: "Job not found" });
    const keys = (await listObjects(`outputs/${jobId}/`)).map((o) => o.key);
    expect(keys).toEqual([`outputs/${jobId}/face_nobg.png`]);
  });

  it("answers 404 to a non-admin for a jobId no job row owns", async () => {
    const jobId = await seedAnalysis(null);

    const res = await generateAs(intruder.token, jobId);

    expect(res.statusCode).toBe(404);
  });

  it("lets a files:all holder work on another user's analysis", async () => {
    const jobId = await seedAnalysis(owner.userId);

    const res = await generateAs(adminToken, jobId);

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
  });

  it("serves the owner and stores the photo under a fresh job they own", async () => {
    const jobId = await seedAnalysis(owner.userId);

    const res = await generateAs(owner.token, jobId);

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.jobId).not.toBe(jobId);
    expect(body.downloadUrl).toBe(`/api/v1/download/${body.jobId}/face_passport.jpg`);
    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, body.jobId));
    expect(row?.userId).toBe(owner.userId);
  });
});
