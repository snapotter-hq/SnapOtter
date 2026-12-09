/**
 * Integration tests for the batch processing route (batch.ts).
 *
 * Covers edge cases: filename deduplication, partial failure handling,
 * clientJobId passthrough, file results header, invalid settings,
 * non-existent tools, and ZIP response format validation.
 */

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gsAvailable, qpdfAvailable } from "@snapotter/doc-engine";
import { ffmpegAvailable } from "@snapotter/media-engine";
import { FILE_NOTES_ALL_FILES } from "@snapotter/shared";
import AdmZip from "adm-zip";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { sharedRedis } from "../../../apps/api/src/jobs/connection.js";
import { bullPrefix } from "../../../apps/api/src/jobs/types.js";
import { isToolInstalled } from "../../../apps/api/src/lib/feature-status.js";
import { objectExists } from "../../../apps/api/src/lib/object-storage.js";
import { fixtureDir, fixtures, readFixture } from "../../fixtures/index.js";
import { hasWeasyprint } from "../../helpers/python-gate.js";
import { expectOutcome } from "../../helpers/response-oracle.js";
import { waitForTerminalFrame } from "../../helpers/terminal-frame.js";
import { batchJobIdFor, resolveBatchJobId } from "../batch-alias.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  loginAsUser,
  type TestApp,
} from "../test-server.js";

// ── Targeted partial mocks (pass-through unless a test arms them) ──
//
// Each mock defaults to the real implementation so the existing tests in this
// file keep exercising the genuine pipeline. Individual tests flip a hoisted
// flag inside try/finally to reach branches that are otherwise untestable:
//  - ocr-limits: the OCR aggregate cap is a hard 512 MB constant; shrinking it
//    is the only sane way to exercise the enforcement branch (same pattern as
//    tests/integration/tools/document/ocr-pdf-streaming-ingress.test.ts).
//  - heic-converter: forces decodeHeic to fail so the route's per-file HEIC
//    failure handling runs even on hosts where the decoder CLI exists.
//  - object-storage: poisons getObjectStream for a specific job's outputs/
//    prefix to exercise the ZIP streaming error paths after headers are sent.
const ocrLimitsMock = vi.hoisted(() => ({
  override: null as { fileBytes: number; aggregateBytes: number } | null,
}));

const heicMock = vi.hoisted(() => ({ failDecode: false }));

const storageMock = vi.hoisted(() => ({
  poison: new Map<string, "reject" | "stream-error">(),
  // Key prefix -> SafeError message. Fails the store of a matching key the
  // way the workspace cap does (#1161), so the route's cleanup and the
  // finalize's message pass-through are testable without filling a disk.
  putObjectFail: new Map<string, string>(),
  putObjectError: new Map<string, () => Error>(),
  putObjectStreamFail: new Map<string, string>(),
}));

// Simulates the 30-minute sync wait expiring for a specific parent id: the
// real window cannot be reached organically in a test (#750).
const enqueueMock = vi.hoisted(() => ({ timeoutParentIds: new Set<string>() }));

vi.mock("../../../apps/api/src/jobs/enqueue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/jobs/enqueue.js")>();
  return {
    ...actual,
    waitForJob: async (...args: Parameters<typeof actual.waitForJob>) => {
      // Tests name the batch by its clientJobId; the parent id is the server's.
      const { clientJobIdForBatch } = await import("../batch-alias.js");
      const clientJobId = await clientJobIdForBatch(args[1]);
      if (enqueueMock.timeoutParentIds.has(clientJobId ?? args[1])) return null;
      return actual.waitForJob(...args);
    },
  };
});

vi.mock("../../../apps/api/src/lib/ocr-limits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/ocr-limits.js")>();
  return {
    ...actual,
    resolveOcrUploadLimits: (maxUploadSizeMb: number) =>
      ocrLimitsMock.override ?? actual.resolveOcrUploadLimits(maxUploadSizeMb),
  };
});

vi.mock("../../../apps/api/src/lib/heic-converter.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/heic-converter.js")>();
  return {
    ...actual,
    decodeHeic: async (...args: Parameters<typeof actual.decodeHeic>) => {
      if (heicMock.failDecode) throw new Error("Injected HEIC decode failure");
      return actual.decodeHeic(...args);
    },
  };
});

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>();
  const { Readable } = await import("node:stream");
  const { SafeError } = await import("@snapotter/shared");
  const capError = (message: string) =>
    new SafeError(message, { kind: "operational", code: "workspace-cap", statusCode: 503 });
  // Prefixes are written in clientJobId terms; batch keys carry the server id.
  const clientKey = async (key: string) => {
    const { toClientKey } = await import("../batch-alias.js");
    return toClientKey(key);
  };
  return {
    ...actual,
    putObject: async (key: string, data: Buffer) => {
      const matchKey = await clientKey(key);
      for (const [prefix, buildErr] of storageMock.putObjectError) {
        if (matchKey.startsWith(prefix)) throw buildErr();
      }
      for (const [prefix, message] of storageMock.putObjectFail) {
        if (matchKey.startsWith(prefix)) throw capError(message);
      }
      return actual.putObject(key, data);
    },
    putObjectStream: async (key: string, stream: Parameters<typeof actual.putObjectStream>[1]) => {
      const matchKey = await clientKey(key);
      for (const [prefix, message] of storageMock.putObjectStreamFail) {
        if (matchKey.startsWith(prefix)) throw capError(message);
      }
      return actual.putObjectStream(key, stream);
    },
    getObjectStream: async (key: string) => {
      const matchKey = await clientKey(key);
      for (const [prefix, mode] of storageMock.poison) {
        if (!matchKey.startsWith(prefix)) continue;
        if (mode === "reject") throw new Error(`test poison: refusing to open ${key}`);
        // Error only once a consumer reads, so the failure surfaces inside
        // archiver (which has error listeners attached) instead of as an
        // unhandled 'error' event on an unowned stream.
        return new Readable({
          read() {
            this.destroy(new Error(`test poison: stream error for ${key}`));
          },
        });
      }
      return actual.getObjectStream(key);
    },
  };
});

const PNG = readFixture(fixtures.image.base.png200);
const JPG = readFixture(fixtures.image.base.jpg100);
const WEBP = readFixture(fixtures.image.base.webp50);
const TINY_MP4 = readFixture(fixtures.video.tiny("mp4"));
const TINY_MOV = readFixture(fixtures.video.tiny("mov"));
const HEIC = readFixture(fixtures.image.base.heic200);
const PDF3 = readFixture(fixtures.document.pdf3);

/** Mirrors findDecodeCmd in heic-converter.ts: --version must succeed. */
function heifDecoderAvailable(): boolean {
  for (const cmd of ["heif-convert", "heif-dec"]) {
    const probe = spawnSync(cmd, ["--version"], { timeout: 5_000 });
    if (!probe.error && probe.status === 0) return true;
  }
  return false;
}
const heifDecoderPresent = heifDecoderAvailable();

// validateImageBuffer needs Sharp to read HEIC container metadata before the
// route ever reaches decodeHeic. Prebuilt Sharp can usually parse the boxes
// even without an HEVC pixel decoder, but gate on it rather than assume.
const heicMetadataReadable = await sharp(HEIC)
  .metadata()
  .then(() => true)
  .catch(() => false);

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

/** The batch's terminal frame, found through the client id the test submitted. */
async function batchTerminalFrame(
  clientJobId: string,
  timeoutMs?: number,
): Promise<Record<string, unknown>> {
  return waitForTerminalFrame(await resolveBatchJobId(clientJobId), timeoutMs);
}

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  await testApp.cleanup();
});

// ── ZIP response validation ─────────────────────────────────────
describe("ZIP response format", () => {
  it("returns valid ZIP with correct entry count", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");

    const zip = new AdmZip(res.rawPayload);
    const entries = zip.getEntries();
    expect(entries.length).toBe(2);
  });

  it("includes Content-Disposition header with tool name", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const disposition = res.headers["content-disposition"] as string;
    expect(disposition).toContain("batch-resize");
  });
});

// ── Filename deduplication ──────────────────────────────────────
describe("Filename deduplication in batch", () => {
  it("deduplicates identical output filenames", async () => {
    // Upload two files with the same name, output names should be deduped
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "same.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "same.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);

    const zip = new AdmZip(res.rawPayload);
    const names = zip.getEntries().map((e) => e.entryName);
    // Names should be unique
    const uniqueNames = new Set(names);
    expect(uniqueNames.size).toBe(names.length);
  });
});

// ── X-File-Results header ───────────────────────────────────────
describe("X-File-Results header", () => {
  it("keeps index alignment when an upload is empty (issue #645)", async () => {
    // The client maps results back onto its own file list by index, so
    // dropping a zero-byte part would shift every later index and label a
    // converted file with a different file's name.
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", contentType: "image/png", content: Buffer.alloc(0) },
      { name: "file", filename: "real.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(fileResults["0"]).toBeUndefined();
    expect(fileResults["1"]).toMatch(/real/);

    // The empty upload's reason and code ride on X-File-Errors, keyed like
    // X-File-Results, so the client says "File is empty" instead of the
    // generic "not found in batch results" (#5737).
    const fileErrors = JSON.parse(decodeURIComponent(res.headers["x-file-errors"] as string));
    expect(fileErrors["0"]).toEqual({ error: "File is empty" });
    expect(fileErrors["1"]).toBeUndefined();

    const zip = new AdmZip(res.rawPayload);
    expect(zip.getEntries()).toHaveLength(1);
  });

  it("maps file indices to output filenames", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "first.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "second.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(fileResults).toBeDefined();
    // Should have entries for index 0 and 1
    expect(fileResults["0"]).toBeDefined();
    expect(fileResults["1"]).toBeDefined();
  });

  it("encodes non-ASCII filenames in header without ERR_INVALID_CHAR", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "图片测试.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "テスト.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const raw = res.headers["x-file-results"] as string;
    expect(raw).toMatch(/^[\x20-\x7E]+$/);
    const fileResults = JSON.parse(decodeURIComponent(raw));
    expect(fileResults["0"]).toContain("图片测试");
    expect(fileResults["1"]).toContain("テスト");
  });

  it("handles mixed ASCII and non-ASCII filenames", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "normal.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "élève-photo.jpg", contentType: "image/jpeg", content: JPG },
      { name: "file", filename: "📷-snap.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const raw = res.headers["x-file-results"] as string;
    expect(raw).toMatch(/^[\x20-\x7E]+$/);
    const fileResults = JSON.parse(decodeURIComponent(raw));
    expect(fileResults["0"]).toContain("normal");
    expect(fileResults["1"]).toContain("élève");
    expect(fileResults["2"]).toContain("📷");
  });

  it("round-trips filenames with special URI characters", async () => {
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "file with spaces & (parens).png",
        contentType: "image/png",
        content: PNG,
      },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(fileResults["0"]).toBeDefined();
  });
});

// ── ClientJobId passthrough ─────────────────────────────────────
describe("ClientJobId passthrough", () => {
  it("uses provided clientJobId in response header", async () => {
    const clientJobId = "my-custom-batch-id-42";

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
      { name: "clientJobId", content: clientJobId },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["x-job-id"]).toBe(clientJobId);
  });

  it("generates a job ID when clientJobId is not provided", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["x-job-id"]).toBeDefined();
    expect((res.headers["x-job-id"] as string).length).toBeGreaterThan(0);
  });

  // A browser can resend the batch POST on a fresh connection when it gave up
  // on the first one, and the XHR then reports whichever answer arrives. The
  // owner's replay attaches to the batch already running: 202 hands the client
  // to the SSE and its durable result, and nothing is inserted or processed
  // twice (#2015, which replaced the owner's 409 from #1687).
  it("answers 202 and attaches when the owner replays a clientJobId", async () => {
    const clientJobId = `batch-2015-${randomUUID()}`;
    const post = (token: string) => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({ width: 100 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      return app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${token}` },
        body,
      });
    };

    const first = await post(adminToken);
    expect(first.statusCode).toBe(200);
    const [before] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));

    const second = await post(adminToken);
    expect(second.statusCode, second.body.slice(0, 300)).toBe(202);
    expect(second.json()).toEqual({
      jobId: clientJobId,
      async: true,
      statusUrl: `/api/v1/jobs/${clientJobId}`,
      progressUrl: `/api/v1/jobs/${clientJobId}/progress`,
    });

    const [after] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));
    expect(after).toEqual(before);

    // Someone else's job id stays a conflict: attaching would leak the result.
    const userToken = await loginAsUser(app);
    const foreign = await post(userToken);
    expect(foreign.statusCode, foreign.body.slice(0, 300)).toBe(409);
    expect(foreign.json()).toEqual({ error: "Job ID already in use", code: "CONFLICT" });
  });

  // Child ids used to be ${clientJobId}-f${n}, so a client could aim a batch
  // at another job's rows and uploads (#1724). Children now hang off the
  // server parent id, so a row that looks like a child of the client id is
  // never touched and the batch runs normally.
  it("leaves a row named like a child of the clientJobId untouched", async () => {
    const clientJobId = `batch-1724-${randomUUID()}`;
    const lookalikeChildId = `${clientJobId}-f1`;
    const lookalikeUploadKey = `uploads/${lookalikeChildId}/b.jpg`;
    const { getObjectBuffer, putObject } = await import(
      "../../../apps/api/src/lib/object-storage.js"
    );
    await putObject(lookalikeUploadKey, Buffer.from("existing-child-upload"));
    await db.insert(schema.jobs).values({
      id: lookalikeChildId,
      toolId: "resize",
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
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 100 }) },
      { name: "clientJobId", content: clientJobId },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    expect(new AdmZip(res.rawPayload).getEntries()).toHaveLength(2);

    const [childAfter] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.id, lookalikeChildId));
    expect(childAfter).toEqual(childBefore);
    expect((await getObjectBuffer(lookalikeUploadKey)).toString()).toBe("existing-child-upload");

    const parentId = await batchJobIdFor(clientJobId);
    const [parentRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
    expect(parentRow?.status).toBe("completed");
  });
});

// ── Error handling ──────────────────────────────────────────────
describe("Batch error handling", () => {
  it("returns 404 for non-existent tool", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/totally-fake-tool/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(404);
    const result = JSON.parse(res.body);
    expect(result.error).toMatch(/not found/i);
  });

  it("returns 400 for no files in batch", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "settings", content: JSON.stringify({ width: 100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    const result = JSON.parse(res.body);
    // Batch is modality-aware now, so the empty-input error is generic
    // ("No files provided") rather than the legacy image-specific message.
    expect(result.error).toMatch(/no files/i);
  });

  it("returns 400 for invalid settings JSON", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "not-json-at-all" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });

  it("names the settings field when the settings JSON arrives as a file part", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      {
        name: "settings",
        filename: "settings.json",
        contentType: "application/json",
        content: JSON.stringify({ width: 100 }),
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toBe(
      "The settings field must be a form value, not a file upload",
    );
  });

  it("returns 400 for invalid tool settings", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: -100 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(400);
  });
});

// ── Mixed format batch ──────────────────────────────────────────
describe("Mixed format batch", () => {
  it("processes PNG, JPG, and WebP in a single batch", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
      { name: "file", filename: "c.webp", contentType: "image/webp", content: WEBP },
      { name: "settings", content: JSON.stringify({ width: 30 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);

    const zip = new AdmZip(res.rawPayload);
    expect(zip.getEntries().length).toBe(3);
  });
});

// ── Batch with default settings ─────────────────────────────────
describe("Batch with default settings", () => {
  it("uses default settings when settings field is omitted", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/strip-metadata/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  });
});

// ── Exotic format batch processing ─────────────────────────────
describe("Exotic format batch processing", () => {
  const exoticFormats = [
    { ext: "pbm", mime: "image/x-portable-bitmap" },
    { ext: "pgm", mime: "image/x-portable-graymap" },
    { ext: "ppm", mime: "image/x-portable-pixmap" },
    { ext: "tiff", mime: "image/tiff" },
    { ext: "qoi", mime: "application/octet-stream" },
    { ext: "jp2", mime: "image/jp2" },
    { ext: "svgz", mime: "image/svg+xml" },
    { ext: "dds", mime: "application/octet-stream" },
    { ext: "dpx", mime: "application/octet-stream" },
    { ext: "eps", mime: "application/postscript" },
    { ext: "tga", mime: "image/x-tga" },
    { ext: "psd", mime: "image/vnd.adobe.photoshop" },
    { ext: "hdr", mime: "image/vnd.radiance" },
    { ext: "ico", mime: "image/x-icon" },
    { ext: "cur", mime: "image/x-icon" },
  ];

  const formatsNeedingDelegates = [
    { ext: "fits", mime: "application/fits" },
    { ext: "exr", mime: "image/x-exr" },
  ];

  const settings = JSON.stringify({ mode: "quality", quality: 50 });

  async function batchCompress(ext: string, mime: string) {
    const fileBuffer = readFileSync(join(fixtureDir.formats, `sample.${ext}`));
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: `sample.${ext}`, contentType: mime, content: fileBuffer },
      { name: "settings", content: settings },
    ]);
    return app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });
  }

  for (const { ext, mime } of exoticFormats) {
    it(`processes ${ext.toUpperCase()} through batch compress`, async () => {
      const res = await batchCompress(ext, mime);
      expect(res.statusCode).toBe(200);
      const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
      expect(fileResults["0"]).toBeDefined();
    });
  }

  for (const { ext, mime } of formatsNeedingDelegates) {
    it(`processes ${ext.toUpperCase()} through batch compress (needs ImageMagick delegate)`, async () => {
      const res = await batchCompress(ext, mime);
      expectOutcome(res, [200, 422]);
    });
  }

  it("processes mixed exotic formats (PBM + TIFF + QOI) in one batch", async () => {
    const pbm = readFixture(fixtures.image.formats("pbm"));
    const tiff = readFixture(fixtures.image.formats("tiff"));
    const qoi = readFixture(fixtures.image.formats("qoi"));

    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "sample.pbm",
        contentType: "image/x-portable-bitmap",
        content: pbm,
      },
      { name: "file", filename: "sample.tiff", contentType: "image/tiff", content: tiff },
      {
        name: "file",
        filename: "sample.qoi",
        contentType: "application/octet-stream",
        content: qoi,
      },
      { name: "settings", content: settings },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(fileResults["0"]).toBeDefined();
    expect(fileResults["1"]).toBeDefined();
    expect(fileResults["2"]).toBeDefined();

    const zip = new AdmZip(res.rawPayload);
    expect(zip.getEntries().length).toBe(3);
  });
});

// ── Batch preserves upload order ────────────────────────────────
describe("Batch preserves upload order", () => {
  it("X-File-Results indices match upload order", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "alpha.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "beta.jpg", contentType: "image/jpeg", content: JPG },
      { name: "file", filename: "gamma.webp", contentType: "image/webp", content: WEBP },
      { name: "settings", content: JSON.stringify({ width: 40 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    expect(res.statusCode).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));

    // Index 0 should be derived from alpha, 1 from beta, 2 from gamma
    expect(fileResults["0"]).toContain("alpha");
    expect(fileResults["1"]).toContain("beta");
    expect(fileResults["2"]).toContain("gamma");
  });
});

// ── Legacy batch SSE semantics ────────────────────────────────
describe("Legacy batch SSE wire parity", () => {
  it("terminal SSE frame has completedFiles === totalFiles on mixed batch", async () => {
    // Mixed batch: 2 valid images + 1 invalid file (fails pre-validation)
    const clientJobId = randomUUID();

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "good1.png", contentType: "image/png", content: PNG },
      {
        name: "file",
        filename: "bad.txt",
        contentType: "text/plain",
        content: Buffer.from("not an image"),
      },
      { name: "file", filename: "good2.jpg", contentType: "image/jpeg", content: JPG },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
      { name: "clientJobId", content: clientJobId },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: {
        "content-type": contentType,
        authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    // Batch succeeds overall (2 of 3 files processed)
    expect(res.statusCode).toBe(200);

    // Read the terminal SSE replay frame from Redis
    const parsed = (await batchTerminalFrame(clientJobId)) as Record<string, unknown> & {
      result: { downloadUrl: string; fileResults: Record<string, string> };
    };

    // Legacy semantics: completedFiles = total finished (successes + failures)
    expect(parsed.totalFiles).toBe(3);
    expect(parsed.completedFiles).toBe(3);
    expect(parsed.failedFiles).toBe(1);
    expect(parsed.status).toBe("completed");
    expect(parsed.type).toBe("batch");

    // #750: the terminal frame carries the durable result so a client that
    // lost the HTTP response can settle from SSE alone. fileResults maps
    // ORIGINAL upload indices (the invalid slot 1 is absent, not shifted).
    expect(parsed.result).toBeDefined();
    expect(typeof parsed.result.downloadUrl).toBe("string");
    expect(parsed.result.fileResults["0"]).toContain("good1");
    expect(parsed.result.fileResults["1"]).toBeUndefined();
    expect(parsed.result.fileResults["2"]).toContain("good2");
    expect(parsed.result.fileResults).toEqual(
      JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string)),
    );

    // The durable ZIP is byte-identical to the one the HTTP response streamed.
    const download = await app.inject({
      method: "GET",
      url: parsed.result.downloadUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(res.rawPayload)).toBe(true);

    // The parent row replays the same terminal result after the Redis
    // terminal key expires (simulated by deleting it).
    await sharedRedis().del(`${bullPrefix()}:terminal:${await resolveBatchJobId(clientJobId)}`);
    const sse = await app.inject({
      method: "GET",
      url: `/api/v1/jobs/${clientJobId}/progress`,
      headers: { authorization: `Bearer ${adminToken}` },
      payloadAsStream: true,
    });
    let replayed: Record<string, unknown> | null = null;
    for await (const chunk of sse.stream()) {
      const text = Buffer.from(chunk).toString();
      for (const line of text.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        const data = JSON.parse(line.slice(6));
        if (data.type === "batch") replayed = data;
      }
      if (replayed) break;
    }
    expect(replayed).not.toBeNull();
    expect(replayed?.status).toBe("completed");
    expect((replayed?.result as Record<string, unknown>)?.downloadUrl).toBe(
      parsed.result.downloadUrl,
    );
  });
});

// ── Non-image modality (regression) ─────────────────────────────
// Batch used to hardcode image validation (validateImageBuffer + Sharp), so
// every video/audio/document input failed with "Invalid image". The route now
// validates via the per-modality input handler.
describe.skipIf(!ffmpegAvailable())("Non-image modality batch", () => {
  it("processes multiple video files through a video tool and returns a ZIP", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.mp4", contentType: "video/mp4", content: TINY_MP4 },
      { name: "file", filename: "b.mov", contentType: "video/quicktime", content: TINY_MOV },
      { name: "settings", content: JSON.stringify({ transform: "cw90" }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/video/rotate-video/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const zip = new AdmZip(res.rawPayload);
    expect(zip.getEntries().length).toBe(2);
    // Regression guard: a real video must not be rejected as "Invalid image".
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(fileResults["0"]).toBeDefined();
    expect(fileResults["1"]).toBeDefined();
  }, 60_000);
});

// ── Route lookup edge cases ─────────────────────────────────────
describe("Batch route lookup", () => {
  it("returns 404 NOT_FOUND when the tool exists but the section is wrong", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
    ]);

    // resize is an image tool; requesting it under /video must not resolve.
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/video/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(404);
    const result = JSON.parse(res.body);
    expect(result.code).toBe("NOT_FOUND");
    expect(result.error).toBe("Not found");
  });

  it("returns 404 NOT_FOUND for an unknown toolId on a well-formed batch URL", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "{}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/definitely-not-a-tool/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).code).toBe("NOT_FOUND");
  });

  it("returns 404 for a real tool that has no process-fn registry entry", async () => {
    // compare is a catalog tool with a custom multi-file contract; it is in
    // REGISTRY_EXEMPT and never calls createToolRoute/registerToolProcessFn,
    // so the batch route must reject it after the catalog lookup succeeds.
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "{}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compare/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toBe('Tool "compare" not found');
  });
});

// ── Batch size cap ──────────────────────────────────────────────
describe("Batch size limit", () => {
  it.skipIf(!(env.MAX_BATCH_SIZE > 0))(
    "rejects a batch with more than MAX_BATCH_SIZE files",
    async () => {
      const fields: Parameters<typeof createMultipartPayload>[0] = Array.from(
        { length: env.MAX_BATCH_SIZE + 1 },
        (_, i) => ({
          name: "file",
          filename: `file-${i}.png`,
          contentType: "image/png",
          content: PNG,
        }),
      );
      fields.push({ name: "settings", content: JSON.stringify({ width: 50 }) });
      const { body, contentType } = createMultipartPayload(fields);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(400);
      const result = JSON.parse(res.body);
      // The multipart parser's file-count limit rejects before the route's own
      // "too many files" check, so accept either rejection message.
      expect(result.error).toMatch(/too many files|failed to parse multipart/i);
    },
  );
});

// ── AI tool without its model bundle ────────────────────────────
describe("Batch AI tool with missing bundle", () => {
  it("returns 409 FEATURE_NOT_INSTALLED before touching any file", async () => {
    // No AI bundles are ever installed in the test environment, so
    // remove-background (bundle: background-removal) must be refused after
    // settings validation but before per-file processing.
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "subject.png", contentType: "image/png", content: PNG },
      { name: "settings", content: "{}" },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/remove-background/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(409);
    const result = JSON.parse(res.body);
    expect(result.error).toBe("Feature not installed");
    expect(result.code).toBe("FEATURE_NOT_INSTALLED");
    expect(result.feature).toBe("background-removal");
    expect(result.featureName).toBeDefined();
    expect(result.estimatedSize).toBeDefined();
  });
});

// ── OCR aggregate ingress cap (buffered path) ───────────────────
describe("OCR batch aggregate size limit", () => {
  it("rejects a buffered OCR batch whose bytes cross the aggregate cap", async () => {
    // The real aggregate cap is a hard 512 MB constant, far beyond what a
    // test can upload; shrink it through the ocr-limits seam and verify the
    // route counts streamed chunks and aborts with 413 mid-parse.
    ocrLimitsMock.override = { fileBytes: 10 * 1024 * 1024, aggregateBytes: 64 };
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "scan.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({ quality: "fast" }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/ocr/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(413);
      const result = JSON.parse(res.body);
      expect(result.error).toBe("OCR batch input exceeds the 1 KB aggregate safety limit");
    } finally {
      ocrLimitsMock.override = null;
    }
  });
});

// ── HEIC ingress branches ───────────────────────────────────────
describe("HEIC batch ingress", () => {
  it.skipIf(!heicMetadataReadable || !heifDecoderPresent)(
    "decodes HEIC input and returns a processed ZIP",
    async () => {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test-200x150.heic", contentType: "image/heic", content: HEIC },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/zip");
      const zip = new AdmZip(res.rawPayload);
      expect(zip.getEntries().length).toBe(1);
      const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
      expect(fileResults["0"]).toBeDefined();
    },
    60_000,
  );

  it.skipIf(!heicMetadataReadable)(
    "records a per-file failure when HEIC decoding fails",
    async () => {
      heicMock.failDecode = true;
      try {
        const { body, contentType } = createMultipartPayload([
          {
            name: "file",
            filename: "test-200x150.heic",
            contentType: "image/heic",
            content: HEIC,
          },
          { name: "settings", content: JSON.stringify({ width: 50 }) },
        ]);

        const res = await app.inject({
          method: "POST",
          url: "/api/v1/tools/image/resize/batch",
          headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
          body,
        });

        // The only file fails pre-validation, so the whole batch is a 422.
        expect(res.statusCode).toBe(422);
        const result = JSON.parse(res.body);
        expect(result.error).toBe("All files failed processing");
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0].filename).toBe("test-200x150.heic");
        expect(result.errors[0].error).toBe("Failed to decode HEIC file");
      } finally {
        heicMock.failDecode = false;
      }
    },
  );
});

// ── Sync-wait expiry answers the async contract (#750) ──────────
describe("Sync-wait expiry", () => {
  it("answers 202 and the batch still completes durably", async () => {
    const clientJobId = randomUUID();
    enqueueMock.timeoutParentIds.add(clientJobId);
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(202);
      expect(JSON.parse(res.body)).toEqual({
        jobId: clientJobId,
        async: true,
        statusUrl: `/api/v1/jobs/${clientJobId}`,
        progressUrl: `/api/v1/jobs/${clientJobId}/progress`,
      });

      // The flow does not care about the response: the finalize still
      // persists the ZIP and publishes the terminal frame the client
      // rides to.
      const frame = await batchTerminalFrame(clientJobId);
      expect(frame.status).toBe("completed");
      const result = frame.result as Record<string, unknown>;
      const download = await app.inject({
        method: "GET",
        url: String(result.downloadUrl),
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(download.statusCode).toBe(200);
      expect(new AdmZip(download.rawPayload).getEntries()).toHaveLength(2);
    } finally {
      enqueueMock.timeoutParentIds.delete(clientJobId);
    }
  }, 60_000);
});

// ── ZIP packaging failure fails clean, before headers (#750) ────
describe("ZIP packaging failure", () => {
  it("fails with an error status and a durable failed frame when a child output stream dies mid-read", async () => {
    const clientJobId = randomUUID();
    // Poison only the child outputs (outputs/<id>-fN/...), not the stored
    // ZIP: the finalize's packaging pass must fail before the route ever
    // commits a status. The stream errors on read, after opening, which is
    // the case a try/catch around getObjectStream cannot see.
    storageMock.poison.set(`outputs/${clientJobId}-f`, "stream-error");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(500);
      expect(res.headers["content-type"]).toContain("application/json");
      // The sync client renders this body, not the frame, so the reason the
      // finalize recorded must be here too (#1161).
      expect(JSON.parse(res.body).error).toBe("Failed to package batch results");

      // The failure is durable: a degraded client settles from this frame.
      const frame = await batchTerminalFrame(clientJobId);
      expect(frame.status).toBe("failed");
      const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
      expect(errors.some((e) => e.error === "Failed to package batch results")).toBe(true);
    } finally {
      storageMock.poison.clear();
    }
  }, 60_000);

  it("carries the storage failure's own message when the ZIP cannot be stored (#1161)", async () => {
    const clientJobId = randomUUID();
    // A batch that fills the workspace fails exactly here, after every file
    // was processed. "Failed to package batch results" tells the user
    // nothing they can act on; the cap's own message does.
    storageMock.putObjectStreamFail.set(`outputs/${clientJobId}/`, "Injected cap at packaging");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // BullMQ rejects the sync wait with a plain Error, so the message and
      // code have to come from the row the finalize settled, not from the
      // rejection; a capacity code answers 503 like the ingress paths do.
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({
        error: "Injected cap at packaging",
        code: "workspace-cap",
      });

      const frame = await batchTerminalFrame(clientJobId);
      expect(frame.status).toBe("failed");
      const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
      expect(errors.some((e) => e.filename === "" && e.error === "Injected cap at packaging")).toBe(
        true,
      );
    } finally {
      storageMock.putObjectStreamFail.clear();
    }
  }, 60_000);
});

// ── Workspace storage cap on the children's output writes (#1161) ──
describe("Workspace storage cap during batch processing", () => {
  it("names the shared reason when every child failed the same way", async () => {
    const clientJobId = randomUUID();
    // The likelier place for a big batch to trip the cap is a child's output
    // write, part-way through the run. Every child then fails with the same
    // SafeError, and "All files failed processing" hides the one thing the
    // user could act on.
    storageMock.putObjectFail.set(`outputs/${clientJobId}-f`, "Injected cap on child output");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // The cap is the instance's fault, so it answers 503 with its code like
      // every other place a storage fault surfaces (#1161, #1421). The worker
      // used to leave the status off the child rows, which made it a 422 (#2210).
      expect(res.statusCode).toBe(503);
      const payload = JSON.parse(res.body) as { error: string; code?: string; errors: unknown[] };
      expect(payload.error).toBe("Injected cap on child output");
      expect(payload.code).toBe("workspace-cap");
      expect(payload.errors).toHaveLength(2);

      const frame = await batchTerminalFrame(clientJobId);
      expect(frame.status).toBe("failed");
      const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
      expect(
        errors.some((e) => e.filename === "" && e.error === "Injected cap on child output"),
      ).toBe(true);
    } finally {
      storageMock.putObjectFail.clear();
    }
  }, 60_000);
});

// ── Workspace storage cap during ingress (#1161) ────────────────
describe("Workspace storage cap during batch ingress", () => {
  it("rejects an upload that cannot fit in the remaining workspace before storing anything", async () => {
    const clientJobId = randomUUID();
    const originalCap = env.MAX_WORKSPACE_SIZE_GB;
    // A one-byte cap: no real upload fits, so the route must answer from the
    // request's Content-Length alone, before it buffers the body, inserts
    // the parent row, or stores a file.
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = 1 / 1024 ** 3;
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(503);
      const payload = JSON.parse(res.body) as Record<string, unknown>;
      expect(payload.code).toBe("workspace-cap");
      expect(payload.error).toBe("This batch does not fit in the remaining workspace storage");
      expect(payload.details).toMatch(/MAX_WORKSPACE_SIZE_GB/);

      const rows = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));
      expect(rows).toHaveLength(0);
      expect(await objectExists(`uploads/${await resolveBatchJobId(clientJobId)}-f0/a.png`)).toBe(
        false,
      );
    } finally {
      (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = originalCap;
    }
  }, 30_000);

  it("deletes the files it already stored when a later file cannot be stored", async () => {
    const clientJobId = randomUUID();
    storageMock.putObjectFail.set(`uploads/${clientJobId}-f1/`, "Injected cap during ingress");
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "file", filename: "b.jpg", contentType: "image/jpeg", content: JPG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // The cap's own status and message propagate out of the route. (The
      // test app runs Fastify's default error handler; the production
      // handler's rendering of a SafeError is pinned in
      // tests/unit/api/error-handler.test.ts.)
      expect(res.statusCode).toBe(503);
      expect(res.body).toContain("Injected cap during ingress");

      // The first file was stored before the second failed. Leaving it
      // behind is what kept a full workspace full until the TTL sweep, so
      // every later request on the instance failed the same way.
      expect(await objectExists(`uploads/${await resolveBatchJobId(clientJobId)}-f0/a.png`)).toBe(
        false,
      );

      // The parent row already existed, so it must settle instead of sitting
      // at "processing" in job history, and the terminal frame must carry
      // the reason for a client that is only watching the SSE.
      const [row] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));
      expect(row?.status).toBe("failed");
      expect((row?.error as { message?: string } | null)?.message).toBe(
        "Injected cap during ingress",
      );
      const frame = await batchTerminalFrame(clientJobId, 10_000);
      expect(frame.status).toBe("failed");
      const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
      expect(
        errors.some((e) => e.filename === "" && e.error === "Injected cap during ingress"),
      ).toBe(true);
    } finally {
      storageMock.putObjectFail.clear();
    }
  }, 30_000);

  it("preserves earlier preFailures on the settled row and terminal frame when a later file cannot be stored (#3289)", async () => {
    const clientJobId = randomUUID();
    storageMock.putObjectFail.set(`uploads/${clientJobId}-f0/`, "Injected cap after empty file");
    try {
      const { body, contentType } = createMultipartPayload([
        {
          name: "file",
          filename: "empty.png",
          contentType: "image/png",
          content: Buffer.alloc(0),
        },
        { name: "file", filename: "b.png", content: Buffer.from(PNG) },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(503);
      expect(res.body).toContain("Injected cap after empty file");

      const [row] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));
      expect(row?.status).toBe("failed");
      expect(row?.error).toEqual({
        message: "Injected cap after empty file",
        code: "workspace-cap",
        details: [
          { filename: "empty.png", error: "File is empty" },
          { filename: "", error: "Injected cap after empty file" },
        ],
      });

      const frame = await batchTerminalFrame(clientJobId, 10_000);
      expect(frame.status).toBe("failed");
      expect(frame.errors).toEqual([
        { filename: "empty.png", error: "File is empty" },
        { filename: "", error: "Injected cap after empty file" },
      ]);
    } finally {
      storageMock.putObjectFail.clear();
    }
  }, 30_000);

  it("masks non-SafeError 500 messages in the settled row and cached terminal frame when ingress faults (#2816)", async () => {
    const clientJobId = randomUUID();
    storageMock.putObjectError.set(`uploads/${clientJobId}-f0/`, () =>
      Object.assign(new TypeError("Cannot read properties of undefined (reading 'byteLength')"), {
        statusCode: 500,
      }),
    );
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({ width: 50 }) },
        { name: "clientJobId", content: clientJobId },
      ]);
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode).toBe(500);

      const [row] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, await resolveBatchJobId(clientJobId)));
      expect(row?.status).toBe("failed");
      expect(row?.error).toEqual({
        message: "Internal server error",
        details: [{ filename: "", error: "Internal server error" }],
      });

      const frame = await batchTerminalFrame(clientJobId, 10_000);
      expect(frame.status).toBe("failed");
      expect(frame.errors).toEqual([{ filename: "", error: "Internal server error" }]);
    } finally {
      storageMock.putObjectError.clear();
    }
  }, 30_000);
});

// ── All files fail ingress validation (#750) ────────────────────
describe("Batch where every file fails validation", () => {
  it("publishes a terminal failed frame alongside the 422", async () => {
    const clientJobId = randomUUID();
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "one.png",
        contentType: "image/png",
        content: Buffer.from("not an image"),
      },
      {
        name: "file",
        filename: "two.jpg",
        contentType: "image/jpeg",
        content: Buffer.from("also not an image"),
      },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
      { name: "clientJobId", content: clientJobId },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).error).toBe("All files failed processing");

    // No flow exists, so no finalize will ever publish a terminal frame;
    // the route publishes it, or a degraded client waits forever.
    const frame = await batchTerminalFrame(clientJobId, 10_000);
    expect(frame.status).toBe("failed");
    expect(frame.totalFiles).toBe(2);
    expect(frame.failedFiles).toBe(2);
    const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
    expect(errors).toHaveLength(2);
    expect(errors[0].filename).toBe("one.png");
  }, 30_000);
});

// ── CLI-decode fallback + all-children-failed ───────────────────
describe("Batch where every worker job fails", () => {
  it("returns 422 with per-file errors when all enqueued children fail", async () => {
    // A well-formed QOI header over far too little pixel data passes ingress
    // validation (CLI-decoded formats skip the Sharp probe, and the header is
    // all it checks), fails every decoder in the CLI fallback chain, is
    // uploaded raw, and then fails in the worker. That drives the
    // post-processing "all files failed" branch, which is unreachable via
    // ingress validation alone.
    const garbageQoi = Buffer.concat([
      Buffer.from("qoif"),
      // width=1000, height=1000, channels=3, colorspace=0: 64 bytes can't hold it
      Buffer.from([0, 0, 0x03, 0xe8, 0, 0, 0x03, 0xe8, 3, 0]),
      Buffer.alloc(64, 0xab),
    ]);

    const clientJobId = randomUUID();
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "garbage.qoi",
        contentType: "application/octet-stream",
        content: garbageQoi,
      },
      { name: "settings", content: JSON.stringify({ width: 50 }) },
      { name: "clientJobId", content: clientJobId },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(422);
    const result = JSON.parse(res.body);
    expect(result.errors).toHaveLength(1);
    // When every file failed for one reason, that reason is the batch's own
    // error rather than the generic summary (#1161).
    expect(result.error).toBe(result.errors[0].error);
    // The CLI-decode fallback renames the upload to .png before enqueueing.
    expect(String(result.errors[0].filename)).toMatch(/garbage/);
    expect(typeof result.errors[0].error).toBe("string");
    expect(result.errors[0].error.length).toBeGreaterThan(0);

    // The finalize publishes the same outcome as a terminal failed frame,
    // which is what a degraded client displays (#750).
    const frame = await batchTerminalFrame(clientJobId, 15_000);
    expect(frame.status).toBe("failed");
    expect(frame.failedFiles).toBe(1);
    const frameErrors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
    expect(frameErrors.length).toBeGreaterThan(0);
    expect(String(frameErrors[0].filename)).toMatch(/garbage/);
  }, 60_000);
});

// ── Non-image modality: partial failure through the document handler ──
describe.skipIf(!qpdfAvailable())("Document batch partial failure", () => {
  it("processes the valid PDF and records the invalid one as a per-file error", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "doc-ok.pdf", contentType: "application/pdf", content: PDF3 },
      {
        name: "file",
        filename: "bad.pdf",
        contentType: "application/pdf",
        content: Buffer.from("this is definitely not a pdf"),
      },
      { name: "settings", content: JSON.stringify({ angle: 90 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/rotate-pdf/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");

    const zip = new AdmZip(res.rawPayload);
    const entries = zip.getEntries().map((e) => e.entryName);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatch(/doc-ok/);

    // Only the surviving file may appear in the results header, keyed by its
    // original upload index.
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(Object.keys(fileResults)).toEqual(["0"]);
    expect(fileResults["0"]).toMatch(/doc-ok/);
  }, 60_000);
});

// ── X-File-Notes header (#1292) ─────────────────────────────────
// A single target-size run says when it had to scale an image down to fit
// (resizedTo) or couldn't reach the target (targetMet). A batch settled from
// the ZIP said neither, so "compress 20 photos to 20 KB" could quietly shrink
// half of them. The notes ride next to fileResults, keyed the same way.
describe("X-File-Notes header (#1292)", () => {
  async function noiseJpeg(w: number, h: number): Promise<Buffer> {
    const raw = Buffer.alloc(w * h * 3);
    let seed = 7;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = seed & 0xff;
    }
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
      .jpeg({ quality: 90 })
      .toBuffer();
  }

  it("reports per-file resize notes, keyed by upload index", async () => {
    // Index 0 is a zero-byte upload that never becomes a flow child, so the
    // notes must follow the same flow-to-upload remap as fileResults (#645).
    const big = await noiseJpeg(3000, 2250);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "empty.png", contentType: "image/png", content: Buffer.alloc(0) },
      { name: "file", filename: "big.jpg", contentType: "image/jpeg", content: big },
      { name: "file", filename: "small.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ mode: "targetSize", targetSizeKb: 20 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/compress/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const fileResults = JSON.parse(decodeURIComponent(res.headers["x-file-results"] as string));
    expect(Object.keys(fileResults).sort()).toEqual(["1", "2"]);

    const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
    expect(notes["1"].targetKb).toBe(20);
    expect(notes["1"].resizedTo.width).toBeLessThan(3000);
    // Only files with something to warn about get a note, so the header stays
    // small however large the batch: the small PNG fit and has none.
    expect(notes["2"]).toBeUndefined();
    expect(notes["0"]).toBeUndefined();

    // The async path (SSE terminal frame, replay) reads the same map from the
    // parent row, so a client that lost the HTTP response still gets it.
    const parentId = res.headers["x-job-id"] as string;
    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
    const result = (row.progress as { result?: { fileNotes?: Record<string, unknown> } }).result;
    expect(result?.fileNotes).toEqual(notes);
  }, 120_000);

  // The issue's headline case: a batch through a size target where one PDF is
  // mostly text and can't get there. It used to settle as done like the rest.
  it.skipIf(!gsAvailable())(
    "reports a compress-pdf file that missed its target",
    async () => {
      const scan = readFixture(fixtures.document.pdfScanned);
      const text = readFixture(fixtures.document.pdf3);
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "scan.pdf", contentType: "application/pdf", content: scan },
        { name: "file", filename: "text.pdf", contentType: "application/pdf", content: text },
        { name: "settings", content: JSON.stringify({ mode: "targetSize", targetSizeKb: 1 }) },
      ]);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/tools/pdf/compress-pdf/batch",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
      const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
      // 1 KB is out of reach for both, so both carry the same miss, and a note
      // every file shares goes out once (#1303).
      expect(notes).toEqual({ [FILE_NOTES_ALL_FILES]: { targetMet: false, targetKb: 1 } });
    },
    180_000,
  );

  // #1303: a single run says when Deep Enhance didn't run (#950); a batch said
  // nothing, so "Deep Enhance 20 photos" could return 20 standard results.
  it("reports which files skipped Deep Enhance, and why", async () => {
    // Per-fork data dirs start with no AI bundles, so the still reads as
    // unavailable; the animation skips the deep pass whatever is installed.
    expect(isToolInstalled("noise-removal")).toBe(false);
    const gif = readFixture(fixtures.image.animated.gif);
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "still.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "anim.gif", contentType: "image/gif", content: gif },
      { name: "settings", content: JSON.stringify({ deepEnhance: true }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/image-enhancement/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
    expect(notes["0"]).toEqual({ deepEnhanceSkipped: "unavailable" });
    expect(notes["1"]).toEqual({ deepEnhanceSkipped: "animated" });
  }, 120_000);

  it("sends a note every file shares once, and keeps the per-file map on the row", async () => {
    // The toggle shows with no bundle installed, so "unavailable" on every
    // file is the common case; one entry per file would grow the header with
    // the batch until a proxy rejected it (#1303).
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "file", filename: "b.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ deepEnhance: true }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/image-enhancement/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
    expect(notes).toEqual({ [FILE_NOTES_ALL_FILES]: { deepEnhanceSkipped: "unavailable" } });

    const parentId = res.headers["x-job-id"] as string;
    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, parentId));
    const result = (row.progress as { result?: { fileNotes?: Record<string, unknown> } }).result;
    expect(result?.fileNotes).toEqual({
      "0": { deepEnhanceSkipped: "unavailable" },
      "1": { deepEnhanceSkipped: "unavailable" },
    });
  }, 120_000);

  it("sends an empty map when no file carries a note", async () => {
    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "a.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 80 }) },
    ]);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string))).toEqual({});
  }, 60_000);
});

// #5704: a batch child's result already carried the tool's warnings (#5699),
// but the note rebuild dropped them, so a batch of pages that refused remote
// resources looked clean. Needs WeasyPrint for the same reason the html-to-pdf
// suite does.
describe.skipIf(!hasWeasyprint)("X-File-Notes header: tool warnings (#5704)", () => {
  it("carries each page's refusal notice through the batch", async () => {
    const page = (url: string) =>
      Buffer.from(`<!doctype html><html><body><img src="${url}" alt="cover"></body></html>`);
    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "one.html",
        contentType: "text/html",
        content: page("https://example.com/one.png"),
      },
      {
        name: "file",
        filename: "two.html",
        contentType: "text/html",
        content: page("https://example.com/two.png"),
      },
      { name: "settings", content: JSON.stringify({}) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/files/html-to-pdf/batch",
      headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
      body,
    });

    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    const notes = JSON.parse(decodeURIComponent(res.headers["x-file-notes"] as string));
    expect(notes["0"].warnings).toHaveLength(1);
    expect(notes["0"].warnings[0]).toContain("https://example.com/one.png");
    expect(notes["1"].warnings).toHaveLength(1);
    expect(notes["1"].warnings[0]).toContain("https://example.com/two.png");
  }, 180_000);
});
