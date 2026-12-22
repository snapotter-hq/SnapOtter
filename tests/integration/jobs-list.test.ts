import { like, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../apps/api/src/db/index.js";
import { getMaxAgeMs } from "../../apps/api/src/lib/cleanup.js";
import { deletePrefix, putObject } from "../../apps/api/src/lib/object-storage.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "./test-server.js";

const PREFIX = "tray-";

let testApp: TestApp;
let adminToken: string;
let alice: { token: string; userId: string };
let bob: { token: string; userId: string };
let basis: Date;

/** A jobs row shaped like one the route should consider a parent. */
async function insertJob(
  overrides: Partial<typeof schema.jobs.$inferInsert> & { id: string; userId: string | null },
): Promise<void> {
  await db.insert(schema.jobs).values({
    toolId: "resize",
    pool: "image",
    type: "tool",
    status: "completed",
    createdAt: basis,
    inputRefs: [],
    ...overrides,
  });
}

function hoursAgo(hours: number): Date {
  return new Date(basis.getTime() - hours * 3_600_000);
}

function minutesAgo(minutes: number): Date {
  return new Date(basis.getTime() - minutes * 60_000);
}

function list(token: string, query = "") {
  return testApp.app.inject({
    method: "GET",
    url: `/api/v1/jobs${query}`,
    headers: { authorization: `Bearer ${token}` },
  });
}

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
  alice = await createUserAndLogin(testApp.app, "tray-alice");
  bob = await createUserAndLogin(testApp.app, "tray-bob");
  basis = new Date();
});

afterEach(async () => {
  await db.delete(schema.jobs).where(like(schema.jobs.id, `${PREFIX}%`));
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("GET /api/v1/jobs", () => {
  it("lists only the caller's parent rows, newest first", async () => {
    const result = {
      result: {
        downloadUrl: "/api/v1/download/tray-mine-out/file%20one.png",
        originalSize: 100,
        processedSize: 50,
      },
    };
    await insertJob({
      id: "tray-mine-older",
      userId: alice.userId,
      createdAt: minutesAgo(3),
      completedAt: minutesAgo(3),
      progress: { percent: 100, ...result },
    });
    await insertJob({
      id: "tray-mine-newer",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, ...result },
    });
    await insertJob({
      id: "tray-theirs",
      userId: bob.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, ...result },
    });

    const res = await list(alice.token);
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([
      "tray-mine-newer",
      "tray-mine-older",
    ]);
    // The download URL is the one stored on the row, not a rebuilt one.
    expect(body.jobs[0].result.downloadUrl).toBe("/api/v1/download/tray-mine-out/file%20one.png");
  });

  it("leaves out batch children, pipeline steps, and client alias rows", async () => {
    const completed = {
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/x/y.png" } },
      completedAt: minutesAgo(1),
    };
    const rows: Array<{ id: string; type: string; settings?: Record<string, unknown> }> = [
      { id: "tray-parent-batch", type: "batch" },
      { id: "tray-parent-pipeline", type: "pipeline" },
      { id: "tray-child", type: "batch-child" },
      { id: "tray-step", type: "pipeline-step" },
      { id: "tray-finalize", type: "pipeline-finalize" },
      { id: "tray-alias-batch", type: "batch-alias" },
      { id: "tray-alias-tool", type: "single", settings: { artifactJobId: "tray-some" } },
      { id: "tray-alias-pipeline", type: "single", settings: { pipelineFlowId: "tray-flow" } },
    ];
    for (const row of rows) {
      await insertJob({
        id: row.id,
        userId: alice.userId,
        type: row.type,
        createdAt: hoursAgo(1),
        ...completed,
        ...(row.settings && { settings: row.settings }),
      });
    }

    const res = await list(alice.token);
    const body = JSON.parse(res.body);
    expect(body.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([
      "tray-parent-batch",
      "tray-parent-pipeline",
    ]);
  });

  it("paginates newest first", async () => {
    for (let i = 0; i < 3; i++) {
      await insertJob({
        id: `${PREFIX}page-${i}`,
        userId: alice.userId,
        createdAt: minutesAgo(3 - i),
        completedAt: minutesAgo(3 - i),
        progress: { percent: 100, result: { downloadUrl: `/api/v1/download/p${i}/f.png` } },
      });
    }

    const first = JSON.parse((await list(alice.token, "?page=1&limit=2")).body);
    expect(first.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([
      "tray-page-2",
      "tray-page-1",
    ]);
    expect(first.total).toBe(3);
    expect(first.page).toBe(1);
    expect(first.limit).toBe(2);

    const second = JSON.parse((await list(alice.token, "?page=2&limit=2")).body);
    expect(second.jobs.map((job: { jobId: string }) => job.jobId)).toEqual(["tray-page-0"]);
  });

  it("drops finished rows past the retention window or already swept, keeps running rows", async () => {
    const maxAgeMs = await getMaxAgeMs();
    const tooOld = maxAgeMs > 0 ? new Date(Date.now() - maxAgeMs - 3_600_000) : null;

    await insertJob({
      id: "tray-run-old",
      userId: alice.userId,
      status: "processing",
      createdAt: hoursAgo(200),
      progress: { percent: 40 },
    });
    await insertJob({
      id: "tray-done-fresh",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/fresh/f.png" } },
    });
    await insertJob({
      id: "tray-done-swept",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      purgedAt: hoursAgo(1),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/swept/f.png" } },
    });
    await insertJob({
      id: "tray-done-no-result",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100 },
    });
    if (tooOld) {
      await insertJob({
        id: "tray-done-ancient",
        userId: alice.userId,
        createdAt: tooOld,
        completedAt: tooOld,
        progress: { percent: 100, result: { downloadUrl: "/api/v1/download/old/f.png" } },
      });
    }
    // A team retention override is the row's real deadline, in either
    // direction: it can outlive the global window or cut it short.
    const longAgo = new Date(Date.now() - 10 * 24 * 3_600_000);
    await insertJob({
      id: "tray-done-override-live",
      userId: alice.userId,
      createdAt: longAgo,
      completedAt: longAgo,
      deleteAfter: new Date(Date.now() + 3_600_000),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/kept/f.png" } },
    });
    await insertJob({
      id: "tray-done-override-past",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      deleteAfter: new Date(Date.now() - 3_600_000),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/expired/f.png" } },
    });

    const body = JSON.parse((await list(alice.token)).body);
    const ids = body.jobs.map((job: { jobId: string }) => job.jobId);
    expect(ids).toContain("tray-run-old");
    expect(ids).toContain("tray-done-fresh");
    expect(ids).toContain("tray-done-override-live");
    expect(ids).not.toContain("tray-done-swept");
    expect(ids).not.toContain("tray-done-no-result");
    expect(ids).not.toContain("tray-done-ancient");
    expect(ids).not.toContain("tray-done-override-past");

    const fresh = body.jobs.find((job: { jobId: string }) => job.jobId === "tray-done-fresh");
    expect(fresh.expiresAt).toBeTruthy();
  });

  it("lets files:all read every owner's jobs", async () => {
    await insertJob({
      id: "tray-admin-view",
      userId: bob.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/admin/f.png" } },
    });

    const res = await list(adminToken);
    const body = JSON.parse(res.body);
    expect(body.jobs.some((job: { jobId: string }) => job.jobId === "tray-admin-view")).toBe(true);
  });

  it("rejects a limit above the page cap instead of clamping", async () => {
    const res = await list(alice.token, "?limit=500");
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("VALIDATION_ERROR");
  });

  it("counts only listable rows in total", async () => {
    await insertJob({
      id: "tray-count-parent",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/c/f.png" } },
    });
    await insertJob({
      id: "tray-count-child",
      userId: alice.userId,
      type: "batch-child",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 100, result: { downloadUrl: "/api/v1/download/c/f.png" } },
    });

    const body = JSON.parse((await list(alice.token)).body);
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(like(schema.jobs.id, `${PREFIX}count-%`));
    expect(count).toBe(2);
    expect(body.total).toBe(1);
  });
});

/**
 * The history page (#1058). Same endpoint, `includeExpired=true`: finished rows
 * stay listed after the sweep so the page can say where a result went, plus the
 * status and tool filters and the facet list behind them.
 */
describe("GET /api/v1/jobs history view", () => {
  const result = {
    progress: { percent: 100, result: { downloadUrl: "/api/v1/download/hist/f.png" } },
  };

  it("keeps swept and out-of-window rows, flagged, without a stale download URL", async () => {
    const maxAgeMs = await getMaxAgeMs();
    const tooOld = maxAgeMs > 0 ? new Date(Date.now() - maxAgeMs - 3_600_000) : null;

    await insertJob({
      id: "tray-hist-fresh",
      userId: alice.userId,
      toolId: "resize",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });
    await insertJob({
      id: "tray-hist-swept",
      userId: alice.userId,
      toolId: "crop",
      createdAt: minutesAgo(2),
      completedAt: minutesAgo(2),
      purgedAt: hoursAgo(1),
      ...result,
    });
    if (tooOld) {
      await insertJob({
        id: "tray-hist-ancient",
        userId: alice.userId,
        toolId: "rotate",
        createdAt: tooOld,
        completedAt: tooOld,
        ...result,
      });
    }

    const body = JSON.parse((await list(alice.token, "?includeExpired=true")).body);
    const byId = new Map(
      (body.jobs as Array<{ jobId: string; swept: boolean; result?: { downloadUrl: string } }>).map(
        (job) => [job.jobId, job],
      ),
    );

    expect(byId.get("tray-hist-fresh")?.swept).toBe(false);
    expect(byId.get("tray-hist-fresh")?.result?.downloadUrl).toBe("/api/v1/download/hist/f.png");
    expect(byId.get("tray-hist-swept")?.swept).toBe(true);
    // The row survives the sweep, the link does not: the bytes are gone.
    expect(byId.get("tray-hist-swept")?.result).toBeUndefined();
    if (tooOld) {
      expect(byId.get("tray-hist-ancient")?.swept).toBe(false);
    }

    // The tray's own view still hides both, unchanged by the new flag.
    const trayIds = JSON.parse((await list(alice.token)).body).jobs.map(
      (job: { jobId: string }) => job.jobId,
    );
    expect(trayIds).not.toContain("tray-hist-swept");
    expect(trayIds).not.toContain("tray-hist-ancient");
  });

  it("lists failed runs with their error, which the tray leaves out", async () => {
    await insertJob({
      id: "tray-hist-failed",
      userId: alice.userId,
      status: "failed",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      progress: { percent: 60 },
      error: { message: "Sharp failed to decode the image", code: "CORRUPT_INPUT" },
    });

    const tray = JSON.parse((await list(alice.token)).body);
    expect(tray.jobs.map((job: { jobId: string }) => job.jobId)).not.toContain("tray-hist-failed");

    const history = JSON.parse((await list(alice.token, "?includeExpired=true")).body);
    const failed = history.jobs.find((job: { jobId: string }) => job.jobId === "tray-hist-failed");
    expect(failed.status).toBe("failed");
    expect(failed.error.message).toContain("Sharp failed");
    // The web app translates a stored failure from its code.
    expect(failed.error.code).toBe("CORRUPT_INPUT");
    expect(failed.swept).toBe(false);
  });

  it("filters by status, alone and inside the history view", async () => {
    await insertJob({
      id: "tray-hist-run",
      userId: alice.userId,
      status: "processing",
      createdAt: minutesAgo(4),
      progress: { percent: 25 },
    });
    await insertJob({
      id: "tray-hist-done",
      userId: alice.userId,
      status: "completed",
      createdAt: minutesAgo(3),
      completedAt: minutesAgo(3),
      ...result,
    });
    await insertJob({
      id: "tray-hist-canceled",
      userId: alice.userId,
      status: "canceled",
      createdAt: minutesAgo(2),
      completedAt: minutesAgo(2),
      ...result,
    });
    await insertJob({
      id: "tray-hist-broken",
      userId: alice.userId,
      status: "failed",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      error: { message: "bad input" },
    });

    const ids = async (query: string) =>
      JSON.parse((await list(alice.token, query)).body).jobs.map(
        (job: { jobId: string }) => job.jobId,
      );

    expect(await ids("?includeExpired=true&status=running")).toEqual(["tray-hist-run"]);
    expect(await ids("?includeExpired=true&status=completed")).toEqual(["tray-hist-done"]);
    expect(await ids("?includeExpired=true&status=canceled")).toEqual(["tray-hist-canceled"]);
    expect(await ids("?includeExpired=true&status=failed")).toEqual(["tray-hist-broken"]);
    // The tray's status filter only ever sees its own window.
    expect(await ids("?status=failed")).toEqual([]);
  });

  it("filters by tool and rejects an unknown status", async () => {
    await insertJob({
      id: "tray-hist-resize",
      userId: alice.userId,
      toolId: "resize",
      createdAt: minutesAgo(2),
      completedAt: minutesAgo(2),
      ...result,
    });
    await insertJob({
      id: "tray-hist-crop",
      userId: alice.userId,
      toolId: "crop",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });

    const body = JSON.parse((await list(alice.token, "?includeExpired=true&toolId=resize")).body);
    expect(body.jobs.map((job: { jobId: string }) => job.jobId)).toEqual(["tray-hist-resize"]);
    expect(body.total).toBe(1);

    const rejected = await list(alice.token, "?status=pending");
    expect(rejected.statusCode).toBe(400);
    expect(JSON.parse(rejected.body).code).toBe("VALIDATION_ERROR");
  });

  it("paginates within a filter and reports the filtered total", async () => {
    for (let i = 0; i < 3; i++) {
      await insertJob({
        id: `${PREFIX}hist-page-${i}`,
        userId: alice.userId,
        toolId: "resize",
        createdAt: minutesAgo(6 - i),
        completedAt: minutesAgo(6 - i),
        ...result,
      });
    }
    await insertJob({
      id: "tray-hist-page-other",
      userId: alice.userId,
      toolId: "crop",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });

    const first = JSON.parse(
      (await list(alice.token, "?includeExpired=true&toolId=resize&page=1&limit=2")).body,
    );
    expect(first.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([
      "tray-hist-page-2",
      "tray-hist-page-1",
    ]);
    expect(first.total).toBe(3);

    const second = JSON.parse(
      (await list(alice.token, "?includeExpired=true&toolId=resize&page=2&limit=2")).body,
    );
    expect(second.jobs.map((job: { jobId: string }) => job.jobId)).toEqual(["tray-hist-page-0"]);
    expect(second.total).toBe(3);
  });

  it("scopes the history view to the caller, and to everyone with files:all", async () => {
    await insertJob({
      id: "tray-hist-mine",
      userId: alice.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      purgedAt: hoursAgo(1),
      ...result,
    });
    await insertJob({
      id: "tray-hist-theirs",
      userId: bob.userId,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });
    // userId is nullable: an orphaned row must not leak to everyone.
    await insertJob({
      id: "tray-hist-orphan",
      userId: null,
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });

    const mine = JSON.parse((await list(alice.token, "?includeExpired=true")).body);
    expect(mine.jobs.map((job: { jobId: string }) => job.jobId)).toEqual(["tray-hist-mine"]);

    const everyone = JSON.parse((await list(adminToken, "?includeExpired=true")).body);
    const adminIds = everyone.jobs.map((job: { jobId: string }) => job.jobId);
    expect(adminIds).toContain("tray-hist-mine");
    expect(adminIds).toContain("tray-hist-theirs");
  });

  it("returns the retention window and the caller's tool facet", async () => {
    const maxAgeMs = await getMaxAgeMs();
    await insertJob({
      id: "tray-hist-facet-resize",
      userId: alice.userId,
      toolId: "resize",
      createdAt: minutesAgo(2),
      completedAt: minutesAgo(2),
      ...result,
    });
    await insertJob({
      id: "tray-hist-facet-crop",
      userId: bob.userId,
      toolId: "crop",
      createdAt: minutesAgo(1),
      completedAt: minutesAgo(1),
      ...result,
    });

    const body = JSON.parse((await list(alice.token, "?includeExpired=true")).body);
    expect(body.retentionHours).toBe(Math.round(maxAgeMs / 3_600_000));
    expect(body.toolIds).toEqual(["resize"]);
  });
});

describe("GET /api/v1/jobs/:jobId/restore and inputs", () => {
  const createdPrefixes: string[] = [];

  afterEach(async () => {
    while (createdPrefixes.length > 0) {
      const prefix = createdPrefixes.pop();
      if (prefix) await deletePrefix(prefix).catch(() => {});
    }
  });

  it("returns settings, input references, and result for an owned job and streams the upload", async () => {
    const jobId = "tray-restore-resize";
    const uploadKey = `uploads/${jobId}/sample.png`;
    const sampleBytes = Buffer.from("fake-png-bytes");
    await putObject(uploadKey, sampleBytes);
    createdPrefixes.push(`uploads/${jobId}/`);

    await insertJob({
      id: jobId,
      userId: alice.userId,
      toolId: "resize",
      type: "tool",
      status: "completed",
      settings: { width: 120, fit: "contain", clientJobId: "client-1" },
      inputRefs: [uploadKey],
      progress: {
        percent: 100,
        result: {
          downloadUrl: `/api/v1/download/${jobId}/sample_resized.png`,
          originalSize: sampleBytes.length,
          processedSize: 8,
          savedFileId: "lib-123",
          warnings: ["Aspect ratio preserved"],
        },
      },
      completedAt: minutesAgo(1),
    });

    const restoreRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}/restore`,
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(restoreRes.statusCode).toBe(200);
    const body = JSON.parse(restoreRes.body);
    expect(body).toMatchObject({
      jobId,
      toolId: "resize",
      swept: false,
      settings: { width: 120, fit: "contain" },
      inputs: [
        {
          index: 0,
          filename: "sample.png",
          url: `/api/v1/jobs/${jobId}/inputs/0`,
          size: sampleBytes.length,
        },
      ],
      result: {
        downloadUrl: `/api/v1/download/${jobId}/sample_resized.png`,
        originalSize: sampleBytes.length,
        processedSize: 8,
        savedFileId: "lib-123",
        warnings: ["Aspect ratio preserved"],
      },
    });
    expect(body.settings).not.toHaveProperty("clientJobId");

    const inputRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}/inputs/0`,
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(inputRes.statusCode).toBe(200);
    expect(inputRes.rawPayload).toEqual(sampleBytes);

    const foreignRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}/restore`,
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(foreignRes.statusCode).toBe(404);

    const foreignInputRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}/inputs/0`,
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(foreignInputRes.statusCode).toBe(404);

    const adminRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}/inputs/0`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.statusCode).toBe(200);
  });

  it("loads ordered pipeline steps and strips redacted password placeholders", async () => {
    const pipeId = "tray-restore-pipe";
    await insertJob({
      id: pipeId,
      userId: alice.userId,
      toolId: "pipeline",
      type: "pipeline",
      status: "completed",
      settings: { stepCount: 2, clientJobId: "c-pipe" },
      progress: {
        percent: 100,
        result: { downloadUrl: `/api/v1/download/${pipeId}/out.png`, steps: [] },
      },
      completedAt: minutesAgo(1),
    });
    await insertJob({
      id: `${pipeId}-s0`,
      userId: alice.userId,
      toolId: "resize",
      type: "pipeline-step",
      status: "completed",
      settings: { width: 80 },
      completedAt: minutesAgo(1),
    });
    await insertJob({
      id: `${pipeId}-s1`,
      userId: alice.userId,
      toolId: "compress",
      type: "pipeline-step",
      status: "completed",
      settings: { mode: "quality", quality: 70 },
      completedAt: minutesAgo(1),
    });

    const pipeRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${pipeId}/restore`,
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(pipeRes.statusCode).toBe(200);
    expect(JSON.parse(pipeRes.body).pipelineSteps).toEqual([
      { toolId: "resize", settings: { width: 80 } },
      { toolId: "compress", settings: { mode: "quality", quality: 70 } },
    ]);

    const secretId = "tray-restore-protect";
    await insertJob({
      id: secretId,
      userId: alice.userId,
      toolId: "protect-pdf",
      type: "tool",
      status: "completed",
      settings: { userPassword: "<redacted>", allowPrint: true },
      progress: { percent: 100, result: { downloadUrl: `/api/v1/download/${secretId}/out.pdf` } },
      completedAt: minutesAgo(1),
    });
    const secretRes = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${secretId}/restore`,
      headers: { authorization: `Bearer ${alice.token}` },
    });
    expect(secretRes.statusCode).toBe(200);
    expect(JSON.parse(secretRes.body).settings).toEqual({ allowPrint: true });
  });
});
