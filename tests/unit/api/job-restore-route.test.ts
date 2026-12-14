import { Readable } from "node:stream";
import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "user-1", username: "alice", role: "user" } as {
    id: string;
    username: string;
    role: string;
  } | null,
  jobsById: new Map<string, Record<string, unknown>>(),
  sizesByKey: new Map<string, number>(),
  streamsByKey: new Map<string, Buffer>(),
  statErrorsByKey: new Map<string, unknown>(),
}));

vi.mock("../../../apps/api/src/plugins/auth.js", () => ({
  requireAuth: () => state.user,
}));

vi.mock("../../../apps/api/src/jobs/cancel.js", () => ({
  requestCancel: vi.fn(async () => false),
}));

vi.mock("../../../apps/api/src/routes/progress.js", () => ({
  canReadJob: vi.fn(
    async (row: { userId: string | null }, user: { id: string }) => row.userId === user.id,
  ),
}));

vi.mock("../../../apps/api/src/lib/cleanup.js", () => ({
  getMaxAgeMs: vi.fn(async () => 72 * 3_600_000),
}));

vi.mock("../../../apps/api/src/lib/object-storage.js", () => ({
  isValidObjectKey: (key: string) =>
    key.length > 0 && !key.includes("..") && !key.includes("\\") && !key.includes("\0"),
  isStorageServiceFault: (err: unknown) =>
    Boolean(err && typeof err === "object" && (err as { statusCode?: number }).statusCode === 503),
  normalizeS3ReadFault: (err: unknown) => err,
  isS3MissingShape: (err: unknown) =>
    Boolean(err && typeof err === "object" && (err as { code?: string }).code === "NoSuchKey"),
  getObjectSize: vi.fn(async (key: string) => {
    if (state.statErrorsByKey.has(key)) throw state.statErrorsByKey.get(key);
    if (!state.sizesByKey.has(key)) {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    }
    return state.sizesByKey.get(key) as number;
  }),
  getObjectStream: vi.fn(async (key: string) => {
    const buf = state.streamsByKey.get(key);
    if (!buf) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    return Readable.from(buf);
  }),
}));

function extractKnownIds(cond: unknown, jobsById: Map<string, unknown>): string[] {
  const found = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown) => {
    if (typeof node === "string") {
      if (jobsById.has(node)) found.add(node);
      return;
    }
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    for (const val of Object.values(node as Record<string, unknown>)) visit(val);
  };
  visit(cond);
  return [...found];
}

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async (cond: unknown) => {
          const ids = extractKnownIds(cond, state.jobsById);
          return ids
            .map((id) => state.jobsById.get(id))
            .filter((row): row is Record<string, unknown> => row !== undefined);
        },
      }),
    }),
  },
  schema: {
    jobs: {
      id: "id",
      userId: "userId",
      toolId: "toolId",
      type: "type",
      status: "status",
      settings: "settings",
      inputRefs: "inputRefs",
      progress: "progress",
      error: "error",
      createdAt: "createdAt",
      completedAt: "completedAt",
      deleteAfter: "deleteAfter",
      purgedAt: "purgedAt",
      bytesIn: "bytesIn",
      bytesOut: "bytesOut",
    },
  },
}));

import { registerErrorHandler } from "../../../apps/api/src/plugins/error-handler.js";
import { registerJobRoutes } from "../../../apps/api/src/routes/jobs.js";

async function buildApp() {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  registerJobRoutes(app);
  await app.ready();
  return app;
}

describe("GET /api/v1/jobs/:jobId/restore and /inputs/:index", () => {
  beforeEach(() => {
    state.user = { id: "user-1", username: "alice", role: "user" };
    state.jobsById.clear();
    state.sizesByKey.clear();
    state.streamsByKey.clear();
    state.statErrorsByKey.clear();
  });

  it("restores settings, result metadata, and existing uploads for a tool job", async () => {
    const key = "uploads/job-1/photo.png";
    state.sizesByKey.set(key, 42);
    state.jobsById.set("job-1", {
      id: "job-1",
      userId: "user-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: { width: 50, height: 50, clientJobId: "c1" },
      inputRefs: [key],
      progress: {
        percent: 100,
        result: {
          downloadUrl: "/api/v1/download/job-1/photo_50x50.png",
          originalSize: 100,
          processedSize: 42,
          savedFileId: "lib-1",
          warnings: ["Minor notice"],
        },
      },
      error: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      completedAt: new Date("2026-12-01T10:00:05Z"),
      deleteAfter: null,
      purgedAt: null,
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/job-1/restore" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      jobId: "job-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      swept: false,
      settings: { width: 50, height: 50 },
      inputs: [
        {
          index: 0,
          filename: "photo.png",
          url: "/api/v1/jobs/job-1/inputs/0",
          size: 42,
        },
      ],
      result: {
        downloadUrl: "/api/v1/download/job-1/photo_50x50.png",
        originalSize: 100,
        processedSize: 42,
        savedFileId: "lib-1",
        warnings: ["Minor notice"],
      },
    });
    expect(body.settings).not.toHaveProperty("clientJobId");
  });

  it("strips redacted sentinel values from restored settings", async () => {
    state.jobsById.set("job-protect", {
      id: "job-protect",
      userId: "user-1",
      toolId: "protect-pdf",
      type: "tool",
      status: "completed",
      settings: { userPassword: "<redacted>", ownerPassword: "<redacted>", allowPrint: true },
      inputRefs: [],
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/job-protect/out.pdf" } },
      error: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      completedAt: new Date("2026-12-01T10:00:05Z"),
      deleteAfter: null,
      purgedAt: null,
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/job-protect/restore" });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({ allowPrint: true });
  });

  it("loads ordered step definitions for pipeline and pipeline-batch jobs", async () => {
    state.jobsById.set("pipe-1", {
      id: "pipe-1",
      userId: "user-1",
      toolId: "pipeline",
      type: "pipeline",
      status: "completed",
      settings: { stepCount: 2, clientJobId: "client-pipe" },
      inputRefs: ["uploads/pipe-1/photo.png"],
      progress: {
        percent: 100,
        result: {
          downloadUrl: "/api/v1/download/pipe-1/out.jpg",
          steps: [{ step: 1, toolId: "resize", size: 80 }],
        },
      },
      error: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      completedAt: new Date("2026-12-01T10:00:05Z"),
      deleteAfter: null,
      purgedAt: null,
    });
    state.jobsById.set("pipe-1-s0", {
      id: "pipe-1-s0",
      userId: "user-1",
      toolId: "resize",
      settings: { width: 100 },
    });
    state.jobsById.set("pipe-1-s1", {
      id: "pipe-1-s1",
      userId: "user-1",
      toolId: "compress",
      settings: { mode: "quality", quality: 70 },
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/pipe-1/restore" });
    expect(res.statusCode).toBe(200);
    expect(res.json().pipelineSteps).toEqual([
      { toolId: "resize", settings: { width: 100 } },
      { toolId: "compress", settings: { mode: "quality", quality: 70 } },
    ]);
  });

  it("reads batch settings from child f0", async () => {
    state.jobsById.set("batch-1", {
      id: "batch-1",
      userId: "user-1",
      toolId: "resize",
      type: "batch",
      status: "completed",
      settings: { flowChildCount: 2, fileIndexMap: [0, 1] },
      inputRefs: [],
      progress: {
        percent: 100,
        result: { downloadUrl: "/api/v1/download/batch-1/batch.zip", processedSize: 200 },
      },
      error: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      completedAt: new Date("2026-12-01T10:00:05Z"),
      deleteAfter: null,
      purgedAt: null,
    });
    state.jobsById.set("batch-1-f0", {
      id: "batch-1-f0",
      userId: "user-1",
      toolId: "resize",
      settings: { width: 64 },
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/batch-1/restore" });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({ width: 64 });
  });

  it("drops inputs and result when a job was swept", async () => {
    const key = "uploads/swept-1/photo.png";
    state.sizesByKey.set(key, 42);
    state.jobsById.set("swept-1", {
      id: "swept-1",
      userId: "user-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: { width: 50 },
      inputRefs: [key],
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/swept-1/out.png" } },
      error: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
      completedAt: new Date("2026-12-01T10:00:05Z"),
      deleteAfter: null,
      purgedAt: new Date("2026-12-02T10:00:00Z"),
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/swept-1/restore" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.swept).toBe(true);
    expect(body.inputs).toEqual([]);
    expect(body.result).toBeUndefined();

    const dl = await app.inject({ method: "GET", url: "/api/v1/jobs/swept-1/inputs/0" });
    expect(dl.statusCode).toBe(404);
  });

  it("streams authorized uploads and blocks unauthorized or non-uploads keys", async () => {
    const validKey = "uploads/job-dl/photo.png";
    const payload = Buffer.from("png-bytes");
    state.sizesByKey.set(validKey, payload.length);
    state.streamsByKey.set(validKey, payload);
    state.jobsById.set("job-dl", {
      id: "job-dl",
      userId: "user-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: {},
      inputRefs: [validKey, "outputs/job-dl/secret.txt"],
      progress: {},
      error: null,
      createdAt: new Date(),
      completedAt: new Date(),
      deleteAfter: null,
      purgedAt: null,
    });
    state.jobsById.set("job-other", {
      id: "job-other",
      userId: "user-2",
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: {},
      inputRefs: [validKey],
      progress: {},
      error: null,
      createdAt: new Date(),
      completedAt: new Date(),
      deleteAfter: null,
      purgedAt: null,
    });

    const app = await buildApp();
    const ok = await app.inject({ method: "GET", url: "/api/v1/jobs/job-dl/inputs/0" });
    expect(ok.statusCode).toBe(200);
    expect(ok.rawPayload).toEqual(payload);
    expect(ok.headers["content-type"]).toBe("image/png");

    const badPrefix = await app.inject({ method: "GET", url: "/api/v1/jobs/job-dl/inputs/1" });
    expect(badPrefix.statusCode).toBe(404);

    const foreignRestore = await app.inject({
      method: "GET",
      url: "/api/v1/jobs/job-other/restore",
    });
    expect(foreignRestore.statusCode).toBe(404);

    const foreignInput = await app.inject({
      method: "GET",
      url: "/api/v1/jobs/job-other/inputs/0",
    });
    expect(foreignInput.statusCode).toBe(404);
  });

  it("rethrows storage 503 faults rather than disguising them as missing", async () => {
    const key = "uploads/fault-1/photo.png";
    state.statErrorsByKey.set(key, Object.assign(new Error("S3 down"), { statusCode: 503 }));
    state.jobsById.set("fault-1", {
      id: "fault-1",
      userId: "user-1",
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: {},
      inputRefs: [key],
      progress: {},
      error: null,
      createdAt: new Date(),
      completedAt: new Date(),
      deleteAfter: null,
      purgedAt: null,
    });

    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/fault-1/restore" });
    expect(res.statusCode).toBe(503);
  });
});
