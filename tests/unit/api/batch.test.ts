/**
 * Unit tests for batch processing route utility logic.
 *
 * Tests filename deduplication, batch size enforcement, skip-preprocess
 * logic for metadata tools, and the file results map construction.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { SafeError, ToolInputError } from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

interface FlowTree {
  opts?: { jobId?: string };
  data?: { jobId?: string };
  children?: FlowTree[];
}

const mocks = vi.hoisted(() => ({
  assertOcrPdfPageSelection: vi.fn(),
  autoOrient: vi.fn(async (buf: Buffer, _log?: unknown) => buf),
  deleteObject: vi.fn(async () => {}),
  failBatchJob: vi.fn(async () => true),
  flowAdd: vi.fn(async () => {}),
  flowParentStored: vi.fn(async (): Promise<boolean | null> => false),
  getFirstMissingBundleForTool: vi.fn((): string | null => null),
  getToolConfig: vi.fn((_toolId?: string) => ({ settingsSchema: z.record(z.unknown()) })),
  insertValues: vi.fn((_row: Record<string, unknown>) => Promise.resolve()),
  putObject: vi.fn<(key: string, data: Buffer) => Promise<void>>(async () => {}),
  putObjectStream: vi.fn<(key: string, stream: Readable, opts?: unknown) => Promise<number>>(
    async () => 42,
  ),
  readFile: vi.fn<(...args: unknown[]) => Promise<Buffer>>(),
  recordChildOutcome: vi.fn(async () => {}),
  requireToolAccess: vi.fn(async () => ({ id: "user-1" })),
  rm: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  spoolMultipartFile: vi.fn(),
  // No default implementation: vitest 4's mockReset() restores the vi.fn()
  // implementation rather than clearing it, and the passthrough below routes
  // to the real storeValidatedOcrPdf only when no implementation is set.
  storeValidatedOcrPdf: vi.fn<(...args: unknown[]) => Promise<number>>(),
  updateJobProgress: vi.fn(),
  validateImageBuffer: vi.fn<
    (_buf: Buffer, _name: string) => Promise<{ valid: boolean; format: string }>
  >(async () => ({ valid: true, format: "png" })),
  validatePdfPath: vi.fn(async () => {}),
  waitForJob: vi.fn(async () => null),
  workspaceHeadroomBytes: vi.fn(async (): Promise<number | null> => null),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: async (...args: Parameters<typeof actual.readFile>) => {
      if (mocks.readFile.getMockImplementation()) {
        return mocks.readFile(...args);
      }
      const buf = (await actual.readFile(...args)) as Buffer;
      mocks.readFile(...args);
      return buf;
    },
    rm: (...args: Parameters<typeof actual.rm>) => {
      mocks.rm(...args);
      return actual.rm(...args);
    },
  };
});

// The limit has its own integration tests; these mocks have no jobs table.
vi.mock("../../../apps/api/src/lib/job-concurrency.js", () => ({
  JOB_CONCURRENCY_ERROR: "Too many concurrent jobs.",
  findJobConcurrencyBreach: async () => null,
  findBatchConcurrencyBreach: async () => null,
}));

// Mock DB
vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ get: () => null }),
        all: () => [],
      }),
    }),
    insert: () => ({ values: (row: Record<string, unknown>) => mocks.insertValues(row) }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
    delete: () => ({ where: () => Promise.resolve() }),
  },
  pool: {},
  closeDb: async () => {},
  schema: {
    settings: { key: {} },
    jobs: { id: {}, status: {} },
  },
}));

vi.mock("../../../apps/api/src/config.js", () => ({
  env: {
    WORKSPACE_PATH: "/tmp/test",
    SCRATCH_PATH: "",
    MAX_MEGAPIXELS: 100,
    MAX_SVG_SIZE_MB: 10,
    MAX_BATCH_SIZE: 10,
    BATCH_RATE_LIMIT_PER_MIN: 20,
    MAX_UPLOAD_SIZE_MB: 100,
    MAX_WORKSPACE_SIZE_GB: 0,
    FILE_MAX_AGE_HOURS: 24,
    CONCURRENT_JOBS: 3,
  },
}));

vi.mock("../../../apps/api/src/lib/feature-status.js", () => ({
  featureGateErrorFields: () => ({}),
  isToolInstalled: vi.fn(() => true),
  getFirstMissingBundleForTool: mocks.getFirstMissingBundleForTool,
}));

vi.mock("../../../apps/api/src/permissions.js", () => ({
  requireToolAccess: mocks.requireToolAccess,
}));

vi.mock("../../../apps/api/src/routes/tool-factory.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/routes/tool-factory.js")>();
  return {
    ...actual,
    getToolConfig: (...args: Parameters<typeof actual.getToolConfig>) =>
      mocks.getToolConfig.getMockImplementation()
        ? mocks.getToolConfig(...args)
        : actual.getToolConfig(...args),
  };
});

vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>();
  return {
    ...actual,
    deleteObject: mocks.deleteObject,
    getObjectStream: vi.fn(),
    putObject: mocks.putObject,
    putObjectStream: mocks.putObjectStream,
    workspaceHeadroomBytes: mocks.workspaceHeadroomBytes,
  };
});

vi.mock("../../../apps/api/src/modality/document-input.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/modality/document-input.js")>();
  return {
    ...actual,
    validatePdfPath: mocks.validatePdfPath,
  };
});

vi.mock("../../../apps/api/src/lib/ocr-pdf-ingress.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/lib/ocr-pdf-ingress.js")>();
  return {
    ...actual,
    assertOcrPdfPageSelection: async (
      ...args: Parameters<typeof actual.assertOcrPdfPageSelection>
    ) => {
      if (mocks.assertOcrPdfPageSelection.getMockImplementation()) {
        return mocks.assertOcrPdfPageSelection(...args);
      }
      return actual.assertOcrPdfPageSelection(...args);
    },
    spoolMultipartFile: async (...args: Parameters<typeof actual.spoolMultipartFile>) => {
      if (mocks.spoolMultipartFile.getMockImplementation()) {
        return mocks.spoolMultipartFile(...args);
      }
      const res = await actual.spoolMultipartFile(...args);
      mocks.spoolMultipartFile(...args);
      return res;
    },
    storeValidatedOcrPdf: async (...args: Parameters<typeof actual.storeValidatedOcrPdf>) => {
      if (mocks.storeValidatedOcrPdf.getMockImplementation()) {
        return mocks.storeValidatedOcrPdf(...args);
      }
      const res = await actual.storeValidatedOcrPdf(...args);
      mocks.storeValidatedOcrPdf(...args);
      return res;
    },
  };
});

vi.mock("../../../apps/api/src/lib/file-validation.js", () => ({
  validateImageBuffer: mocks.validateImageBuffer,
}));

vi.mock("../../../apps/api/src/lib/auto-orient.js", () => ({
  autoOrient: mocks.autoOrient,
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  flowParentStored: mocks.flowParentStored,
  getFlowProducer: () => ({ add: mocks.flowAdd }),
  injectTraceContext: vi.fn(),
  waitForJob: mocks.waitForJob,
}));

vi.mock("../../../apps/api/src/jobs/batch-progress.js", () => ({
  recordChildOutcome: mocks.recordChildOutcome,
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  failBatchJob: mocks.failBatchJob,
  updateJobProgress: mocks.updateJobProgress,
}));

import { logger } from "../../../apps/api/src/lib/logger.js";
import { registerBatchRoutes } from "../../../apps/api/src/routes/batch.js";
import { registerConvert } from "../../../apps/api/src/routes/tools/convert.js";
import { registerResize } from "../../../apps/api/src/routes/tools/resize.js";

// ── Batch size enforcement ─────────────────────────────────────────────

describe("batch size enforcement", () => {
  it("allows files within the limit", () => {
    const maxBatchSize = 10;
    const fileCount = 5;
    const exceeds = maxBatchSize > 0 && fileCount > maxBatchSize;
    expect(exceeds).toBe(false);
  });

  it("rejects files exceeding the limit", () => {
    const maxBatchSize = 10;
    const fileCount = 15;
    const exceeds = maxBatchSize > 0 && fileCount > maxBatchSize;
    expect(exceeds).toBe(true);
  });

  it("allows any count when limit is 0 (unlimited)", () => {
    const maxBatchSize = 0;
    const fileCount = 999;
    const exceeds = maxBatchSize > 0 && fileCount > maxBatchSize;
    expect(exceeds).toBe(false);
  });

  it("rejects when count equals limit + 1", () => {
    const maxBatchSize = 10;
    const fileCount = 11;
    const exceeds = maxBatchSize > 0 && fileCount > maxBatchSize;
    expect(exceeds).toBe(true);
  });

  it("allows when count equals limit exactly", () => {
    const maxBatchSize = 10;
    const fileCount = 10;
    const exceeds = maxBatchSize > 0 && fileCount > maxBatchSize;
    expect(exceeds).toBe(false);
  });
});

// ── Skip-preprocess logic ──────────────────────────────────────────────

describe("skip-preprocess logic for metadata tools", () => {
  it("skips preprocess for edit-metadata", () => {
    const toolId: string = "edit-metadata";
    const skipPreprocess = toolId === "edit-metadata" || toolId === "strip-metadata";
    expect(skipPreprocess).toBe(true);
  });

  it("skips preprocess for strip-metadata", () => {
    const toolId: string = "strip-metadata";
    const skipPreprocess = toolId === "edit-metadata" || toolId === "strip-metadata";
    expect(skipPreprocess).toBe(true);
  });

  it("does not skip preprocess for resize", () => {
    const toolId: string = "resize";
    const skipPreprocess = toolId === "edit-metadata" || toolId === "strip-metadata";
    expect(skipPreprocess).toBe(false);
  });

  it("does not skip preprocess for compress", () => {
    const toolId: string = "compress";
    const skipPreprocess = toolId === "edit-metadata" || toolId === "strip-metadata";
    expect(skipPreprocess).toBe(false);
  });
});

// ── Output filename suffix logic ───────────────────────────────────────

describe("batch output filename suffix", () => {
  function addToolSuffix(filename: string, processFilename: string, toolId: string): string {
    let outFilename = filename;
    if (outFilename === processFilename) {
      const dotIdx = processFilename.lastIndexOf(".");
      const ext = dotIdx > 0 ? processFilename.slice(dotIdx) : "";
      const base = ext ? processFilename.slice(0, -ext.length) : processFilename;
      outFilename = `${base}_${toolId}${ext}`;
    }
    return outFilename;
  }

  it("adds tool suffix when filename unchanged", () => {
    const result = addToolSuffix("photo.png", "photo.png", "resize");
    expect(result).toBe("photo_resize.png");
  });

  it("preserves filename when tool changed it", () => {
    const result = addToolSuffix("converted.jpg", "photo.png", "convert");
    expect(result).toBe("converted.jpg");
  });

  it("handles filenames without extension", () => {
    const result = addToolSuffix("README", "README", "compress");
    expect(result).toBe("README_compress");
  });

  it("handles filenames with multiple dots", () => {
    const result = addToolSuffix("my.photo.final.png", "my.photo.final.png", "sharpen");
    expect(result).toBe("my.photo.final_sharpen.png");
  });
});

// ── File results map construction ──────────────────────────────────────

describe("file results map (X-File-Results header)", () => {
  function getUniqueName(name: string, usedNames: Set<string>): string {
    if (!usedNames.has(name)) {
      usedNames.add(name);
      return name;
    }
    const dotIdx = name.lastIndexOf(".");
    const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
    const ext = dotIdx > 0 ? name.slice(dotIdx) : "";
    let counter = 1;
    let candidate = `${base}_${counter}${ext}`;
    while (usedNames.has(candidate)) {
      counter++;
      candidate = `${base}_${counter}${ext}`;
    }
    usedNames.add(candidate);
    return candidate;
  }

  it("builds correct map for unique filenames", () => {
    const results: ({ buffer: Buffer; filename: string } | null)[] = [
      { buffer: Buffer.from("a"), filename: "a.png" },
      { buffer: Buffer.from("b"), filename: "b.png" },
      null,
    ];

    const usedNames = new Set<string>();
    const fileResultsMap: Record<string, string> = {};

    for (let i = 0; i < results.length; i++) {
      const entry = results[i];
      if (entry) {
        const uniqueName = getUniqueName(entry.filename, usedNames);
        entry.filename = uniqueName;
        fileResultsMap[String(i)] = uniqueName;
      }
    }

    expect(fileResultsMap).toEqual({
      "0": "a.png",
      "1": "b.png",
    });
  });

  it("deduplicates conflicting filenames", () => {
    const results: ({ buffer: Buffer; filename: string } | null)[] = [
      { buffer: Buffer.from("a"), filename: "photo.png" },
      { buffer: Buffer.from("b"), filename: "photo.png" },
      { buffer: Buffer.from("c"), filename: "photo.png" },
    ];

    const usedNames = new Set<string>();
    const fileResultsMap: Record<string, string> = {};

    for (let i = 0; i < results.length; i++) {
      const entry = results[i];
      if (entry) {
        const uniqueName = getUniqueName(entry.filename, usedNames);
        entry.filename = uniqueName;
        fileResultsMap[String(i)] = uniqueName;
      }
    }

    expect(fileResultsMap).toEqual({
      "0": "photo.png",
      "1": "photo_1.png",
      "2": "photo_2.png",
    });
  });

  it("skips null entries (failed files)", () => {
    const results: ({ buffer: Buffer; filename: string } | null)[] = [
      null,
      { buffer: Buffer.from("b"), filename: "ok.jpg" },
      null,
    ];

    const usedNames = new Set<string>();
    const fileResultsMap: Record<string, string> = {};

    for (let i = 0; i < results.length; i++) {
      const entry = results[i];
      if (entry) {
        const uniqueName = getUniqueName(entry.filename, usedNames);
        entry.filename = uniqueName;
        fileResultsMap[String(i)] = uniqueName;
      }
    }

    expect(fileResultsMap).toEqual({ "1": "ok.jpg" });
  });

  it("returns empty map when all files failed", () => {
    const results: null[] = [null, null, null];
    const _usedNames = new Set<string>();
    const fileResultsMap: Record<string, string> = {};

    for (let i = 0; i < results.length; i++) {
      const entry = results[i];
      if (entry) {
        fileResultsMap[String(i)] = "never";
      }
    }

    expect(fileResultsMap).toEqual({});
  });
});

// ── Progress state transitions ─────────────────────────────────────────

describe("batch progress status determination", () => {
  it("status is 'failed' when all files fail", () => {
    const totalFiles: number = 3;
    const failedFiles: number = 3;
    const status = failedFiles === totalFiles ? "failed" : "completed";
    expect(status).toBe("failed");
  });

  it("status is 'completed' when some files succeed", () => {
    const totalFiles: number = 3;
    const failedFiles: number = 1;
    const status = failedFiles === totalFiles ? "failed" : "completed";
    expect(status).toBe("completed");
  });

  it("status is 'completed' when no files fail", () => {
    const totalFiles: number = 5;
    const failedFiles: number = 0;
    const status = failedFiles === totalFiles ? "failed" : "completed";
    expect(status).toBe("completed");
  });
});

// ── Spooled batch ingress (#1239) ──────────────────────────────────────

describe("batch route spooled multipart ingress (#1239)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.spoolMultipartFile.mockReset();
    mocks.assertOcrPdfPageSelection.mockReset();
    mocks.assertOcrPdfPageSelection.mockResolvedValue(undefined);
    mocks.storeValidatedOcrPdf.mockReset();
    mocks.storeValidatedOcrPdf.mockImplementation(async () => 42);
    mocks.putObjectStream.mockReset();
    mocks.putObjectStream.mockResolvedValue(42);
    mocks.validatePdfPath.mockReset();
    mocks.validatePdfPath.mockResolvedValue(undefined);
    mocks.deleteObject.mockReset();
    mocks.deleteObject.mockResolvedValue(undefined);
    mocks.readFile.mockReset();
    mocks.waitForJob.mockResolvedValue(null);
    mocks.validateImageBuffer.mockResolvedValue({ valid: true, format: "png" });
    mocks.autoOrient.mockImplementation(async (buf: Buffer) => buf);
    mocks.failBatchJob.mockResolvedValue(true);
  });

  // The parent id is server-generated, so tests read it back from the
  // batch row the route inserted (the latest one when a test runs twice).
  function lastBatchParentId(): string {
    const parent = mocks.insertValues.mock.calls
      .map((call) => call[0])
      .filter((row) => row.type === "batch")
      .at(-1);
    return String(parent?.id);
  }

  async function invokeBatchRoute(opts: {
    section: string;
    toolId: string;
    headers?: Record<string, string>;
    log?: { error: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
    parts: Array<
      | { type: "file"; filename: string; content: Buffer }
      | { type: "field"; fieldname: string; value: string }
    >;
  }) {
    let handler: ((req: unknown, rep: unknown) => Promise<unknown>) | undefined;
    await registerBatchRoutes({
      post: vi.fn((_url, _opts, fn) => {
        handler = fn;
      }),
    } as never);

    const request = {
      params: { section: opts.section, toolId: opts.toolId },
      headers: opts.headers ?? {},
      log: opts.log ?? { error: vi.fn(), warn: vi.fn() },
      raw: {
        aborted: false,
        socket: { setTimeout: vi.fn() },
        once: vi.fn(),
        removeListener: vi.fn(),
      },
      parts: async function* () {
        for (const p of opts.parts) {
          if (p.type === "file") {
            yield {
              type: "file" as const,
              fieldname: "file",
              filename: p.filename,
              file: Readable.from([p.content]),
            };
          } else {
            yield p;
          }
        }
      },
    };
    const reply = {
      statusCode: 200,
      raw: { destroyed: false, writableFinished: false, once: vi.fn() },
      payload: undefined as unknown,
      log: request.log,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: unknown) {
        this.payload = payload;
        return payload;
      },
    };

    await handler?.(request, reply);
    return reply;
  }

  it("spools non-OCR file parts to scratch and reads + removes each spooled file one at a time", async () => {
    const events: string[] = [];
    const uploadedPayloads: string[] = [];
    const spooledPaths: string[] = [];

    mocks.validateImageBuffer.mockImplementation(async (buf: Buffer, name: string) => {
      events.push(`validate:${name}:${buf.toString()}`);
      // By the time validation runs for file i, its spooled file has already been unlinked
      expect(existsSync(spooledPaths[spooledPaths.length - 1] ?? "")).toBe(false);
      return { valid: true, format: "png" };
    });
    mocks.putObject.mockImplementation(async (key: string, data: Buffer) => {
      events.push(`put:${key.split("/").pop()}`);
      uploadedPayloads.push(data.toString());
    });

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("first-content") },
        { type: "file", filename: "second.png", content: Buffer.from("second-content") },
        { type: "field", fieldname: "settings", value: "{}" },
        { type: "field", fieldname: "clientJobId", value: "batch-spool-job" },
      ],
    });

    for (const call of mocks.readFile.mock.calls) {
      spooledPaths.push(String(call[0]));
    }

    expect(reply.statusCode).toBe(202);
    expect(mocks.spoolMultipartFile).toHaveBeenCalledTimes(2);
    expect(mocks.readFile).toHaveBeenCalledTimes(2);
    expect(uploadedPayloads).toEqual(["first-content", "second-content"]);
    expect(events).toEqual([
      "validate:first.png:first-content",
      "put:first.png",
      "validate:second.png:second-content",
      "put:second.png",
    ]);
    for (const p of spooledPaths) {
      expect(existsSync(p)).toBe(false);
    }
  });

  // The size is what lets the storage layer sweep expired results before the
  // route refuses: without it a full workspace answered 503 until the next
  // interval sweep, though the per-write check would have made room (#5926).
  it("asks for headroom with the upload's Content-Length, and refuses only on what comes back", async () => {
    mocks.workspaceHeadroomBytes.mockResolvedValueOnce(4096);
    const fits = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      headers: { "content-length": "4096" },
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("first-content") },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });
    expect(mocks.workspaceHeadroomBytes).toHaveBeenLastCalledWith(4096);
    expect(fits.statusCode).toBe(202);

    mocks.workspaceHeadroomBytes.mockResolvedValueOnce(4095);
    const tooBig = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      headers: { "content-length": "4096" },
      parts: [{ type: "file", filename: "first.png", content: Buffer.from("first-content") }],
    });
    expect(tooBig.statusCode).toBe(503);
    expect(tooBig.payload).toMatchObject({ code: "workspace-cap" });
    expect(mocks.putObject).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-finite number in batch settings with a 400 (#6265)", async () => {
    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("first-content") },
        { type: "field", fieldname: "settings", value: '{"nested":{"x":1e999}}' },
      ],
    });

    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toEqual({
      error: "Invalid settings",
      details: "nested.x: Number must be finite",
    });
  });

  // The batch parent id names everything GET /api/v1/download serves without
  // auth (the ZIP and every child output), so a client-chosen clientJobId must
  // never become it. The client id only gets an alias row for SSE and cancel.
  it("keys a batch's storage and download id by a server id, never the clientJobId", async () => {
    const clientJobId = "guessable-batch-1";
    const uploadedKeys: string[] = [];
    mocks.putObject.mockImplementation(async (key: string) => {
      uploadedKeys.push(key);
    });

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("first-content") },
        { type: "file", filename: "second.png", content: Buffer.from("second-content") },
        { type: "field", fieldname: "settings", value: "{}" },
        { type: "field", fieldname: "clientJobId", value: clientJobId },
      ],
    });

    expect(reply.statusCode).toBe(202);
    // The client keeps correlating by its own id.
    expect(reply.payload).toEqual({
      jobId: clientJobId,
      async: true,
      statusUrl: `/api/v1/jobs/${clientJobId}`,
      progressUrl: `/api/v1/jobs/${clientJobId}/progress`,
    });

    const rows = mocks.insertValues.mock.calls.map((call) => call[0]);
    const parent = rows.find((row) => row.type === "batch");
    expect(parent?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(parent?.id).not.toContain(clientJobId);
    expect(rows.find((row) => row.id === clientJobId)).toMatchObject({
      type: "batch-alias",
      status: "completed",
      settings: { batchJobId: parent?.id, batchToolId: "compress" },
    });

    const children = rows.filter((row) => row.type === "batch-child");
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(String(child.id).startsWith(`${parent?.id}-f`)).toBe(true);
    }

    const tree = (mocks.flowAdd.mock.calls as unknown as Array<[FlowTree]>)[0]?.[0];
    expect(tree?.opts?.jobId).toBe(parent?.id);
    expect(tree?.data?.jobId).toBe(parent?.id);
    expect(uploadedKeys).toHaveLength(2);
    for (const key of [...uploadedKeys, ...(tree?.children ?? []).map((c) => c.opts?.jobId)]) {
      expect(String(key)).not.toContain(clientJobId);
    }
  });

  it("removes the spooled scratch file before validating or uploading the buffer", async () => {
    const events: string[] = [];
    mocks.spoolMultipartFile.mockImplementation(async (_part, scratchDir, index) => ({
      path: `${scratchDir}/${index}-scan.png`,
      filename: `scan-${index}.png`,
      size: 64,
    }));
    mocks.readFile.mockImplementation(async (path: unknown) => {
      events.push(`read:${String(path).split("/").pop()}`);
      return Buffer.from("fake-png-bytes");
    });
    mocks.rm.mockImplementation(async (path: unknown) => {
      const name = String(path).split("/").pop() ?? "";
      if (name.endsWith("-scan.png")) events.push(`rm:${name}`);
    });
    mocks.validateImageBuffer.mockImplementation(async () => {
      events.push("validate");
      return { valid: true, format: "png" };
    });

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "scan.png", content: Buffer.from("scan-content") },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(events).toEqual(["read:0-scan.png", "rm:0-scan.png", "validate"]);
  });

  it("streams a spooled file over readFile's 2 GiB limit instead of failing ERR_FS_FILE_TOO_LARGE (#4660)", async () => {
    const {
      mkdtemp,
      writeFile,
      rm: rmReal,
    } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(resolve(tmpdir(), "batch-large-"));
    try {
      // The bytes stay small; the spooled size is what decides the read path.
      const spooled = resolve(dir, "0-big.mp4");
      await writeFile(spooled, Buffer.from("large-video-bytes"));
      mocks.spoolMultipartFile.mockImplementation(async () => ({
        path: spooled,
        filename: "big.mp4",
        size: 3 * 1024 ** 3,
      }));
      mocks.readFile.mockImplementation(async () => {
        throw Object.assign(new RangeError("File size (3221225472) is greater than 2 GiB"), {
          code: "ERR_FS_FILE_TOO_LARGE",
        });
      });
      const uploaded: string[] = [];
      mocks.putObject.mockImplementation(async (_key: string, data: Buffer) => {
        uploaded.push(data.toString());
      });
      const inputHandler = await import("../../../apps/api/src/modality/input-handler.js");
      const prepareSpy = vi.spyOn(inputHandler, "inputHandlerForInput").mockReturnValue({
        prepare: vi.fn(async (buffer: Buffer, filename: string) => ({ buffer, filename })),
      } as never);
      try {
        const reply = await invokeBatchRoute({
          section: "video",
          toolId: "webm-to-mp4",
          parts: [
            { type: "file", filename: "big.mp4", content: Buffer.from("x") },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });

        expect(reply.statusCode).toBe(202);
        expect(mocks.readFile).not.toHaveBeenCalled();
        expect(uploaded).toEqual(["large-video-bytes"]);
      } finally {
        prepareSpy.mockRestore();
      }
    } finally {
      await rmReal(dir, { recursive: true, force: true });
    }
  });

  it("validates each upload by the tool's inputKinds, not its modality (#5165)", async () => {
    // convert-subtitles is a video-modality tool whose only input kind is
    // subtitle. The video handler would ffprobe the .srt and reject it.
    mocks.getToolConfig.mockImplementation(() => ({
      settingsSchema: z.record(z.unknown()),
      inputKinds: ["subtitle"],
    }));
    const srt = Buffer.from("1\n00:00:00,000 --> 00:00:01,000\nHello\n");
    try {
      const reply = await invokeBatchRoute({
        section: "video",
        toolId: "convert-subtitles",
        parts: [
          { type: "file", filename: "a.srt", content: srt },
          { type: "file", filename: "b.srt", content: srt },
          { type: "field", fieldname: "settings", value: '{"format":"vtt"}' },
        ],
      });

      expect(reply.statusCode).toBe(202);
      expect(mocks.recordChildOutcome).not.toHaveBeenCalled();
      expect(mocks.flowAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            totalFiles: 2,
            settings: expect.objectContaining({ flowChildCount: 2, fileIndexMap: [0, 1] }),
          }),
        }),
      );
    } finally {
      mocks.getToolConfig.mockImplementation(() => ({ settingsSchema: z.record(z.unknown()) }));
    }
  });

  it("removes empty spooled files without calling readFile and preserves slot alignment", async () => {
    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "empty.png", content: Buffer.alloc(0) },
        { type: "file", filename: "real.png", content: Buffer.from("real-png") },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(mocks.spoolMultipartFile).toHaveBeenCalledTimes(2);
    expect(mocks.readFile).toHaveBeenCalledTimes(1);
    expect(String(mocks.readFile.mock.calls[0]?.[0])).toMatch(/\/1-real\.png$/);
    expect(mocks.recordChildOutcome).toHaveBeenCalledWith(
      expect.any(String),
      2,
      "empty.png",
      "File is empty",
    );
    expect(mocks.flowAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          totalFiles: 2,
          settings: expect.objectContaining({
            flowChildCount: 1,
            fileIndexMap: [1],
            preFailureFaults: [{ originalIndex: 0, filename: "empty.png", error: "File is empty" }],
          }),
        }),
      }),
    );
  });

  it("keeps ocr-pdf batches on storeValidatedOcrPdf without reading the PDF into a Buffer", async () => {
    const log = { error: vi.fn(), warn: vi.fn() };
    const reply = await invokeBatchRoute({
      section: "pdf",
      toolId: "ocr-pdf",
      log,
      parts: [
        { type: "file", filename: "scan.pdf", content: Buffer.from("%PDF-1.4 fake") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1"}' },
        { type: "field", fieldname: "clientJobId", value: "ocr-pdf-batch-job" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(mocks.spoolMultipartFile).toHaveBeenCalledTimes(1);
    expect(mocks.storeValidatedOcrPdf).toHaveBeenCalledTimes(1);
    // The qpdf-timeout skip must join to the request, not the process logger (#1621).
    expect(mocks.storeValidatedOcrPdf.mock.calls[0]?.[2]).toMatchObject({ log });
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("passes the request logger into autoOrient for image batches (#1621)", async () => {
    const log = { error: vi.fn(), warn: vi.fn() };
    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "resize",
      log,
      parts: [
        { type: "file", filename: "photo.png", content: Buffer.from("png-bytes") },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(mocks.autoOrient).toHaveBeenCalled();
    expect(mocks.autoOrient.mock.calls[0]?.[1]).toBe(log);
  });

  it("passes the request logger into a document prepare for document batches (#1621)", async () => {
    const inputHandler = await import("../../../apps/api/src/modality/input-handler.js");
    const prepare = vi.fn(async (buffer: Buffer, filename: string, _opts?: unknown) => ({
      buffer,
      filename,
    }));
    const prepareSpy = vi
      .spyOn(inputHandler, "inputHandlerForInput")
      .mockReturnValue({ prepare } as never);
    const log = { error: vi.fn(), warn: vi.fn() };
    try {
      const reply = await invokeBatchRoute({
        section: "pdf",
        toolId: "rotate-pdf",
        log,
        parts: [
          { type: "file", filename: "doc.pdf", content: Buffer.from("%PDF-1.4 fake") },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      });

      expect(reply.statusCode).toBe(202);
      expect(prepare).toHaveBeenCalled();
      expect(prepare.mock.calls[0]?.[2]).toMatchObject({ log });
    } finally {
      prepareSpy.mockRestore();
    }
  });

  it("records a pre-failure instead of queueing when the OCR page selection is over the cap (#5519)", async () => {
    mocks.assertOcrPdfPageSelection.mockRejectedValueOnce(
      new ToolInputError("Too many pages for OCR (max 50), selection has 51", {
        code: "TOO_MANY_PAGES",
      }),
    );

    const reply = await invokeBatchRoute({
      section: "pdf",
      toolId: "ocr-pdf",
      parts: [
        { type: "file", filename: "big.pdf", content: Buffer.from("%PDF-1.4 fake") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1-51"}' },
      ],
    });

    expect(reply.statusCode).toBe(422);
    expect(reply.payload).toMatchObject({
      errors: [
        expect.objectContaining({
          filename: "big.pdf",
          error: "Too many pages for OCR (max 50), selection has 51",
          code: "TOO_MANY_PAGES",
        }),
      ],
    });
    expect(mocks.assertOcrPdfPageSelection).toHaveBeenCalledWith(
      expect.any(String),
      "1-51",
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(mocks.storeValidatedOcrPdf).not.toHaveBeenCalled();
    const childInserts = mocks.insertValues.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .filter((row) => row.type === "batch-child");
    expect(childInserts).toHaveLength(0);
    expect(mocks.flowAdd).not.toHaveBeenCalled();
    expect(mocks.failBatchJob).toHaveBeenCalledWith(
      expect.objectContaining({
        errors: [
          expect.objectContaining({
            filename: "big.pdf",
            error: "Too many pages for OCR (max 50), selection has 51",
            code: "TOO_MANY_PAGES",
          }),
        ],
      }),
    );
  });

  it("queues the valid files and records the over-cap file as a pre-failure (#5519)", async () => {
    mocks.assertOcrPdfPageSelection.mockRejectedValueOnce(
      new ToolInputError("Too many pages for OCR (max 50), selection has 51", {
        code: "TOO_MANY_PAGES",
      }),
    );

    const reply = await invokeBatchRoute({
      section: "pdf",
      toolId: "ocr-pdf",
      parts: [
        { type: "file", filename: "big.pdf", content: Buffer.from("%PDF-1.4 fake") },
        { type: "file", filename: "ok.pdf", content: Buffer.from("%PDF-1.4 fake") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1-51"}' },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(mocks.storeValidatedOcrPdf).toHaveBeenCalledTimes(1);
    expect(mocks.flowAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          settings: expect.objectContaining({
            flowChildCount: 1,
            fileIndexMap: [1],
            preFailureFaults: [
              expect.objectContaining({
                originalIndex: 0,
                filename: "big.pdf",
                error: "Too many pages for OCR (max 50), selection has 51",
                statusCode: 400,
                code: "TOO_MANY_PAGES",
              }),
            ],
          }),
        }),
      }),
    );
  });

  it("calls deleteObject once for the failed upload and once for earlier committed uploads when storeValidatedOcrPdf fails after beforeStore (#2911)", async () => {
    mocks.storeValidatedOcrPdf.mockReset();
    const storeErr = new Error("S3 stream failed");
    const deleteErr = Object.assign(new Error("Access Denied"), { name: "AccessDenied" });
    const pdfBytes = Buffer.from("%PDF-1.4 fake");
    mocks.putObjectStream
      .mockImplementationOnce(async (_key: string, stream: Readable) => {
        stream.destroy();
        return pdfBytes.length;
      })
      .mockImplementationOnce(async (_key: string, stream: Readable) => {
        stream.destroy();
        throw storeErr;
      });
    mocks.deleteObject.mockRejectedValue(deleteErr);
    const log = { error: vi.fn(), warn: vi.fn() };
    // The store now forwards the request logger, so both cleanup warns land on
    // it instead of the process logger (#1621).
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});

    try {
      await expect(
        invokeBatchRoute({
          section: "pdf",
          toolId: "ocr-pdf",
          log,
          parts: [
            { type: "file", filename: "first.pdf", content: pdfBytes },
            { type: "file", filename: "second.pdf", content: pdfBytes },
            { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1"}' },
            { type: "field", fieldname: "clientJobId", value: "ocr-pdf-batch-2911" },
          ],
        }),
      ).rejects.toBe(storeErr);

      expect(mocks.deleteObject.mock.calls).toEqual([
        [`uploads/${lastBatchParentId()}-f1/second.pdf`],
        [`uploads/${lastBatchParentId()}-f0/first.pdf`],
      ]);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(2);
      expect(log.warn).toHaveBeenCalledWith(
        { err: deleteErr, key: `uploads/${lastBatchParentId()}-f1/second.pdf` },
        "Failed to delete failed OCR PDF upload",
      );
      expect(log.warn).toHaveBeenCalledWith(
        { err: deleteErr, key: `uploads/${lastBatchParentId()}-f0/first.pdf` },
        "batch ingress cleanup failed",
      );

      // Post-write size mismatch inside storeValidatedOcrPdf also cleans up only once
      mocks.deleteObject.mockClear();
      warnSpy.mockClear();
      log.warn.mockClear();
      mocks.putObjectStream.mockImplementationOnce(async (_key: string, stream: Readable) => {
        stream.destroy();
        return pdfBytes.length - 1;
      });

      await expect(
        invokeBatchRoute({
          section: "pdf",
          toolId: "ocr-pdf",
          log,
          parts: [
            { type: "file", filename: "mismatch.pdf", content: pdfBytes },
            { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1"}' },
            { type: "field", fieldname: "clientJobId", value: "ocr-pdf-batch-2911-size" },
          ],
        }),
      ).rejects.toThrow(
        `OCR PDF scratch file changed size (${pdfBytes.length} to ${pdfBytes.length - 1} bytes)`,
      );

      expect(mocks.deleteObject.mock.calls).toEqual([
        [`uploads/${lastBatchParentId()}-f0/mismatch.pdf`],
      ]);
      expect(warnSpy).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        { err: deleteErr, key: `uploads/${lastBatchParentId()}-f0/mismatch.pdf` },
        "Failed to delete failed OCR PDF upload",
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("cleans up the spooled file, settles the staged batch, and deletes earlier uploads if readFile fails mid-batch", async () => {
    let callCount = 0;
    mocks.readFile.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return Buffer.from("first-ok");
      throw new Error("EIO: i/o error reading scratch file");
    });

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "compress",
        parts: [
          { type: "file", filename: "first.png", content: Buffer.from("first-ok") },
          { type: "file", filename: "second.png", content: Buffer.from("second-fail") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "mid-batch-read-fail" },
        ],
      }),
    ).rejects.toThrow("EIO: i/o error reading scratch file");

    expect(mocks.failBatchJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: lastBatchParentId(),
        totalFiles: 2,
        failedFiles: 2,
      }),
    );
    expect(mocks.deleteObject).toHaveBeenCalledWith(`uploads/${lastBatchParentId()}-f0/first.png`);

    // V8 allocation RangeError when reading the spooled scratch file converts to DecoderOutOfMemoryError (#3946)
    mocks.failBatchJob.mockClear();
    mocks.deleteObject.mockClear();
    const { DecoderOutOfMemoryError } = await import(
      "../../../apps/api/src/lib/format-decoders.js"
    );
    const v8Oom = new RangeError("Array buffer allocation failed");
    const oomMessage =
      "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";
    let oomCallCount = 0;
    mocks.readFile.mockImplementation(async () => {
      oomCallCount++;
      if (oomCallCount === 1) return Buffer.from("first-ok");
      throw v8Oom;
    });

    const caughtOom = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("first-ok") },
        { type: "file", filename: "second.png", content: Buffer.from("second-oom") },
        { type: "field", fieldname: "settings", value: "{}" },
        { type: "field", fieldname: "clientJobId", value: "mid-batch-read-oom" },
      ],
    }).catch((err: unknown) => err);

    expect(caughtOom).toBeInstanceOf(DecoderOutOfMemoryError);
    expect(caughtOom).toMatchObject({
      statusCode: 503,
      code: "ENGINE_UNAVAILABLE",
      message: oomMessage,
      cause: v8Oom,
    });
    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 2,
      completedFiles: 2,
      failedFiles: 2,
      errors: [{ filename: "", error: oomMessage }],
      message: oomMessage,
      code: "ENGINE_UNAVAILABLE",
    });
    expect(mocks.deleteObject).toHaveBeenCalledWith(`uploads/${lastBatchParentId()}-f0/first.png`);
  });

  it("answers 413 with the OCR aggregate safety limit message when spooled OCR parts cross the aggregate cap", async () => {
    // Simulate a prior file having consumed all but 64 bytes of the 512 MB aggregate cap
    mocks.spoolMultipartFile
      .mockResolvedValueOnce({
        path: "/tmp/scratch/0-first.png",
        filename: "first.png",
        size: 512 * 1024 * 1024 - 64,
      })
      .mockImplementationOnce(async (_part, _scratchDir, _index, opts) => {
        throw Object.assign(
          new Error(`Object exceeds the maximum allowed size (${opts?.maxBytes} bytes)`),
          {
            statusCode: 413,
            limitBytes: opts?.maxBytes,
          },
        );
      });

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "ocr",
      parts: [
        { type: "file", filename: "first.png", content: Buffer.from("a") },
        { type: "file", filename: "second.png", content: Buffer.from("b") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast"}' },
      ],
    });

    expect(reply.statusCode).toBe(413);
    expect(reply.payload).toEqual({
      error: "OCR batch input exceeds the 512 MB aggregate safety limit",
    });
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("answers 413 with the per-file upload limit when a single OCR or non-OCR file exceeds fileMaxBytes", async () => {
    mocks.spoolMultipartFile.mockImplementation(async (_part, _scratchDir, _index, opts) => {
      throw Object.assign(
        new Error(`Object exceeds the maximum allowed size (${opts?.maxBytes} bytes)`),
        {
          statusCode: 413,
          limitBytes: opts?.maxBytes,
        },
      );
    });

    const ocrReply = await invokeBatchRoute({
      section: "image",
      toolId: "ocr",
      parts: [
        { type: "file", filename: "huge.png", content: Buffer.from("a") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast"}' },
      ],
    });
    expect(ocrReply.statusCode).toBe(413);
    expect(ocrReply.payload).toEqual({
      error: "File exceeds the 100 MB upload limit",
      details: { maxUploadSizeMb: 100 },
    });

    const compressReply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "huge.png", content: Buffer.from("a") },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });
    expect(compressReply.statusCode).toBe(413);
    expect(compressReply.payload).toEqual({
      error: "File exceeds the 100 MB upload limit",
      details: { maxUploadSizeMb: 100 },
    });
  });

  it("logs a warning when failBatchJob matches no live row on all-prefail or mid-batch fault (#1555)", async () => {
    mocks.failBatchJob.mockResolvedValue(false);

    const allEmptyReply = await invokeBatchRoute({
      section: "image",
      toolId: "compress",
      parts: [
        { type: "file", filename: "empty.png", content: Buffer.alloc(0) },
        { type: "field", fieldname: "settings", value: "{}" },
        { type: "field", fieldname: "clientJobId", value: "batch-unapplied-prefail" },
      ],
    });
    expect(allEmptyReply.statusCode).toBe(422);
    expect(allEmptyReply.log.warn).toHaveBeenCalledWith(
      { jobId: lastBatchParentId() },
      expect.stringContaining("no terminal frame announced"),
    );

    let callCount = 0;
    mocks.readFile.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) return Buffer.from("first-ok");
      throw new Error("EIO: i/o error reading scratch file");
    });

    const faultLog = { error: vi.fn(), warn: vi.fn() };
    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "compress",
        log: faultLog,
        parts: [
          { type: "file", filename: "first.png", content: Buffer.from("first-ok") },
          { type: "file", filename: "second.png", content: Buffer.from("second-fail") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-unapplied-fault" },
        ],
      }),
    ).rejects.toThrow("EIO: i/o error reading scratch file");
    expect(faultLog.warn).toHaveBeenCalledWith(
      { jobId: lastBatchParentId() },
      expect.stringContaining("no terminal frame announced"),
    );
  });

  it.each([
    [
      "503 storage fault",
      Object.assign(new Error("The server's storage is full."), {
        statusCode: 503,
        code: "storage-full",
      }),
    ],
    ["500 server fault", Object.assign(new Error("storage exploded"), { statusCode: 500 })],
  ])(
    "rethrows a %s from spoolMultipartFile instead of answering locally (#1642)",
    async (_label, fault) => {
      mocks.spoolMultipartFile.mockRejectedValueOnce(fault);

      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "compress",
          parts: [{ type: "file", filename: "first.png", content: Buffer.from("a") }],
        }),
      ).rejects.toBe(fault);
    },
  );

  it.each([
    [
      "Error instance",
      Object.assign(new Error("Unexpected end of form at /tmp/snapotter-scratch/secret/0-a.png"), {
        statusCode: 400,
      }),
    ],
    ["non-Error value", "Unexpected end of form at /tmp/snapotter-scratch/secret/0-a.png"],
  ])(
    "strips internal paths from details on a 400 multipart parse failure (%s) (#1642)",
    async (_label, thrown) => {
      mocks.spoolMultipartFile.mockRejectedValueOnce(thrown);

      const reply = await invokeBatchRoute({
        section: "image",
        toolId: "compress",
        parts: [{ type: "file", filename: "first.png", content: Buffer.from("a") }],
      });

      expect(reply.statusCode).toBe(400);
      expect(reply.payload).toEqual({
        error: "Failed to parse multipart request",
        details: "Unexpected end of form at [internal]",
      });
    },
  );

  it("decompresses .svgz, sanitizes SVG, and skips autoOrient on image batch uploads (#3083)", async () => {
    const uploadedPayloads: string[] = [];
    mocks.validateImageBuffer.mockResolvedValue({ valid: true, format: "svg" });
    mocks.putObject.mockImplementation(async (_key: string, data: Buffer) => {
      uploadedPayloads.push(data.toString("utf-8"));
    });

    const rawSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><script>alert(1)</script><rect width="100" height="100" fill="red"/></svg>',
      "utf-8",
    );
    const svgz = gzipSync(rawSvg);

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "resize",
      parts: [
        { type: "file", filename: "dirty.svg", content: rawSvg },
        { type: "file", filename: "compressed.svgz", content: svgz },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(uploadedPayloads).toHaveLength(2);
    // Stored as the child-rendered PNG, never as SVG text (#5153).
    for (const stored of uploadedPayloads) {
      expect(stored.slice(1, 4)).toBe("PNG");
      expect(stored).not.toContain("<script");
      expect(stored).not.toContain("alert(1)");
    }
    expect(mocks.autoOrient).not.toHaveBeenCalled();

    uploadedPayloads.length = 0;
    const metaReply = await invokeBatchRoute({
      section: "image",
      toolId: "strip-metadata",
      parts: [
        { type: "file", filename: "meta.svgz", content: svgz },
        { type: "field", fieldname: "settings", value: "{}" },
      ],
    });
    expect(metaReply.statusCode).toBe(202);
    expect(uploadedPayloads).toHaveLength(1);
    expect(uploadedPayloads[0].slice(1, 4)).toBe("PNG");
    expect(uploadedPayloads[0]).not.toContain("<script");
    expect(mocks.autoOrient).not.toHaveBeenCalled();
  });

  it("keeps sanitized SVG source for optimize-svg batch uploads (keepSvgVector)", async () => {
    const uploadedPayloads: string[] = [];
    mocks.validateImageBuffer.mockResolvedValue({ valid: true, format: "svg" });
    mocks.putObject.mockImplementation(async (_key: string, data: Buffer) => {
      uploadedPayloads.push(data.toString("utf-8"));
    });
    mocks.getToolConfig.mockImplementation(() => ({
      settingsSchema: z.record(z.unknown()),
      keepSvgVector: true,
    }));

    try {
      const reply = await invokeBatchRoute({
        section: "image",
        toolId: "optimize-svg",
        parts: [
          {
            type: "file",
            filename: "a.svg",
            content: Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>',
              "utf-8",
            ),
          },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      });

      expect(reply.statusCode).toBe(202);
      expect(uploadedPayloads).toHaveLength(1);
      expect(uploadedPayloads[0]).toContain("<svg");
      expect(uploadedPayloads[0]).not.toContain("<script");
    } finally {
      mocks.getToolConfig.mockImplementation((_toolId?: string) => ({
        settingsSchema: z.record(z.unknown()),
      }));
    }
  });

  it("skips the 1x1 pixel probe, sanitizes disguised SVGs (.tga / .dng), and skips autoOrient on /batch (#3749)", async () => {
    const sharpMod = (await import("sharp")).default;
    const formatDecoders = await import("../../../apps/api/src/lib/format-decoders.js");
    const uploadedPayloads: string[] = [];
    mocks.validateImageBuffer.mockImplementation(async (_buf: Buffer, name: string) => ({
      valid: true,
      format: name.endsWith(".dng") ? "raw" : "tga",
    }));
    mocks.putObject.mockImplementation(async (_key: string, data: Buffer | string) => {
      uploadedPayloads.push(Buffer.isBuffer(data) ? data.toString("utf-8") : data);
    });

    const decodeSpy = vi
      .spyOn(formatDecoders, "decodeToSharpCompat")
      .mockRejectedValue(new Error("CLI decode failed"));
    const resizeSpy = vi.spyOn(sharpMod.prototype, "resize");
    try {
      const commentPaddedDirtySvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><script>alert(1)</script><feImage href="http://169.254.169.254/latest/meta-data/"/><rect width="25" height="25" fill="red"/></svg>`,
        "utf-8",
      );
      const commentPaddedOverCapSvg = Buffer.from(
        `<!-- ${"x".repeat(4500)} --><svg xmlns="http://www.w3.org/2000/svg" width="25" height="25">${"<rect/>".repeat(5001)}</svg>`,
        "utf-8",
      );

      const reply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "padded.tga", content: commentPaddedDirtySvg },
          { type: "file", filename: "padded.dng", content: commentPaddedOverCapSvg },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-disguised-svg" },
        ],
      });

      expect(reply.statusCode).toBe(202);
      expect(resizeSpy).not.toHaveBeenCalled();
      expect(mocks.autoOrient).not.toHaveBeenCalled();
      expect(uploadedPayloads).toHaveLength(1);
      expect(uploadedPayloads[0].slice(1, 4)).toBe("PNG");
      expect(uploadedPayloads[0]).not.toContain("<script");
      expect(uploadedPayloads[0]).not.toContain("169.254.169.254");
      expect(mocks.recordChildOutcome).toHaveBeenCalledWith(
        lastBatchParentId(),
        2,
        "padded.dng",
        "SVG exceeds maximum element count of 5000",
      );
    } finally {
      resizeSpy.mockRestore();
      decodeSpy.mockRestore();
    }
  });

  it("records a preFailure and continues the batch when decompressSvgz or sanitizeSvg rejects (#3083)", async () => {
    const uploadedKeys: string[] = [];
    mocks.validateImageBuffer.mockImplementation(async (_buf: Buffer, name: string) => ({
      valid: true,
      format: name.endsWith(".png") ? "png" : "svg",
    }));
    mocks.putObject.mockImplementation(async (key: string) => {
      uploadedKeys.push(key);
    });

    const notSvgSvgz = gzipSync(Buffer.from("not an svg document", "utf-8"));
    const overElementSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg">${"<rect/>".repeat(5001)}</svg>`,
      "utf-8",
    );

    const reply = await invokeBatchRoute({
      section: "image",
      toolId: "resize",
      parts: [
        { type: "file", filename: "bad.svgz", content: notSvgSvgz },
        { type: "file", filename: "too-many.svg", content: overElementSvg },
        { type: "file", filename: "good.png", content: Buffer.from("good-png") },
        { type: "field", fieldname: "settings", value: "{}" },
        { type: "field", fieldname: "clientJobId", value: "batch-svg-prefail" },
      ],
    });

    expect(reply.statusCode).toBe(202);
    expect(uploadedKeys).toEqual([`uploads/${lastBatchParentId()}-f0/good.png`]);
    expect(mocks.recordChildOutcome).toHaveBeenCalledWith(
      lastBatchParentId(),
      3,
      "bad.svgz",
      "SVGZ file does not contain valid SVG content after decompression",
    );
    expect(mocks.recordChildOutcome).toHaveBeenCalledWith(
      lastBatchParentId(),
      3,
      "too-many.svg",
      "SVG exceeds maximum element count of 5000",
    );
    expect(mocks.autoOrient).toHaveBeenCalledTimes(1);
    expect(mocks.flowAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          settings: expect.objectContaining({
            flowChildCount: 1,
            fileIndexMap: [2],
            preFailureFaults: [
              {
                originalIndex: 0,
                filename: "bad.svgz",
                error: "SVGZ file does not contain valid SVG content after decompression",
              },
              {
                originalIndex: 1,
                filename: "too-many.svg",
                error: "SVG exceeds maximum element count of 5000",
                code: "SVG_TOO_LARGE",
              },
            ],
          }),
        }),
      }),
    );
  });

  it("rethrows unexpected faults from decompressSvgz or sanitizeSvg and settles failBatchJob instead of recording a preFailure (#3580)", async () => {
    const svgSanitize = await import("../../../apps/api/src/lib/svg-sanitize.js");
    mocks.validateImageBuffer.mockResolvedValue({ valid: true, format: "svg" });

    const sanitizeFault = new TypeError("unexpected sanitizer fault");
    const sanitizeSpy = vi.spyOn(svgSanitize, "sanitizeSvg").mockImplementationOnce(() => {
      throw sanitizeFault;
    });
    const decompressFault = new TypeError("unexpected gunzip fault");
    const decompressSpy = vi.spyOn(svgSanitize, "decompressSvgz");

    try {
      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "icon.svg", content: Buffer.from("<svg/>") },
            { type: "field", fieldname: "settings", value: "{}" },
            { type: "field", fieldname: "clientJobId", value: "batch-svg-sanitize-fault" },
          ],
        }),
      ).rejects.toBe(sanitizeFault);
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: lastBatchParentId(),
          message: "Internal server error",
        }),
      );

      mocks.failBatchJob.mockClear();
      decompressSpy.mockImplementationOnce(() => {
        throw decompressFault;
      });
      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "icon.svgz", content: Buffer.from("<svg/>") },
            { type: "field", fieldname: "settings", value: "{}" },
            { type: "field", fieldname: "clientJobId", value: "batch-svg-decompress-fault" },
          ],
        }),
      ).rejects.toBe(decompressFault);
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: lastBatchParentId(),
          message: "Internal server error",
        }),
      );

      // V8 allocation RangeError inside decompressSvgz or sanitizeSvg records a 503 preFailure (#3819)
      const oomMessage =
        "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";
      const v8Oom = new RangeError("Array buffer allocation failed");
      mocks.failBatchJob.mockClear();
      mocks.flowAdd.mockClear();
      mocks.validateImageBuffer
        .mockResolvedValueOnce({ valid: true, format: "svg" })
        .mockResolvedValueOnce({ valid: true, format: "svg" })
        .mockResolvedValueOnce({ valid: true, format: "png" });
      decompressSpy.mockImplementationOnce(() => {
        throw v8Oom;
      });
      sanitizeSpy.mockImplementationOnce(() => {
        throw v8Oom;
      });
      const logOom = { error: vi.fn(), warn: vi.fn() };
      const partialOomReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        log: logOom,
        parts: [
          { type: "file", filename: "decompress-oom.svgz", content: Buffer.from("<svg/>") },
          { type: "file", filename: "sanitize-oom.svg", content: Buffer.from("<svg/>") },
          { type: "file", filename: "ok.png", content: Buffer.from("ok-png") },
          { type: "field", fieldname: "settings", value: '{"width":100}' },
        ],
      });
      expect(partialOomReply.statusCode).toBe(202);
      expect(logOom.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "ENGINE_UNAVAILABLE",
          cause: "DecoderOutOfMemoryError",
          toolId: "resize",
        }),
        "Tool engine unavailable during input preparation",
      );
      expect(mocks.flowAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            settings: expect.objectContaining({
              flowChildCount: 1,
              fileIndexMap: [2],
              preFailureFaults: [
                {
                  originalIndex: 0,
                  filename: "decompress-oom.svgz",
                  error: oomMessage,
                  statusCode: 503,
                  code: "ENGINE_UNAVAILABLE",
                },
                {
                  originalIndex: 1,
                  filename: "sanitize-oom.svg",
                  error: oomMessage,
                  statusCode: 503,
                  code: "ENGINE_UNAVAILABLE",
                },
              ],
            }),
          }),
        }),
      );

      decompressSpy.mockImplementationOnce(() => {
        throw v8Oom;
      });
      const allSvgOomReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "only.svgz", content: Buffer.from("<svg/>") },
          { type: "field", fieldname: "settings", value: '{"width":100}' },
        ],
      });
      expect(allSvgOomReply.statusCode).toBe(503);
      expect(allSvgOomReply.payload).toMatchObject({
        error: oomMessage,
        code: "ENGINE_UNAVAILABLE",
        errors: [
          {
            filename: "only.svgz",
            error: oomMessage,
            code: "ENGINE_UNAVAILABLE",
          },
        ],
      });
    } finally {
      sanitizeSpy.mockRestore();
      decompressSpy.mockRestore();
      mocks.validateImageBuffer.mockResolvedValue({ valid: true, format: "png" });
    }
  });

  it("preserves earlier preFailures in failBatchJob when a later file or flow enqueue faults (#3289)", async () => {
    const workspaceCap = new SafeError("Workspace storage limit reached", {
      statusCode: 503,
      code: "workspace-cap",
    });
    mocks.putObject.mockRejectedValueOnce(workspaceCap);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "empty.png", content: Buffer.alloc(0) },
          { type: "file", filename: "b.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-3289-prefail-fault" },
        ],
      }),
    ).rejects.toBe(workspaceCap);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 2,
      completedFiles: 2,
      failedFiles: 2,
      errors: [
        { filename: "empty.png", error: "File is empty" },
        { filename: "", error: "Workspace storage limit reached" },
      ],
      message: "Workspace storage limit reached",
      code: "workspace-cap",
    });

    mocks.failBatchJob.mockClear();
    const enqueueFault = new SafeError("Queue service unavailable", {
      statusCode: 503,
      code: "queue-unavailable",
    });
    mocks.flowAdd.mockRejectedValueOnce(enqueueFault);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "empty.png", content: Buffer.alloc(0) },
          { type: "file", filename: "b.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-3289-flow-add-fault" },
        ],
      }),
    ).rejects.toBe(enqueueFault);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 2,
      completedFiles: 2,
      failedFiles: 2,
      errors: [
        { filename: "empty.png", error: "File is empty" },
        { filename: "", error: "Queue service unavailable" },
      ],
      message: "Queue service unavailable",
      code: "queue-unavailable",
    });
  });

  // FlowProducer.add sends the whole tree as one MULTI, and a connection lost
  // after Redis ran EXEC still rejects the call. The cleanup used to run
  // anyway, deleting the inputs and child rows of jobs Redis had queued, so
  // they failed later with "input no longer available" (#4714).
  describe("a flow add that rejects after Redis may have stored the flow (#4714)", () => {
    const lostReply = Object.assign(new Error("Command aborted due to connection close"), {
      name: "AbortError",
    });
    const parts = (clientJobId: string) => [
      { type: "file" as const, filename: "a.png", content: Buffer.from("valid-png") },
      { type: "field" as const, fieldname: "settings", value: "{}" },
      { type: "field" as const, fieldname: "clientJobId", value: clientJobId },
    ];

    it("carries on as enqueued when Redis has the parent job", async () => {
      mocks.flowAdd.mockRejectedValueOnce(lostReply);
      mocks.flowParentStored.mockResolvedValueOnce(true);
      const log = { error: vi.fn(), warn: vi.fn() };

      const reply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        log,
        parts: parts("batch-4714-stored"),
      });

      expect(mocks.flowParentStored).toHaveBeenCalledWith("system", lastBatchParentId());
      expect(reply.statusCode).toBe(202);
      expect(reply.payload).toMatchObject({ jobId: "batch-4714-stored", async: true });
      expect(mocks.waitForJob).toHaveBeenCalledWith("system", lastBatchParentId(), 30 * 60_000);
      expect(mocks.deleteObject).not.toHaveBeenCalled();
      expect(mocks.failBatchJob).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        expect.objectContaining({ err: lostReply, jobId: lastBatchParentId() }),
        expect.stringContaining("Redis stored the flow"),
      );
    });

    it("leaves rows and uploads to reconciliation and the TTL sweep when Redis can't be asked", async () => {
      mocks.flowAdd.mockRejectedValueOnce(lostReply);
      mocks.flowParentStored.mockResolvedValueOnce(null);
      const log = { error: vi.fn(), warn: vi.fn() };

      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "resize",
          log,
          parts: parts("batch-4714-unknown"),
        }),
      ).rejects.toBe(lostReply);

      expect(log.warn).toHaveBeenCalledWith(
        expect.objectContaining({ err: lostReply, jobId: lastBatchParentId() }),
        expect.stringContaining("leaving cleanup to reconciliation"),
      );

      expect(mocks.waitForJob).not.toHaveBeenCalled();
      expect(mocks.deleteObject).not.toHaveBeenCalled();
      expect(mocks.failBatchJob).not.toHaveBeenCalled();
    });

    it("still cleans up when Redis confirms the flow was never stored", async () => {
      mocks.flowAdd.mockRejectedValueOnce(lostReply);
      mocks.flowParentStored.mockResolvedValueOnce(false);

      await expect(
        invokeBatchRoute({ section: "image", toolId: "resize", parts: parts("batch-4714-absent") }),
      ).rejects.toBe(lostReply);

      const parentId = lastBatchParentId();
      expect(mocks.deleteObject).toHaveBeenCalledWith(`uploads/${parentId}-f0/a.png`);
      expect(mocks.failBatchJob).toHaveBeenCalledWith(
        expect.objectContaining({ jobId: parentId, message: "Internal server error" }),
      );
    });

    it("never probes Redis when the add succeeds", async () => {
      await invokeBatchRoute({ section: "image", toolId: "resize", parts: parts("batch-4714-ok") });

      expect(mocks.flowParentStored).not.toHaveBeenCalled();
    });
  });

  it("masks non-SafeError 5xx and statusless SafeError messages as 'Internal server error' in failBatchJob (#2816)", async () => {
    const taggedServerFault = Object.assign(
      new TypeError("Cannot read properties of undefined (reading 'byteLength')"),
      { statusCode: 500 },
    );
    mocks.putObject.mockRejectedValueOnce(taggedServerFault);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-2816-tagged-500" },
        ],
      }),
    ).rejects.toBe(taggedServerFault);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 1,
      errors: [{ filename: "", error: "Internal server error" }],
      message: "Internal server error",
    });

    mocks.failBatchJob.mockClear();
    const untaggedRedisFault = new Error("Redis connection lost");
    mocks.flowAdd.mockRejectedValueOnce(untaggedRedisFault);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-2816-untagged-500" },
        ],
      }),
    ).rejects.toBe(untaggedRedisFault);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 1,
      errors: [{ filename: "", error: "Internal server error" }],
      message: "Internal server error",
    });

    mocks.failBatchJob.mockClear();
    const statuslessSafeError = new SafeError("sidecar exited with internal stderr", {
      code: "exit-1",
    });
    mocks.putObject.mockRejectedValueOnce(statuslessSafeError);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-2816-statusless-safe" },
        ],
      }),
    ).rejects.toBe(statuslessSafeError);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 1,
      errors: [{ filename: "", error: "Internal server error" }],
      message: "Internal server error",
    });

    mocks.failBatchJob.mockClear();
    const upstreamGatewayFault = Object.assign(new Error("upstream gateway failure details"), {
      statusCode: 502,
      code: "ECONNRESET",
    });
    mocks.putObject.mockRejectedValueOnce(upstreamGatewayFault);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: "batch-2816-502-code" },
        ],
      }),
    ).rejects.toBe(upstreamGatewayFault);

    expect(mocks.failBatchJob).toHaveBeenCalledWith({
      jobId: lastBatchParentId(),
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 1,
      errors: [{ filename: "", error: "Internal server error" }],
      message: "Internal server error",
    });
  });

  it("bench.sh and bench-limits.sh target /batch routes for multi-file resize and convert runs (#3001)", async () => {
    const mockApp = { post: vi.fn() };
    registerResize(mockApp as never);
    registerConvert(mockApp as never);
    mocks.getToolConfig.mockImplementation(undefined as never);

    try {
      const benchSh = readFileSync(resolve(REPO_ROOT, "tests/benchmark/bench.sh"), "utf8");
      const benchLimitsSh = readFileSync(
        resolve(REPO_ROOT, "tests/benchmark/bench-limits.sh"),
        "utf8",
      );

      const benchBatchCalls = [
        ...benchSh.matchAll(/bench_tool_multifile\s+"batch"\s+"([^"]+)"\s+"[^"]+"\s+'([^']*)'/g),
      ].map((match) => ({ toolPath: match[1], settings: match[2] || "{}" }));

      expect(benchBatchCalls).toEqual([
        { toolPath: "image/resize/batch", settings: '{"width":100}' },
        { toolPath: "image/resize/batch", settings: '{"width":800}' },
        { toolPath: "image/convert/batch", settings: '{"format":"webp","quality":80}' },
      ]);

      const batchBenchStart = benchLimitsSh.indexOf("run_batch_bench()");
      const sweepStart = benchLimitsSh.indexOf("=== Resource Limit Sweep");
      const batchBenchFn = benchLimitsSh.slice(batchBenchStart, sweepStart);
      const limitsBatchUrls = [
        ...batchBenchFn.matchAll(/\$\{BASE_URL\}\/api\/v1\/tools\/([^\s"']+)/g),
      ].map((match) => match[1]);
      expect(limitsBatchUrls).toEqual(["image/resize/batch"]);
      const limitsBatchSettings = [...batchBenchFn.matchAll(/-F\s+'settings=(\{[^']*\})'/g)].map(
        (match) => match[1],
      );
      expect(limitsBatchSettings).toEqual(['{"width":100}']);

      const invalidResizeReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "first.png", content: Buffer.from("first-png") },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      });
      expect(invalidResizeReply.statusCode).toBe(400);

      for (const { toolPath, settings } of [
        ...benchBatchCalls,
        { toolPath: limitsBatchUrls[0], settings: limitsBatchSettings[0] },
      ]) {
        const segments = toolPath.split("/");
        expect(segments).toHaveLength(3);
        expect(segments[2]).toBe("batch");
        const [section, toolId] = segments;

        const reply = await invokeBatchRoute({
          section,
          toolId,
          parts: [
            { type: "file", filename: "first.png", content: Buffer.from("first-png") },
            { type: "file", filename: "second.png", content: Buffer.from("second-png") },
            { type: "file", filename: "third.png", content: Buffer.from("third-png") },
            { type: "field", fieldname: "settings", value: settings },
          ],
        });
        expect(reply.statusCode).toBe(202);
      }
    } finally {
      mocks.getToolConfig.mockImplementation(() => ({ settingsSchema: z.record(z.unknown()) }));
    }
  });

  it.each(["brightness-contrast", "saturation", "color-channels", "color-effects"])(
    "accepts adjust-colors legacy alias %s under the image section (#2858)",
    async (aliasId) => {
      const reply = await invokeBatchRoute({
        section: "image",
        toolId: aliasId,
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("png-a") },
          { type: "file", filename: "b.png", content: Buffer.from("png-b") },
          { type: "field", fieldname: "settings", value: "{}" },
          { type: "field", fieldname: "clientJobId", value: `batch-2858-${aliasId}` },
        ],
      });

      expect(reply.statusCode).toBe(202);
      expect(mocks.requireToolAccess).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        aliasId,
      );
      expect(mocks.getToolConfig).toHaveBeenCalledWith(aliasId);
      expect(mocks.flowAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          children: expect.arrayContaining([
            expect.objectContaining({
              name: aliasId,
              data: expect.objectContaining({ toolId: aliasId, pool: "image" }),
            }),
          ]),
        }),
      );
    },
  );

  it("rejects adjust-colors legacy aliases under a mismatched section with 404 (#2858)", async () => {
    const reply = await invokeBatchRoute({
      section: "video",
      toolId: "brightness-contrast",
      parts: [{ type: "file", filename: "a.png", content: Buffer.from("png-a") }],
    });

    expect(reply.statusCode).toBe(404);
    expect(reply.payload).toEqual({ error: "Not found", code: "NOT_FOUND" });
    expect(mocks.requireToolAccess).not.toHaveBeenCalled();
    expect(mocks.getToolConfig).not.toHaveBeenCalled();
  });

  it.each([
    ["ENOSPC", "storage-full"],
    ["EDQUOT", "storage-full"],
    ["EACCES", "storage-not-writable"],
    ["EPERM", "storage-not-writable"],
    ["EROFS", "storage-not-writable"],
  ] as const)(
    "answers 503 %s (%s) when decodeHeic or decodeToSharpCompat fails writing to tmpdir on /batch, including on a DNG that Sharp can read (#2800)",
    async (errno, expectedCode) => {
      const heicConverter = await import("../../../apps/api/src/lib/heic-converter.js");
      const formatDecoders = await import("../../../apps/api/src/lib/format-decoders.js");
      const dngBytes = readFileSync(resolve(REPO_ROOT, "tests/fixtures/image/formats/sample.dng"));
      const fsErr = () =>
        Object.assign(new Error(`${errno}: open temp file`), {
          code: errno,
          syscall: "open",
        });

      const heicSpy = vi.spyOn(heicConverter, "decodeHeic").mockRejectedValueOnce(fsErr());
      const decodeSpy = vi.spyOn(formatDecoders, "decodeToSharpCompat");
      try {
        mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "heif" });
        const heicReply = await invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "photo.heic", content: Buffer.from("heic-bytes") },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });
        expect(heicReply.statusCode).toBe(503);
        expect(heicReply.payload).toMatchObject({ code: expectedCode });

        mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "raw" });
        decodeSpy.mockRejectedValueOnce(fsErr());
        const dngReply = await invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "photo.dng", content: dngBytes },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });
        expect(dngReply.statusCode).toBe(503);
        expect(dngReply.payload).toMatchObject({ code: expectedCode });
      } finally {
        heicSpy.mockRestore();
        decodeSpy.mockRestore();
      }
    },
  );

  it("answers 503 ENGINE_UNAVAILABLE with DecoderOutOfMemoryError when decodeHeic, decodeToSharpCompat, or the DNG Sharp fallback probe hits V8 OOM or SIGKILL on /batch (#3764)", async () => {
    const sharpMod = (await import("sharp")).default;
    const heicConverter = await import("../../../apps/api/src/lib/heic-converter.js");
    const formatDecoders = await import("../../../apps/api/src/lib/format-decoders.js");
    const dngBytes = readFileSync(resolve(REPO_ROOT, "tests/fixtures/image/formats/sample.dng"));
    const oomMessage =
      "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";

    const heicSpy = vi.spyOn(heicConverter, "decodeHeic");
    const decodeSpy = vi.spyOn(formatDecoders, "decodeToSharpCompat");
    try {
      for (const makeRawOom of [
        () => new RangeError("Array buffer allocation failed"),
        () => Object.assign(new Error("decoder exited SIGKILL"), { signal: "SIGKILL" }),
      ]) {
        mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "heif" });
        heicSpy.mockRejectedValueOnce(makeRawOom());
        const heicReply = await invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "photo.heic", content: Buffer.from("heic-bytes") },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });
        expect(heicReply.statusCode).toBe(503);
        expect(heicReply.payload).toMatchObject({
          error: oomMessage,
          code: "ENGINE_UNAVAILABLE",
        });

        mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "raw" });
        decodeSpy.mockRejectedValueOnce(makeRawOom());
        const dngReply = await invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "photo.dng", content: dngBytes },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });
        expect(dngReply.statusCode).toBe(503);
        expect(dngReply.payload).toMatchObject({
          error: oomMessage,
          code: "ENGINE_UNAVAILABLE",
        });
      }

      for (const initialDecodeErr of [
        new formatDecoders.DecoderUnavailableError("No dcraw_emu found."),
        new Error("dcraw failed"),
      ]) {
        mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "raw" });
        decodeSpy.mockRejectedValueOnce(initialDecodeErr);
        const rawSpy = vi.spyOn(sharpMod.prototype, "raw").mockImplementationOnce(function (
          this: InstanceType<typeof sharpMod>,
        ) {
          return {
            toBuffer: async () => {
              throw new RangeError("Array buffer allocation failed");
            },
          } as unknown as InstanceType<typeof sharpMod>;
        });
        try {
          const probeReply = await invokeBatchRoute({
            section: "image",
            toolId: "resize",
            parts: [
              { type: "file", filename: "photo.dng", content: dngBytes },
              { type: "field", fieldname: "settings", value: "{}" },
            ],
          });
          expect(probeReply.statusCode).toBe(503);
          expect(probeReply.payload).toMatchObject({
            error: oomMessage,
            code: "ENGINE_UNAVAILABLE",
          });
        } finally {
          rawSpy.mockRestore();
        }
      }

      // Non-OOM RangeError in the Sharp probe still preserves DecoderUnavailableError
      mocks.validateImageBuffer.mockResolvedValueOnce({ valid: true, format: "raw" });
      decodeSpy.mockRejectedValueOnce(
        new formatDecoders.DecoderUnavailableError("No dcraw_emu found."),
      );
      const nonOomRawSpy = vi.spyOn(sharpMod.prototype, "raw").mockImplementationOnce(function (
        this: InstanceType<typeof sharpMod>,
      ) {
        return {
          toBuffer: async () => {
            throw new RangeError("Invalid raw parameter");
          },
        } as unknown as InstanceType<typeof sharpMod>;
      });
      try {
        const nonOomReply = await invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "photo.dng", content: dngBytes },
            { type: "field", fieldname: "settings", value: "{}" },
          ],
        });
        expect(nonOomReply.statusCode).toBe(503);
        expect(nonOomReply.payload).toMatchObject({
          error: "No dcraw_emu found.",
          code: "ENGINE_UNAVAILABLE",
        });
      } finally {
        nonOomRawSpy.mockRestore();
      }
    } finally {
      heicSpy.mockRestore();
      decodeSpy.mockRestore();
    }
  });

  it("includes filename alongside statusCode, code, and details in preFailureFaults when a 5xx pre-failure is paired with a valid upload (#3150)", async () => {
    const { InputValidationError } = await import("../../../apps/api/src/modality/contract.js");
    mocks.storeValidatedOcrPdf.mockRejectedValueOnce(
      new InputValidationError(
        "PDF engine is not available",
        503,
        "qpdf is not installed",
        "ENGINE_UNAVAILABLE",
      ),
    );
    const reply = await invokeBatchRoute({
      section: "pdf",
      toolId: "ocr-pdf",
      parts: [
        { type: "file", filename: "broken.pdf", content: Buffer.from("%PDF-1.4") },
        { type: "file", filename: "ok.pdf", content: Buffer.from("%PDF-1.4") },
        { type: "field", fieldname: "settings", value: '{"quality":"fast","pages":"1"}' },
      ],
    });
    expect(reply.statusCode).toBe(202);
    expect(mocks.flowAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          settings: expect.objectContaining({
            flowChildCount: 1,
            fileIndexMap: [1],
            preFailureFaults: [
              {
                originalIndex: 0,
                filename: "broken.pdf",
                error: "PDF engine is not available",
                statusCode: 503,
                code: "ENGINE_UNAVAILABLE",
                details: "qpdf is not installed",
              },
            ],
          }),
        }),
      }),
    );
  });

  it("tags stripped QueueEvents waitForJob rejections on /batch when settledFailureResponse returns null (#3791)", async () => {
    const { classifyError } = await import("../../../apps/api/src/lib/error-report.js");
    const unsettledBatchErr = new Error("The server's storage service is unavailable.");
    mocks.waitForJob.mockRejectedValueOnce(unsettledBatchErr);

    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      }),
    ).rejects.toBe(unsettledBatchErr);
    expect(classifyError(unsettledBatchErr, "http")).toBe("expected");

    const redisResetBatchErr = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
      syscall: "read",
    });
    mocks.waitForJob.mockRejectedValueOnce(redisResetBatchErr);
    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      }),
    ).rejects.toBe(redisResetBatchErr);
    expect(classifyError(redisResetBatchErr, "http")).toBe("operational");

    const flowAddResetErr = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
      syscall: "read",
    });
    mocks.flowAdd.mockRejectedValueOnce(flowAddResetErr);
    await expect(
      invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("valid-png") },
          { type: "field", fieldname: "settings", value: "{}" },
        ],
      }),
    ).rejects.toBe(flowAddResetErr);
    expect(classifyError(flowAddResetErr, "http")).toBe("operational");
  });

  it("routes DecoderOutOfMemoryError and 5xx faults from validateImageBuffer and autoOrient through reportEngineUnavailable and preFailures on /batch (#3726)", async () => {
    const { DecoderOutOfMemoryError } = await import(
      "../../../apps/api/src/lib/format-decoders.js"
    );
    const oomMessage =
      "The image decoder ran out of memory decoding this image, or was killed. The image may need more memory than this server has.";
    let fakeNow = Date.now() + 30 * 60_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    try {
      // 1. validateImageBuffer OOM on first file records preFailure with 503/ENGINE_UNAVAILABLE and continues with second file
      mocks.validateImageBuffer
        .mockRejectedValueOnce(new DecoderOutOfMemoryError(oomMessage))
        .mockResolvedValueOnce({ valid: true, format: "png" });
      const log1 = { error: vi.fn(), warn: vi.fn() };
      const partialValidateReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        log: log1,
        parts: [
          { type: "file", filename: "oom.png", content: Buffer.from("oom-png") },
          { type: "file", filename: "ok.png", content: Buffer.from("ok-png") },
          { type: "field", fieldname: "settings", value: '{"width":100}' },
        ],
      });
      expect(partialValidateReply.statusCode).toBe(202);
      expect(log1.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "ENGINE_UNAVAILABLE",
          cause: "DecoderOutOfMemoryError",
          toolId: "resize",
        }),
        "Tool engine unavailable during input preparation",
      );
      expect(mocks.flowAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            settings: expect.objectContaining({
              flowChildCount: 1,
              fileIndexMap: [1],
              preFailureFaults: [
                {
                  originalIndex: 0,
                  filename: "oom.png",
                  error: oomMessage,
                  statusCode: 503,
                  code: "ENGINE_UNAVAILABLE",
                },
              ],
            }),
          }),
        }),
      );

      // 2. autoOrient OOM (or raw V8 RangeError) on first file records preFailure with 503/ENGINE_UNAVAILABLE and continues with second file
      fakeNow += 11 * 60_000;
      mocks.flowAdd.mockClear();
      mocks.autoOrient
        .mockRejectedValueOnce(new RangeError("Array buffer allocation failed"))
        .mockImplementationOnce(async (buf: Buffer) => buf);
      const log2 = { error: vi.fn(), warn: vi.fn() };
      const partialOrientReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        log: log2,
        parts: [
          { type: "file", filename: "orient-oom.png", content: Buffer.from("oom-png") },
          { type: "file", filename: "ok.png", content: Buffer.from("ok-png") },
          { type: "field", fieldname: "settings", value: '{"width":100}' },
        ],
      });
      expect(partialOrientReply.statusCode).toBe(202);
      expect(log2.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "ENGINE_UNAVAILABLE",
          cause: "DecoderOutOfMemoryError",
          toolId: "resize",
        }),
        "Tool engine unavailable during input preparation",
      );
      expect(mocks.flowAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            settings: expect.objectContaining({
              flowChildCount: 1,
              fileIndexMap: [1],
              preFailureFaults: [
                {
                  originalIndex: 0,
                  filename: "orient-oom.png",
                  error: oomMessage,
                  statusCode: 503,
                  code: "ENGINE_UNAVAILABLE",
                },
              ],
            }),
          }),
        }),
      );

      // 3. All files failing in validateImageBuffer and autoOrient answers 503 with shared ENGINE_UNAVAILABLE
      fakeNow += 11 * 60_000;
      mocks.validateImageBuffer
        .mockRejectedValueOnce(new RangeError("Array buffer allocation failed"))
        .mockResolvedValueOnce({ valid: true, format: "png" });
      mocks.autoOrient.mockRejectedValueOnce(new DecoderOutOfMemoryError(oomMessage));
      const allOomReply = await invokeBatchRoute({
        section: "image",
        toolId: "resize",
        parts: [
          { type: "file", filename: "a.png", content: Buffer.from("a-png") },
          { type: "file", filename: "b.png", content: Buffer.from("b-png") },
          { type: "field", fieldname: "settings", value: '{"width":100}' },
        ],
      });
      expect(allOomReply.statusCode).toBe(503);
      expect(allOomReply.payload).toMatchObject({
        error: oomMessage,
        code: "ENGINE_UNAVAILABLE",
        errors: [
          { filename: "a.png", code: "ENGINE_UNAVAILABLE" },
          { filename: "b.png", code: "ENGINE_UNAVAILABLE" },
        ],
      });

      // 4. Unexpected non-5xx errors in validateImageBuffer or autoOrient rethrow
      const unexpectedValidateErr = new TypeError("unexpected validate fault");
      mocks.validateImageBuffer.mockRejectedValueOnce(unexpectedValidateErr);
      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "a.png", content: Buffer.from("a-png") },
            { type: "field", fieldname: "settings", value: '{"width":100}' },
          ],
        }),
      ).rejects.toBe(unexpectedValidateErr);

      const unexpectedOrientErr = new TypeError("unexpected orient fault");
      mocks.autoOrient.mockRejectedValueOnce(unexpectedOrientErr);
      await expect(
        invokeBatchRoute({
          section: "image",
          toolId: "resize",
          parts: [
            { type: "file", filename: "a.png", content: Buffer.from("a-png") },
            { type: "field", fieldname: "settings", value: '{"width":100}' },
          ],
        }),
      ).rejects.toBe(unexpectedOrientErr);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
