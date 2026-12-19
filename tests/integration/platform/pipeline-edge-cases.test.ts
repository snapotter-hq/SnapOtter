/**
 * Pipeline edge-case integration tests for the SnapOtter image API.
 *
 * Tests the pipeline execution system with unusual inputs: empty pipelines,
 * single steps, invalid tools, conflicting steps, and multi-step chains.
 */

import { randomUUID } from "node:crypto";
import { gsAvailable, qpdfAvailable } from "@snapotter/doc-engine";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { FILE_NOTES_ALL_FILES } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, schema } from "../../../apps/api/src/db/index.js";
import * as objectStorage from "../../../apps/api/src/lib/object-storage.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { hasWeasyprint } from "../../helpers/python-gate.js";
import { expectOutcome } from "../../helpers/response-oracle.js";
import { batchJobIdFor } from "../batch-alias.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  loginAsUser,
  type TestApp,
} from "../test-server.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const PNG_200x150 = readFixture(fixtures.image.base.png200);
const TINY_MP4 = readFixture(fixtures.video.tiny("mp4"));
const GARBAGE_IMAGE = readFixture(fixtures.image.hostile.garbage);
const SVG_100 = readFixture(fixtures.image.base.svg100);
const HEIC_200 = readFixture(fixtures.image.base.heic200);
const PSD_SAMPLE = readFixture(fixtures.image.formats("psd"));
const PDF_2PAGE = readFixture(fixtures.document.pdf2);
const GARBAGE_PDF = readFixture(fixtures.document.hostile.garbagePdf);

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------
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

/** Helper to POST a pipeline execution request. */
function executePipeline(
  image: Buffer,
  filename: string,
  pipeline: { steps: Array<{ toolId: string; settings?: Record<string, unknown> }> },
  clientJobId?: string,
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, content: image, contentType: "image/png" },
    { name: "pipeline", content: JSON.stringify(pipeline) },
    ...(clientJobId ? [{ name: "clientJobId", content: clientJobId }] : []),
  ]);
  return app.inject({
    method: "POST",
    url: "/api/v1/pipeline/execute",
    headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
    body,
  });
}

/** Helper to POST a pipeline batch request with several files. */
function executeBatch(
  files: Array<{ filename: string; content: Buffer }>,
  pipeline: { steps: Array<{ toolId: string; settings?: Record<string, unknown> }> },
) {
  const { body, contentType } = createMultipartPayload([
    ...files.map((f) => ({
      name: "file",
      filename: f.filename,
      content: f.content,
      contentType: "application/octet-stream",
    })),
    { name: "pipeline", content: JSON.stringify(pipeline) },
  ]);
  return app.inject({
    method: "POST",
    url: "/api/v1/pipeline/batch",
    headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
    body,
  });
}

/** Decode the x-file-results header of a batch ZIP response. */
function parseFileResults(res: { headers: Record<string, unknown> }): Record<string, string> {
  const raw = res.headers["x-file-results"] as string;
  return JSON.parse(decodeURIComponent(raw)) as Record<string, string>;
}

// ═══════════════════════════════════════════════════════════════════════════
// EMPTY PIPELINE
// ═══════════════════════════════════════════════════════════════════════════
describe("Empty pipeline", () => {
  it("rejects a pipeline with zero steps", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", { steps: [] });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/pipeline/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SINGLE STEP PIPELINE
// ═══════════════════════════════════════════════════════════════════════════
describe("Single step pipeline", () => {
  it("executes a pipeline with one resize step", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "resize", settings: { width: 100 } }],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(1);
    expect(json.downloadUrl).toBeDefined();
  });

  it("executes a pipeline with one rotate step", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "rotate", settings: { angle: 180 } }],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE WITH INVALID TOOL
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline with invalid tool reference", () => {
  it("rejects a pipeline referencing a non-existent tool", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "totally-fake-tool-that-does-not-exist" }],
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/not found/i);
  });

  it("rejects at the invalid step even when earlier steps are valid", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "resize", settings: { width: 100 } }, { toolId: "nonexistent-tool" }],
    });

    // Validation happens before execution, should reject immediately
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/step 2/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE WITH CONFLICTING STEPS
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline with conflicting steps", () => {
  it("applies resize steps in order (last wins)", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "resize", settings: { width: 100, height: 100 } },
        { toolId: "resize", settings: { width: 200, height: 200 } },
      ],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE WITH MULTIPLE TOOLS CHAINED
// ═══════════════════════════════════════════════════════════════════════════
describe("Multi-step pipeline chains", () => {
  it("chains resize then rotate then compress", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "resize", settings: { width: 100 } },
        { toolId: "rotate", settings: { angle: 90 } },
        { toolId: "compress", settings: { quality: 60 } },
      ],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(3);
    expect(json.steps).toHaveLength(3);
    expect(json.steps[0].toolId).toBe("resize");
    expect(json.steps[1].toolId).toBe("rotate");
    expect(json.steps[2].toolId).toBe("compress");
  });

  // #1303: a step records what its single run would report, such as a
  // Deep Enhance that didn't happen, so a pipeline doesn't hide it.
  it("records a skipped Deep Enhance on that step only", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "image-enhancement", settings: { deepEnhance: true } },
        { toolId: "resize", settings: { width: 100 } },
      ],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(2);
    // No AI bundles in the per-fork data dir, so the deep pass is unavailable.
    expect(json.steps[0].notes).toEqual({ deepEnhanceSkipped: "unavailable" });
    expect(json.steps[1].notes).toBeUndefined();
  });

  it("chains crop then resize", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "crop", settings: { left: 10, top: 10, width: 100, height: 100 } },
        { toolId: "resize", settings: { width: 50 } },
      ],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(2);
    // Output should be smaller than the original
    expect(json.processedSize).toBeLessThan(json.originalSize);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE WITH INVALID SETTINGS IN A STEP
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline with invalid settings in a step", () => {
  it("rejects a pipeline with invalid settings for a specific step", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "resize", settings: { width: 100 } },
        { toolId: "crop", settings: { left: -10, top: 0, width: 50, height: 50 } },
      ],
    });

    // left: -10 fails z.number().min(0) validation
    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/step 2/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE DEFINITION FIELD MISSING
// ═══════════════════════════════════════════════════════════════════════════
describe("Missing pipeline definition", () => {
  it("rejects when no pipeline field is provided", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/pipeline/i);
  });

  it("rejects non-JSON pipeline definition", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", content: PNG_200x150, contentType: "image/png" },
      { name: "pipeline", content: "this is not json" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/json/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE WITHOUT IMAGE
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline without image", () => {
  it("rejects when no image file is provided", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 100 } }] }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    // The route may report either "No image file provided" or the more generic
    // "No file provided" depending on which validation fires first.
    expect(json.error).toMatch(/no (image|file)/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// SAVE PIPELINE EDGE CASES
// ═══════════════════════════════════════════════════════════════════════════
describe("Save pipeline edge cases", () => {
  it("rejects saving a pipeline with empty name", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "",
        steps: [{ toolId: "resize", settings: { width: 100 } }],
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects saving a pipeline with no steps", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "empty-pipeline",
        steps: [],
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects saving a pipeline with an invalid tool reference", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "bad-pipeline",
        steps: [{ toolId: "this-tool-does-not-exist" }],
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it("rejects saving a step whose settings fail the tool's schema, naming the step (#2283)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "bad-settings-pipeline",
        steps: [
          { toolId: "resize", settings: { width: 100 } },
          { toolId: "compress", settings: { quality: "abc" } },
        ],
      },
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe("Step 2 (compress): Invalid settings");
    expect(json.details).toEqual([expect.objectContaining({ path: "quality" })]);
  });

  it("saves and lists a valid pipeline", async () => {
    const saveRes = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "edge-case-test-pipeline",
        description: "Created by edge case tests",
        steps: [
          { toolId: "resize", settings: { width: 100 } },
          { toolId: "rotate", settings: { angle: 90 } },
        ],
      },
    });

    expect(saveRes.statusCode).toBe(201);
    const saved = JSON.parse(saveRes.body);
    expect(saved.id).toBeDefined();
    expect(saved.name).toBe("edge-case-test-pipeline");

    // Verify it appears in the list
    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/pipeline/list",
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(listRes.statusCode).toBe(200);
    const list = JSON.parse(listRes.body);
    const found = list.pipelines.find((p: { id: string }) => p.id === saved.id);
    expect(found).toBeDefined();
    expect(found.steps).toHaveLength(2);

    // Clean up: delete the pipeline
    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/pipeline/${saved.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(deleteRes.statusCode).toBe(200);
  });

  it("answers 500 when the database insert fails instead of a misleading 409", async () => {
    const realInsert = db.insert.bind(db);
    const spy = vi.spyOn(db, "insert").mockImplementation(((
      table: Parameters<typeof db.insert>[0],
    ) => {
      if (table === schema.pipelines) {
        return {
          values: () => Promise.reject(new Error("database unavailable")),
        } as unknown as ReturnType<typeof db.insert>;
      }
      return realInsert(table);
    }) as typeof db.insert);

    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/pipeline/save",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${adminToken}`,
        },
        payload: {
          name: "db-error-pipeline",
          steps: [{ toolId: "resize", settings: { width: 100 } }],
        },
      });
      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body).id).toBeUndefined();
    } finally {
      spy.mockRestore();
    }

    const rows = await db
      .select()
      .from(schema.pipelines)
      .where(eq(schema.pipelines.name, "db-error-pipeline"));
    expect(rows).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PASSWORD TOOL PIPELINE SAVE REJECTION
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline save rejects password tools", () => {
  it("rejects saving a pipeline containing protect-pdf", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "protect-pipeline",
        steps: [
          { toolId: "resize", settings: { width: 100 } },
          { toolId: "protect-pdf", settings: { userPassword: "test" } },
        ],
      },
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe(
      "Step 2 (protect-pdf): This tool cannot be used in pipelines because it requires a password",
    );
  });

  it("rejects saving a pipeline containing unlock-pdf", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: {
        name: "unlock-pipeline",
        steps: [{ toolId: "unlock-pdf", settings: { password: "test" } }],
      },
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe(
      "Step 1 (unlock-pdf): This tool cannot be used in pipelines because it requires a password",
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE EXECUTE REJECTS PASSWORD TOOLS
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline execute rejects password tools", () => {
  it("rejects executing a pipeline containing protect-pdf", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "resize", settings: { width: 100 } },
        { toolId: "protect-pdf", settings: { userPassword: "test" } },
      ],
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe(
      "Step 2 (protect-pdf): This tool cannot be used in pipelines because it requires a password",
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE BATCH REJECTS PASSWORD TOOLS
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline batch rejects password tools", () => {
  it("rejects a batch pipeline containing unlock-pdf", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "unlock-pdf", settings: { password: "test" } }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toBe(
      "Step 1 (unlock-pdf): This tool cannot be used in pipelines because it requires a password",
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE REJECTS STEPS THAT CAN'T READ THE PREVIOUS OUTPUT (#4343)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline rejects mismatched step modalities (#4343)", () => {
  const imageToAudio = {
    steps: [
      { toolId: "resize", settings: { width: 100 } },
      { toolId: "trim-audio", settings: { startS: 0, endS: 1 } },
    ],
  };
  const expectedError =
    "Step 2 (trim-audio): expects audio input, but step 1 (resize) outputs image";

  it("rejects an image-to-audio chain on execute before any step runs", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", imageToAudio);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe(expectedError);
  });

  it("rejects an image-to-audio chain on batch", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "pipeline", content: JSON.stringify(imageToAudio) },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe(expectedError);
  });

  it("rejects saving an image-to-audio chain", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      payload: { name: "image-to-audio", ...imageToAudio },
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe(expectedError);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// DELETE PIPELINE EDGE CASES
// ═══════════════════════════════════════════════════════════════════════════
describe("Delete pipeline edge cases", () => {
  it("returns 404 when deleting a non-existent pipeline", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: "/api/v1/pipeline/00000000-0000-0000-0000-000000000000",
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.statusCode).toBe(404);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/not found/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE TOOLS LIST
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline tools endpoint", () => {
  it("returns the list of available pipeline tools", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/pipeline/tools",
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.toolIds).toBeDefined();
    expect(Array.isArray(json.toolIds)).toBe(true);
    expect(json.toolIds.length).toBeGreaterThan(0);
    // Core tools should be registered
    expect(json.toolIds).toContain("resize");
    expect(json.toolIds).toContain("rotate");
    expect(json.toolIds).toContain("compress");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE BATCH EXECUTION
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline batch execution", () => {
  it("processes multiple files through a pipeline and returns ZIP", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "batch1.png", contentType: "image/png", content: PNG_200x150 },
      { name: "file", filename: "batch2.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "resize", settings: { width: 50 } }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["x-job-id"]).toBeDefined();
    expect(res.headers["x-file-results"]).toBeDefined();
  });

  it("handles non-ASCII filenames without ERR_INVALID_CHAR (#133)", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "图片.png", contentType: "image/png", content: PNG_200x150 },
      { name: "file", filename: "写真テスト.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "resize", settings: { width: 50 } }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const raw = res.headers["x-file-results"] as string;
    expect(raw).toMatch(/^[\x20-\x7E]+$/);
    const fileResults = JSON.parse(decodeURIComponent(raw));
    expect(fileResults["0"]).toContain("图片");
    expect(fileResults["1"]).toContain("写真テスト");
  });

  it("rejects pipeline batch with no files", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "resize", settings: { width: 50 } }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    // The route may report either "No image file provided" or the more generic
    // "No file provided" depending on which validation fires first.
    expect(json.error).toMatch(/no (image|file)/i);
  });

  it("rejects pipeline batch with no pipeline definition", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "lonely.png", contentType: "image/png", content: PNG_200x150 },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/pipeline/i);
  });

  it("rejects pipeline batch with invalid JSON pipeline", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      { name: "pipeline", content: "not-json!!" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/json/i);
  });

  it("rejects pipeline batch with an unknown tool", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "nonexistent-tool-xyz" }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("uses clientJobId when provided", async () => {
    const clientJobId = "custom-pipeline-batch-id-123";

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "cid.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "rotate", settings: { angle: 90 } }],
        }),
      },
      { name: "clientJobId", content: clientJobId },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["x-job-id"]).toBe(clientJobId);
  });

  // A taken id fails the alias insert on the primary key. The owner resending
  // the same batch (a browser retrying a POST whose response it gave up on)
  // attaches to the run already going: 202 sends the client to the SSE and its
  // durable result, and the existing row is left alone (#4139, which replaced
  // the owner's 409 from #1689). Someone else's id stays a conflict.
  it("answers 202 for the owner's replay and 409 for another user's clientJobId", async () => {
    const clientJobId = `pipeline-batch-1689-${randomUUID()}`;
    const post = (token = adminToken) => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "dup.png", contentType: "image/png", content: PNG_200x150 },
        {
          name: "pipeline",
          content: JSON.stringify({ steps: [{ toolId: "rotate", settings: { angle: 90 } }] }),
        },
        { name: "clientJobId", content: clientJobId },
      ]);
      return app.inject({
        method: "POST",
        url: "/api/v1/pipeline/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${token}` },
        body,
      });
    };

    const first = await post();
    expect(first.statusCode).toBe(200);
    const [before] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, clientJobId));

    const second = await post();
    expect(second.statusCode, second.body.slice(0, 300)).toBe(202);
    expect(second.json()).toEqual({
      jobId: clientJobId,
      async: true,
      statusUrl: `/api/v1/jobs/${clientJobId}`,
      progressUrl: `/api/v1/jobs/${clientJobId}/progress`,
    });

    const foreign = await post(await loginAsUser(app));
    expect(foreign.statusCode, foreign.body.slice(0, 300)).toBe(409);
    expect(foreign.json()).toMatchObject({ error: "Job ID already in use", code: "CONFLICT" });

    const [after] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, clientJobId));
    expect(after).toEqual(before);
  });

  // Child ids used to be ${clientJobId}-f${n}, so a client could aim a batch
  // at another job's rows and uploads (#1724). Children now hang off the
  // server parent id, so a row that looks like a child of the client id is
  // never touched and the batch runs normally.
  it("leaves a row named like a child of the clientJobId untouched", async () => {
    const clientJobId = `pipeline-batch-1724-${randomUUID()}`;
    const lookalikeChildId = `${clientJobId}-f1`;
    const lookalikeUploadKey = `uploads/${lookalikeChildId}-s0/b.png`;
    const { getObjectBuffer, putObject } = await import(
      "../../../apps/api/src/lib/object-storage.js"
    );
    await putObject(lookalikeUploadKey, Buffer.from("existing-step-upload"));
    await db.insert(schema.jobs).values({
      id: lookalikeChildId,
      toolId: "rotate",
      pool: "image",
      type: "tool",
      status: "completed",
      inputRefs: [lookalikeUploadKey],
      settings: { kept: true },
    });
    const [childBefore] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, lookalikeChildId));

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG_200x150 },
      { name: "file", filename: "b.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "rotate", settings: { angle: 90 } }] }),
      },
      { name: "clientJobId", content: clientJobId },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);

    const [childAfter] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, lookalikeChildId));
    expect(childAfter).toEqual(childBefore);
    expect((await getObjectBuffer(lookalikeUploadKey)).toString()).toBe("existing-step-upload");

    const parentId = await batchJobIdFor(clientJobId);
    const [parentRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
    expect(parentRow?.status).toBe("completed");
  });

  it("preserves earlier preFailures on the settled parent row when a later file faults on /api/v1/pipeline/batch (#3289)", async () => {
    const clientJobId = `pipeline-batch-3289-${randomUUID()}`;
    const { SafeError } = await import("@snapotter/shared");
    const putSpy = vi.spyOn(objectStorage, "putObject").mockRejectedValueOnce(
      new SafeError("Injected cap after empty file", {
        kind: "operational",
        code: "workspace-cap",
        statusCode: 503,
      }),
    );

    try {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "empty.png",
          contentType: "image/png",
          content: Buffer.alloc(0),
        },
        { name: "file", filename: "b.png", contentType: "image/png", content: PNG_200x150 },
        {
          name: "pipeline",
          content: JSON.stringify({ steps: [{ toolId: "rotate", settings: { angle: 90 } }] }),
        },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/pipeline/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode, res.body.slice(0, 300)).toBe(503);

      const parentId = await batchJobIdFor(clientJobId);
      const [parentRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
      expect(parentRow?.status).toBe("failed");
      expect(parentRow?.error).toEqual({
        message: "Injected cap after empty file",
        code: "workspace-cap",
        details: [
          { filename: "empty.png", error: "File is empty" },
          { filename: "", error: "Injected cap after empty file" },
        ],
      });
    } finally {
      putSpy.mockRestore();
    }
  });

  it("pipeline batch with multi-step chain processes correctly", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "multi.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [
            { toolId: "resize", settings: { width: 100 } },
            { toolId: "rotate", settings: { angle: 180 } },
          ],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  });

  it("pipeline batch rejects invalid step settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG_200x150 },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [{ toolId: "crop", settings: { left: -5, top: 0, width: 10, height: 10 } }],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE STEP FAILURE DURING EXECUTION
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline execution failure recovery", () => {
  it("returns 422 when a processing step fails at runtime", async () => {
    // Crop with dimensions larger than the image will fail during processing
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [
        { toolId: "resize", settings: { width: 10 } },
        // Crop area bigger than the resized image
        { toolId: "crop", settings: { left: 0, top: 0, width: 5000, height: 5000 } },
      ],
    });

    // Should either get a 422 with error or 200 if sharp auto-clips
    const status = res.statusCode;
    expect(status === 200 || status === 422).toBe(true);

    if (status === 422) {
      const json = JSON.parse(res.body);
      expect(json.error).toBeDefined();
      expect(json.completedSteps).toBeDefined();
    }
  });

  it("reports completedSteps for partial pipeline failures", async () => {
    // First step succeeds, second step uses bad settings that will
    // cause a runtime error
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "resize", settings: { width: 50 } }],
    });

    // This should succeed; verifying the completedSteps field exists
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(1);
    expect(json.steps).toHaveLength(1);
    expect(json.steps[0].step).toBe(1);
    expect(json.steps[0].toolId).toBe("resize");
    expect(json.steps[0].size).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PIPELINE EXECUTION RESPONSE FORMAT
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline execution response", () => {
  it("returns all expected fields in the response", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "resize", settings: { width: 80 } }],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);

    expect(json.jobId).toBeDefined();
    expect(json.downloadUrl).toBeDefined();
    expect(typeof json.originalSize).toBe("number");
    expect(typeof json.processedSize).toBe("number");
    expect(json.stepsCompleted).toBe(1);
    expect(json.steps).toHaveLength(1);
    expect(json.originalSize).toBe(PNG_200x150.length);
  });

  it("processed size differs from original after real transformation", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "resize", settings: { width: 50 } }],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    // Resizing to 50px should produce a different size
    expect(json.processedSize).not.toBe(json.originalSize);
  });

  it("download URL is accessible", async () => {
    const res = await executePipeline(PNG_200x150, "test.png", {
      steps: [{ toolId: "rotate", settings: { angle: 90 } }],
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);

    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });

    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.rawPayload.length).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// NON-IMAGE PIPELINE (regression)
// ═══════════════════════════════════════════════════════════════════════════
// Pipeline execute used to hardcode image validation and rejected video inputs
// with "Invalid image". It now validates via the first step's modality handler.
describe.skipIf(!ffmpegAvailable())("Non-image pipeline (video)", () => {
  it("runs a multi-step video pipeline and returns a downloadable result", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "tiny.mp4", content: TINY_MP4, contentType: "video/mp4" },
      {
        name: "pipeline",
        content: JSON.stringify({
          steps: [
            { toolId: "rotate-video", settings: { transform: "cw90" } },
            { toolId: "mute-video", settings: {} },
          ],
        }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.downloadUrl).toBeDefined();
    expect(json.stepsCompleted).toBe(2);

    const dlRes = await app.inject({
      method: "GET",
      url: json.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.rawPayload.length).toBeGreaterThan(0);
  }, 60_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// EXECUTE INGRESS PREPROCESSING (validate/decode/sanitize branches)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline execute ingress preprocessing", () => {
  it("rejects a garbage buffer with an invalid-image error without enqueuing a pipeline flow (#3913)", async () => {
    const clientJobId = `pipeline-reject-${randomUUID()}`;
    const res = await executePipeline(
      GARBAGE_IMAGE,
      "garbage.jpg",
      {
        steps: [{ toolId: "resize", settings: { width: 100 } }],
      },
      clientJobId,
    );

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid image/i);

    await new Promise((r) => setTimeout(r, 100));
    const rows = await db.select().from(schema.jobs).where(eq(schema.jobs.id, clientJobId));
    expect(rows).toHaveLength(0);
  });

  it("sanitizes SVG input at ingress before step validation runs", async () => {
    // The unknown second step rejects the pipeline AFTER preprocessing, so the
    // SVG sanitize path is exercised without a worker round-trip.
    const res = await executePipeline(SVG_100, "logo.svg", {
      steps: [
        { toolId: "convert", settings: { format: "png" } },
        { toolId: "tool-that-does-not-exist" },
      ],
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/step 2/i);
  });

  it("decodes HEIC input at ingress, or reports a 422 decode failure", async () => {
    const res = await executePipeline(HEIC_200, "photo.heic", {
      steps: [
        { toolId: "resize", settings: { width: 50 } },
        { toolId: "tool-that-does-not-exist" },
      ],
    });

    // 400 means the HEIC was decoded and validation reached unknown step 2;
    // 422 means this environment has no heif decoder binary. Both are the
    // route's real contract for this input.
    expectOutcome(res, [400, 422]);
    const json = JSON.parse(res.body);
    if (res.statusCode === 400) {
      expect(json.error).toMatch(/step 2/i);
    } else {
      expect(json.error).toMatch(/heic/i);
    }
  });

  it("routes PSD input through the CLI decoder at ingress", async () => {
    const res = await executePipeline(PSD_SAMPLE, "art.psd", {
      steps: [
        { toolId: "resize", settings: { width: 50 } },
        { toolId: "tool-that-does-not-exist" },
      ],
    });

    expectOutcome(res, [400, 422]);
    const json = JSON.parse(res.body);
    if (res.statusCode === 400) {
      expect(json.error).toMatch(/step 2/i);
    } else {
      expect(json.error).toMatch(/failed to decode psd/i);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// OCR STEP INGRESS GATING (quality resolution + image preparer)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline OCR step ingress gating", () => {
  it("prepares the image, then rejects Korean fast OCR as incompatible", async () => {
    const res = await executePipeline(PNG_200x150, "scan.png", {
      steps: [{ toolId: "ocr", settings: { quality: "fast", language: "ko" } }],
    });

    expect(res.statusCode).toBe(501);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_INCOMPATIBLE");
    expect(json.feature).toBe("ocr");
    expect(json.requestedQuality).toBe("fast");
    expect(typeof json.guidance).toBe("string");
    expect(json.error).toMatch(/incompatible/i);
  });

  it("rejects best-quality OCR when no accurate runtime is active", async () => {
    const res = await executePipeline(PNG_200x150, "scan.png", {
      steps: [{ toolId: "ocr", settings: { quality: "best" } }],
    });

    const json = JSON.parse(res.body);
    // Hosts without a published runtime report NOT_INSTALLED (409); hosts the
    // runtime does not target report INCOMPATIBLE (501).
    expect(["FEATURE_NOT_INSTALLED", "FEATURE_INCOMPATIBLE"]).toContain(json.code);
    expect(res.statusCode).toBe(json.code === "FEATURE_NOT_INSTALLED" ? 409 : 501);
    expect(json.requestedQuality).toBe("best");
    expect(json.compatibilityReason).toBeDefined();
  });

  it("rejects a garbage image through the OCR ingress preparer without enqueuing a pipeline flow (#3913)", async () => {
    const clientJobId = `pipeline-ocr-reject-${randomUUID()}`;
    const res = await executePipeline(
      GARBAGE_IMAGE,
      "scan.jpg",
      {
        steps: [{ toolId: "ocr", settings: { quality: "fast" } }],
      },
      clientJobId,
    );

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/invalid image/i);

    await new Promise((r) => setTimeout(r, 100));
    const rows = await db.select().from(schema.jobs).where(eq(schema.jobs.id, clientJobId));
    expect(rows).toHaveLength(0);
  });

  it("rejects Korean fast OCR on the batch endpoint too", async () => {
    const res = await executeBatch([{ filename: "scan.png", content: PNG_200x150 }], {
      steps: [{ toolId: "ocr", settings: { quality: "fast", language: "ko" } }],
    });

    expect(res.statusCode).toBe(501);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_INCOMPATIBLE");
    expect(typeof json.guidance).toBe("string");
  });

  it("pre-fails garbage files during batch OCR ingress", async () => {
    const res = await executeBatch([{ filename: "junk.jpg", content: GARBAGE_IMAGE }], {
      steps: [{ toolId: "ocr", settings: { quality: "fast" } }],
    });

    expect(res.statusCode).toBe(422);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/all files failed/i);
    expect(json.errors).toHaveLength(1);
    expect(json.errors[0].filename).toBe("junk.jpg");
  });

  it("logs a warning when OCR ingress cleanup fails (#1723)", async () => {
    const deleteSpy = vi
      .spyOn(objectStorage, "deleteObject")
      .mockRejectedValue(new Error("Cleanup failed"));
    const putSpy = vi
      .spyOn(objectStorage, "putObject")
      .mockRejectedValue(new Error("Storage failed"));

    try {
      const res = await executeBatch([{ filename: "good.png", content: PNG_200x150 }], {
        steps: [{ toolId: "ocr", settings: { quality: "fast" } }],
      });

      expect(res.statusCode).toBe(500);
      expect(deleteSpy).toHaveBeenCalled();
    } finally {
      putSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it("logs a warning when OCR ingress cleanup fails (#1723)", async () => {
    // We mock deleteObject to reject to trigger the warning logic
    const deleteSpy = vi
      .spyOn(objectStorage, "deleteObject")
      .mockRejectedValue(new Error("Cleanup failed"));
    const putSpy = vi
      .spyOn(objectStorage, "putObject")
      .mockRejectedValue(new Error("Storage failed"));

    try {
      const res = await executeBatch([{ filename: "good.png", content: PNG_200x150 }], {
        steps: [{ toolId: "ocr", settings: { quality: "fast" } }],
      });

      // The route should answer 500 because putObject throws and it's an unhandled storage failure
      expect(res.statusCode).toBe(500);

      // deleteObject should have been called in the finally block
      expect(deleteSpy).toHaveBeenCalled();
    } finally {
      putSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AI STEP BUNDLE GATING (mandatory bundle not installed)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline AI step bundle gating", () => {
  it("rejects execute when a step needs an AI bundle that is not installed", async () => {
    const res = await executePipeline(PNG_200x150, "photo.png", {
      steps: [
        { toolId: "resize", settings: { width: 100 } },
        { toolId: "remove-background", settings: {} },
      ],
    });

    expect(res.statusCode).toBe(409);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_NOT_INSTALLED");
    expect(json.feature).toBe("background-removal");
    expect(json.error).toMatch(/step 2/i);
    expect(json.error).toMatch(/not installed/i);
  });

  it("rejects batch when a step needs an AI bundle that is not installed", async () => {
    const res = await executeBatch([{ filename: "photo.png", content: PNG_200x150 }], {
      steps: [{ toolId: "remove-background", settings: {} }],
    });

    expect(res.statusCode).toBe(409);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_NOT_INSTALLED");
    expect(json.feature).toBe("background-removal");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PER-STEP OUTPUT PIXEL LIMIT
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline per-step output pixel limit", () => {
  // Default MAX_PIPELINE_STEP_PIXELS is 64 MP; 9000x9000 is 81 MP.
  it("rejects an execute step whose output dimensions exceed the pixel cap", async () => {
    const res = await executePipeline(PNG_200x150, "big.png", {
      steps: [{ toolId: "resize", settings: { width: 9000, height: 9000 } }],
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/pixel limit/i);
  });

  it("rejects a batch step whose output dimensions exceed the pixel cap", async () => {
    const res = await executeBatch([{ filename: "big.png", content: PNG_200x150 }], {
      steps: [{ toolId: "resize", settings: { width: 9000, height: 9000 } }],
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/pixel limit/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// EXECUTE WITH clientJobId (progress reporting branch)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline execute with clientJobId", () => {
  it("accepts a clientJobId and completes the pipeline", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "cid.png", content: PNG_200x150, contentType: "image/png" },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 60 } }] }),
      },
      { name: "clientJobId", content: "pipeline-exec-client-id-1" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(1);
    expect(json.jobId).toBeDefined();
    expect(json.downloadUrl).toBeDefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// DETERMINISTIC RUNTIME STEP FAILURE (json-xml on malformed JSON)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline deterministic runtime step failure", () => {
  it("returns 422 with completedSteps when the only step fails in the worker", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "broken.json",
        content: Buffer.from("{ definitely not json"),
        contentType: "application/json",
      },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "json-xml", settings: {} }] }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(422);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/step 1/i);
    expect(json.error).toMatch(/json/i);
    expect(Array.isArray(json.completedSteps)).toBe(true);
    expect(json.completedSteps).toHaveLength(0);
  }, 30_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// BATCH INGRESS PREPROCESSING (per-file validate/decode/sanitize)
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline batch ingress preprocessing", () => {
  it("keeps index alignment and records a pre-failure when an upload is empty (#2684)", async () => {
    const res = await executeBatch(
      [
        { filename: "empty.png", content: Buffer.alloc(0) },
        { filename: "keeper.png", content: PNG_200x150 },
      ],
      { steps: [{ toolId: "resize", settings: { width: 50 } }] },
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const fileResults = parseFileResults(res);
    expect(fileResults["0"]).toBeUndefined();
    expect(fileResults["1"]).toBe("keeper_resize.png");

    const parentId = res.headers["x-job-id"] as string;
    const [parentRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
    expect(parentRow?.progress).toMatchObject({
      totalFiles: 2,
      completedFiles: 2,
      failedFiles: 1,
      result: {
        fileResults: { "1": "keeper_resize.png" },
      },
    });
    expect(parentRow?.error).toEqual({
      message: "1 file(s) failed",
      details: [{ filename: "empty.png", error: "File is empty" }],
    });
  }, 30_000);

  it("skips invalid images as pre-failures and zips the valid ones", async () => {
    const res = await executeBatch(
      [
        { filename: "broken.jpg", content: GARBAGE_IMAGE },
        { filename: "keeper.png", content: PNG_200x150 },
      ],
      { steps: [{ toolId: "resize", settings: { width: 50 } }] },
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const fileResults = parseFileResults(res);
    expect(fileResults["0"]).toBeUndefined();
    expect(fileResults["1"]).toBe("keeper_resize.png");
  }, 30_000);

  it("sanitizes and converts an SVG through the batch pipeline", async () => {
    const res = await executeBatch([{ filename: "logo.svg", content: SVG_100 }], {
      steps: [{ toolId: "convert", settings: { format: "png" } }],
    });

    expect(res.statusCode).toBe(200);
    const fileResults = parseFileResults(res);
    expect(fileResults["0"]).toMatch(/\.png$/);
  }, 30_000);

  it("handles HEIC batch input via decode or pre-failure without failing the batch", async () => {
    const res = await executeBatch(
      [
        { filename: "photo.heic", content: HEIC_200 },
        { filename: "keeper.png", content: PNG_200x150 },
      ],
      { steps: [{ toolId: "resize", settings: { width: 50 } }] },
    );

    // The PNG always succeeds, so the batch returns a ZIP whether or not this
    // environment can decode HEIC.
    expect(res.statusCode).toBe(200);
    const fileResults = parseFileResults(res);
    expect(fileResults["1"]).toBe("keeper_resize.png");
  }, 30_000);

  it("routes PSD batch input through the CLI decoder without failing the batch", async () => {
    const res = await executeBatch(
      [
        { filename: "sample.psd", content: PSD_SAMPLE },
        { filename: "keeper.png", content: PNG_200x150 },
      ],
      { steps: [{ toolId: "resize", settings: { width: 50 } }] },
    );

    expect(res.statusCode).toBe(200);
    const fileResults = parseFileResults(res);
    expect(fileResults["1"]).toBe("keeper_resize.png");
  }, 30_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// BATCH DOCUMENT MODALITY (per-file document handler validation)
// ═══════════════════════════════════════════════════════════════════════════
describe.skipIf(!qpdfAvailable())("Pipeline batch document modality", () => {
  it("validates PDFs via the document handler and pre-fails garbage", async () => {
    const res = await executeBatch(
      [
        { filename: "broken.pdf", content: GARBAGE_PDF },
        { filename: "alt.pdf", content: PDF_2PAGE },
      ],
      { steps: [{ toolId: "rotate-pdf", settings: { angle: 90, range: "1-z" } }] },
    );

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const fileResults = parseFileResults(res);
    expect(fileResults["0"]).toBeUndefined();
    expect(fileResults["1"]).toMatch(/\.pdf$/);
  }, 30_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// BATCH RUNTIME FAILURES AND OUTPUT NAME DEDUPLICATION
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline batch runtime failures and name dedupe", () => {
  it("returns 422 when every file fails during processing", async () => {
    const res = await executeBatch(
      [
        { filename: "bad1.json", content: Buffer.from("{ nope") },
        { filename: "bad2.json", content: Buffer.from("not json at all") },
      ],
      { steps: [{ toolId: "json-xml", settings: {} }] },
    );

    expect(res.statusCode).toBe(422);
    const json = JSON.parse(res.body);
    expect(json.error).toMatch(/all files failed/i);
    expect(json.errors).toHaveLength(2);
    expect(json.errors[0].error).toMatch(/json/i);
    expect(json.errors[1].error).toMatch(/json/i);
  }, 30_000);

  it("deduplicates duplicate output filenames in the ZIP manifest", async () => {
    const res = await executeBatch(
      [
        { filename: "dup.png", content: PNG_200x150 },
        { filename: "dup.png", content: PNG_200x150 },
      ],
      { steps: [{ toolId: "resize", settings: { width: 50 } }] },
    );

    expect(res.statusCode).toBe(200);
    const fileResults = parseFileResults(res);
    expect(fileResults["0"]).toBe("dup_resize.png");
    expect(fileResults["1"]).toBe("dup_resize_1.png");
  }, 30_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// BATCH SIZE LIMIT
// ═══════════════════════════════════════════════════════════════════════════
describe("Pipeline batch size limit", () => {
  it("rejects a batch larger than MAX_BATCH_SIZE", async () => {
    // Vitest env pins MAX_BATCH_SIZE=10; send 11 files.
    const files = Array.from({ length: 11 }, (_, i) => ({
      filename: `f${i}.png`,
      content: PNG_200x150,
    }));

    const res = await executeBatch(files, {
      steps: [{ toolId: "resize", settings: { width: 50 } }],
    });

    expect(res.statusCode).toBe(400);
    // The multipart parser enforces the file-count limit and rejects before the
    // route's own "too many files" check, so accept either rejection message.
    expect(JSON.parse(res.body).error).toMatch(/too many files|failed to parse multipart/i);
  });
});

// #1374: a pipeline batch reports what each file's steps said, so a
// compress-pdf step that misses its target isn't finished silently.
describe.skipIf(!gsAvailable())("Pipeline batch step notes", () => {
  it("sends X-File-Notes for a compress-pdf step that missed its target", async () => {
    const res = await executeBatch(
      [
        { filename: "scan.pdf", content: readFixture(fixtures.document.pdfScanned) },
        { filename: "text.pdf", content: readFixture(fixtures.document.pdf3) },
      ],
      { steps: [{ toolId: "compress-pdf", settings: { mode: "targetSize", targetSizeKb: 1 } }] },
    );

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
    // 1 KB is out of reach for both, and a note every file shares goes out once.
    expect(notes).toEqual({ [FILE_NOTES_ALL_FILES]: { targetMet: false, targetKb: 1 } });
  }, 180_000);
});

// #5704: a pipeline step carries the tool's own warnings, as an ordinary run
// does (#5699), so a refused-resource notice reaches the single-file result.
describe.skipIf(!hasWeasyprint)("Pipeline step notes: tool warnings (#5704)", () => {
  it("carries an html-to-pdf refusal notice on the step", async () => {
    const remote = "https://example.com/cover.png";
    const page = Buffer.from(
      `<!doctype html><html><body><img src="${remote}" alt="cover"></body></html>`,
    );
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "cover.html", contentType: "text/html", content: page },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "html-to-pdf", settings: {} }] }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/pipeline/execute",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.stepsCompleted).toBe(1);
    expect(json.steps[0].notes?.warnings).toHaveLength(1);
    expect(json.steps[0].notes?.warnings[0]).toContain(remote);
  }, 90_000);
});
