import { like, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../apps/api/src/db/index.js";
import { getMaxAgeMs } from "../../apps/api/src/lib/cleanup.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "./test-server.js";

const PREFIX = "tray-";

let testApp: TestApp;
let adminToken: string;
let alice: { token: string; userId: string };
let bob: { token: string; userId: string };
let basis: Date;

/** A jobs row shaped like one the route should consider a parent. */
async function insertJob(
  overrides: Partial<typeof schema.jobs.$inferInsert> & { id: string; userId: string },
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

function list(token: string, query = ""): ReturnType<TestApp["app"]["inject"]> {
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
