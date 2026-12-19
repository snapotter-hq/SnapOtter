/**
 * Scheduled pipelines (#180): CRUD and ownership, the disabled-root refusal,
 * folder containment, overlap protection, and a real scheduled run over a
 * watch folder, including the second tick and move mode. The last block runs
 * the real migrator over a database that stops just before the table exists.
 */
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { getQueue, getScheduledRunsQueue } from "../../../apps/api/src/jobs/queues.js";
import {
  runScheduledPipeline,
  SCHEDULE_MAX_FILES_PER_RUN,
} from "../../../apps/api/src/jobs/scheduled-pipeline-run.js";
import {
  INTERRUPTED_RUN_ERROR,
  SCHEDULE_RUN_LEASE_MS,
  schedulerIdFor,
  syncAllScheduledPipelines,
} from "../../../apps/api/src/jobs/scheduled-pipelines.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);

let testApp: TestApp;
let adminToken: string;
let userToken: string;
let root: string;
let pipelineId: string;
let userPipelineId: string;
const originalRoot = env.WATCH_FOLDERS_ROOT;

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function createSchedule(token: string, overrides: Record<string, unknown> = {}) {
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/schedules",
    headers: auth(token),
    payload: {
      name: "Nightly",
      pipelineId,
      cronExpression: "0 2 * * *",
      timezone: "UTC",
      inputDir: `in-${randomUUID().slice(0, 8)}`,
      outputDir: `out-${randomUUID().slice(0, 8)}`,
      ...overrides,
    },
  });
}

/** Write a file that has already settled, as a finished copy would be. */
function put(dir: string, name: string, data: Buffer, ageMs = 60_000) {
  writeFileSync(join(dir, name), data);
  const when = new Date(Date.now() - ageMs);
  utimesSync(join(dir, name), when, when);
}

async function scheduleRow(id: string) {
  const [row] = await db
    .select()
    .from(schema.scheduledPipelines)
    .where(eq(schema.scheduledPipelines.id, id));
  return row;
}

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
  userToken = (await createUserAndLogin(testApp.app, "sched-user")).token;

  const saved = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/pipeline/save",
    headers: auth(adminToken),
    payload: { name: "shrink", steps: [{ toolId: "resize", settings: { width: 50 } }] },
  });
  expect(saved.statusCode).toBe(201);
  pipelineId = JSON.parse(saved.body).id;

  const userSaved = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/pipeline/save",
    headers: auth(userToken),
    payload: { name: "user shrink", steps: [{ toolId: "resize", settings: { width: 50 } }] },
  });
  expect(userSaved.statusCode).toBe(201);
  userPipelineId = JSON.parse(userSaved.body).id;
});

afterAll(async () => {
  (env as { WATCH_FOLDERS_ROOT: string }).WATCH_FOLDERS_ROOT = originalRoot;
  await testApp.cleanup();
});

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "snapotter-watch-")));
  (env as { WATCH_FOLDERS_ROOT: string }).WATCH_FOLDERS_ROOT = root;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("schedule routes (#180)", () => {
  it("creates, lists, updates, and deletes a schedule and its BullMQ scheduler", async () => {
    const created = await createSchedule(adminToken, { name: "  Nightly resize  " });
    expect(created.statusCode).toBe(201);
    const { schedule } = JSON.parse(created.body);
    expect(schedule).toMatchObject({
      name: "Nightly resize",
      pipelineName: "shrink",
      cronExpression: "0 2 * * *",
      processedAction: "skip",
      enabled: true,
      lastRunStatus: "idle",
    });
    expect(schedule.nextRunAt).toBeTruthy();
    // Both folders exist under the root now.
    expect(existsSync(join(root, schedule.inputDir))).toBe(true);
    expect(existsSync(join(root, schedule.outputDir))).toBe(true);
    expect(await getScheduledRunsQueue().getJobScheduler(schedulerIdFor(schedule.id))).toBeTruthy();

    const list = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/schedules",
      headers: auth(adminToken),
    });
    const listBody = JSON.parse(list.body);
    expect(listBody.watchFoldersEnabled).toBe(true);
    expect(listBody.schedules.map((s: { id: string }) => s.id)).toContain(schedule.id);

    const patched = await testApp.app.inject({
      method: "PATCH",
      url: `/api/v1/schedules/${schedule.id}`,
      headers: auth(adminToken),
      payload: { cronExpression: "*/15 * * * *", processedAction: "move" },
    });
    expect(patched.statusCode).toBe(200);
    expect(JSON.parse(patched.body).schedule).toMatchObject({
      cronExpression: "*/15 * * * *",
      processedAction: "move",
    });
    const scheduler = await getScheduledRunsQueue().getJobScheduler(schedulerIdFor(schedule.id));
    expect(scheduler?.pattern).toBe("*/15 * * * *");

    const paused = await testApp.app.inject({
      method: "PATCH",
      url: `/api/v1/schedules/${schedule.id}`,
      headers: auth(adminToken),
      payload: { enabled: false },
    });
    expect(JSON.parse(paused.body).schedule).toMatchObject({ enabled: false, nextRunAt: null });
    // BullMQ answers a removed scheduler with an empty record, not undefined.
    const removed = await getScheduledRunsQueue().getJobScheduler(schedulerIdFor(schedule.id));
    expect(removed?.pattern ?? null).toBeNull();

    const del = await testApp.app.inject({
      method: "DELETE",
      url: `/api/v1/schedules/${schedule.id}`,
      headers: auth(adminToken),
    });
    expect(del.statusCode).toBe(200);
    expect(await scheduleRow(schedule.id)).toBeUndefined();
  });

  it("keeps schedules private to their owner unless the caller has pipelines:all", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;

    const userList = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/schedules",
      headers: auth(userToken),
    });
    expect(JSON.parse(userList.body).schedules.map((s: { id: string }) => s.id)).not.toContain(
      created.id,
    );

    for (const [method, url, payload] of [
      ["PATCH", `/api/v1/schedules/${created.id}`, { name: "mine now" }],
      ["DELETE", `/api/v1/schedules/${created.id}`, undefined],
      ["POST", `/api/v1/schedules/${created.id}/run`, undefined],
    ] as const) {
      const res = await testApp.app.inject({ method, url, headers: auth(userToken), payload });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }

    // The admin holds pipelines:all, so another user's schedule is reachable.
    const userOwn = JSON.parse(
      (await createSchedule(userToken, { pipelineId: userPipelineId })).body,
    ).schedule;
    const adminDelete = await testApp.app.inject({
      method: "DELETE",
      url: `/api/v1/schedules/${userOwn.id}`,
      headers: auth(adminToken),
    });
    expect(adminDelete.statusCode).toBe(200);
  });

  it("answers 404 for an unknown schedule and for a pipeline the caller cannot see", async () => {
    const missing = await testApp.app.inject({
      method: "DELETE",
      url: `/api/v1/schedules/${randomUUID()}`,
      headers: auth(adminToken),
    });
    expect(missing.statusCode).toBe(404);

    const noPipeline = await createSchedule(adminToken, { pipelineId: randomUUID() });
    expect(noPipeline.statusCode).toBe(404);
  });

  it("keeps a user's folders inside their own folder, and the admin outside every user's", async () => {
    // The same words name different folders for different users.
    const adminOwn = JSON.parse(
      (await createSchedule(adminToken, { inputDir: "team-a/in", outputDir: "team-a/out" })).body,
    ).schedule;
    const userOwn = JSON.parse(
      (
        await createSchedule(userToken, {
          pipelineId: userPipelineId,
          inputDir: "team-a/in",
          outputDir: "team-a/out",
        })
      ).body,
    ).schedule;
    expect(adminOwn.inputDir).toBe("team-a/in");
    expect(userOwn.inputDir).toBe("team-a/in");
    expect(existsSync(join(root, "team-a", "in"))).toBe(true);
    expect(existsSync(join(root, "sched-user", "team-a", "in"))).toBe(true);

    // A user can't write a path out of their folder.
    for (const inputDir of ["../team-a/in", "/team-a/in", "a/../../b"]) {
      const res = await createSchedule(userToken, { pipelineId: userPipelineId, inputDir });
      expect(res.statusCode, inputDir).toBe(400);
    }
    expect(existsSync(join(root, "b"))).toBe(false);

    // The admin can't point a schedule into a folder a user's schedule uses.
    for (const overrides of [
      { inputDir: "sched-user/team-a/in", outputDir: "elsewhere/out" },
      { inputDir: "elsewhere/in", outputDir: "sched-user/team-a/out/deeper" },
      { inputDir: "sched-user", outputDir: "elsewhere/out" },
    ]) {
      const res = await createSchedule(adminToken, overrides);
      expect(res.statusCode, JSON.stringify(overrides)).toBe(400);
      expect(JSON.parse(res.body).code).toBe("WATCH_FOLDERS_OVERLAP");
    }
    expect(existsSync(join(root, "elsewhere"))).toBe(false);

    // The same user may still share their own folders between schedules.
    const again = await createSchedule(adminToken, {
      inputDir: "team-a/in",
      outputDir: "team-a/out2",
    });
    expect(again.statusCode).toBe(201);
  });

  it("creates a user's folders under their own folder, not the root", async () => {
    const created = JSON.parse(
      (await createSchedule(userToken, { pipelineId: userPipelineId })).body,
    ).schedule;
    const inDir = join(root, "sched-user", created.inputDir);
    const outDir = join(root, "sched-user", created.outputDir);
    expect(existsSync(inDir)).toBe(true);
    expect(existsSync(outDir)).toBe(true);
    expect(existsSync(join(root, created.inputDir))).toBe(false);
  });

  it("creates no folders when the pipeline is not found", async () => {
    const res = await createSchedule(adminToken, {
      pipelineId: randomUUID(),
      inputDir: "ghost-in",
      outputDir: "ghost-out",
    });
    expect(res.statusCode).toBe(404);
    expect(existsSync(join(root, "ghost-in"))).toBe(false);
  });

  it("reports a run whose lease lapsed as failed, and settles it at boot", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    await db
      .update(schema.scheduledPipelines)
      .set({
        lastRunStatus: "running",
        updatedAt: new Date(Date.now() - SCHEDULE_RUN_LEASE_MS - 1000),
      })
      .where(eq(schema.scheduledPipelines.id, created.id));

    const list = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/schedules",
      headers: auth(adminToken),
    });
    const listed = JSON.parse(list.body).schedules.find((x: { id: string }) => x.id === created.id);
    expect(listed).toMatchObject({ lastRunStatus: "failed", lastRunError: INTERRUPTED_RUN_ERROR });

    await syncAllScheduledPipelines();
    const row = await scheduleRow(created.id);
    expect(row.lastRunStatus).toBe("failed");
    expect(row.lastRunError).toBe(INTERRUPTED_RUN_ERROR);
  });

  it("moves a scheduler left on the system queue to the scheduled-runs queue at boot (#6378)", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const id = schedulerIdFor(created.id);
    await getQueue("system").upsertJobScheduler(
      id,
      { pattern: "* * * * *" },
      { name: "system:scheduled-pipeline", data: { scheduleId: created.id } as never },
    );

    await syncAllScheduledPipelines();

    // BullMQ answers a removed scheduler with an empty record, not undefined.
    expect((await getQueue("system").getJobScheduler(id))?.pattern ?? null).toBeNull();
    expect((await getScheduledRunsQueue().getJobScheduler(id))?.pattern).toBe(
      created.cronExpression,
    );
  });

  it("requires authentication", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/v1/schedules" });
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ["a 6-field cron", { cronExpression: "0 0 2 * * *" }, "INVALID_CRON"],
    ["an impossible date", { cronExpression: "0 0 31 2 *" }, "INVALID_CRON"],
    ["an unknown timezone", { timezone: "Mars/Olympus" }, "INVALID_TIMEZONE"],
    ["an absolute input path", { inputDir: "/etc" }, "INVALID_WATCH_FOLDER"],
    ["a parent segment", { outputDir: "a/../../b" }, "INVALID_WATCH_FOLDER"],
    ["a hidden folder", { inputDir: ".processed" }, "INVALID_WATCH_FOLDER"],
    ["identical folders", { inputDir: "same", outputDir: "same" }, "WATCH_FOLDERS_OVERLAP"],
    ["nested folders", { inputDir: "a", outputDir: "a/b" }, "WATCH_FOLDERS_OVERLAP"],
  ])("rejects %s with a documented code", async (_label, overrides, code) => {
    const res = await createSchedule(adminToken, overrides);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe(code);
  });

  it("rejects a folder that is a symlink leaving the root", async () => {
    const outside = mkdtempSync(join(tmpdir(), "snapotter-outside-"));
    try {
      symlinkSync(outside, join(root, "escape"));
      const res = await createSchedule(adminToken, { inputDir: "escape" });
      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).code).toBe("WATCH_FOLDER_SYMLINK");
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("refuses to create, edit, or run while WATCH_FOLDERS_ROOT is unset, but still lists and pauses", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    (env as { WATCH_FOLDERS_ROOT: string }).WATCH_FOLDERS_ROOT = "";

    const list = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/schedules",
      headers: auth(adminToken),
    });
    expect(list.statusCode).toBe(200);
    expect(JSON.parse(list.body).watchFoldersEnabled).toBe(false);

    const create = await createSchedule(adminToken);
    expect(create.statusCode).toBe(409);
    expect(JSON.parse(create.body).code).toBe("WATCH_FOLDERS_DISABLED");

    const edit = await testApp.app.inject({
      method: "PATCH",
      url: `/api/v1/schedules/${created.id}`,
      headers: auth(adminToken),
      payload: { name: "renamed" },
    });
    expect(edit.statusCode).toBe(409);

    const run = await testApp.app.inject({
      method: "POST",
      url: `/api/v1/schedules/${created.id}/run`,
      headers: auth(adminToken),
    });
    expect(run.statusCode).toBe(409);
    expect(JSON.parse(run.body).code).toBe("WATCH_FOLDERS_DISABLED");

    const pause = await testApp.app.inject({
      method: "PATCH",
      url: `/api/v1/schedules/${created.id}`,
      headers: auth(adminToken),
      payload: { enabled: false },
    });
    expect(pause.statusCode).toBe(200);

    // And the worker refuses a tick too, without touching the row.
    expect(await runScheduledPipeline(created.id, { manual: true })).toEqual({
      skipped: "watch-folders-disabled",
    });
  });

  it("queues a run now, and refuses one while the schedule is already running", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const queued = await testApp.app.inject({
      method: "POST",
      url: `/api/v1/schedules/${created.id}/run`,
      headers: auth(adminToken),
    });
    expect(queued.statusCode).toBe(200);
    expect(JSON.parse(queued.body)).toMatchObject({ queued: true, scheduleId: created.id });

    await db
      .update(schema.scheduledPipelines)
      .set({ lastRunStatus: "running", updatedAt: new Date() })
      .where(eq(schema.scheduledPipelines.id, created.id));
    const again = await testApp.app.inject({
      method: "POST",
      url: `/api/v1/schedules/${created.id}/run`,
      headers: auth(adminToken),
    });
    expect(again.statusCode).toBe(409);
    expect(JSON.parse(again.body).code).toBe("SCHEDULE_RUNNING");
  });
});

describe("scheduled runs over a watch folder (#180)", () => {
  it("processes a new file, writes the output atomically, and skips it on the second tick", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const inDir = join(root, created.inputDir);
    const outDir = join(root, created.outputDir);
    put(inDir, "photo.png", PNG);
    put(inDir, ".hidden.png", PNG);
    mkdirSync(join(inDir, "nested"));
    put(join(inDir, "nested"), "deep.png", PNG);

    const first = await runScheduledPipeline(created.id);
    expect(first).toMatchObject({ status: "completed", processed: 1, failed: 0 });
    expect(readdirSync(outDir)).toEqual(["photo.png"]);
    expect(readFileSync(join(outDir, "photo.png")).length).toBeGreaterThan(0);
    // Originals stay put in skip mode.
    expect(existsSync(join(inDir, "photo.png"))).toBe(true);

    const row = await scheduleRow(created.id);
    expect(row.lastRunStatus).toBe("completed");
    expect(row.lastRunProcessedCount).toBe(1);
    expect(row.lastRunError).toBeNull();
    expect(row.lastRunAt).toBeTruthy();
    expect(row.nextRunAt).toBeTruthy();
    expect(Object.keys(row.processedFiles)).toEqual(["photo.png"]);

    const second = await runScheduledPipeline(created.id);
    expect(second).toMatchObject({ status: "completed", processed: 0, failed: 0 });
    expect(readdirSync(outDir)).toEqual(["photo.png"]);

    // Replacing the file with different content runs it again.
    put(inDir, "photo.png", PNG, 30_000);
    const third = await runScheduledPipeline(created.id);
    expect(third).toMatchObject({ processed: 1 });
  });

  it("moves originals into .processed in move mode", async () => {
    const created = JSON.parse(
      (await createSchedule(adminToken, { processedAction: "move" })).body,
    ).schedule;
    const inDir = join(root, created.inputDir);
    put(inDir, "a.png", PNG);
    put(inDir, "b.png", PNG);

    const run = await runScheduledPipeline(created.id);
    expect(run).toMatchObject({ status: "completed", processed: 2 });
    expect(readdirSync(join(root, created.outputDir)).sort()).toEqual(["a.png", "b.png"]);
    expect(readdirSync(inDir).filter((n) => !n.startsWith("."))).toEqual([]);
    expect(readdirSync(join(inDir, ".processed")).sort()).toEqual(["a.png", "b.png"]);

    const again = await runScheduledPipeline(created.id);
    expect(again).toMatchObject({ processed: 0 });
  });

  it("records a per-file failure on the row and keeps going", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const inDir = join(root, created.inputDir);
    put(inDir, "broken.png", Buffer.from("not an image at all"));
    put(inDir, "good.png", PNG);

    const run = await runScheduledPipeline(created.id);
    expect(run).toMatchObject({ status: "failed", processed: 1, failed: 1 });
    const row = await scheduleRow(created.id);
    expect(row.lastRunStatus).toBe("failed");
    expect(row.lastRunError).toContain("broken.png");
    expect(readdirSync(join(root, created.outputDir))).toEqual(["good.png"]);
  });

  it("keeps both results when two inputs would write the same output name (#6377)", async () => {
    const saved = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/pipeline/save",
      headers: auth(adminToken),
      payload: { name: "to webp", steps: [{ toolId: "convert", settings: { format: "webp" } }] },
    });
    expect(saved.statusCode).toBe(201);
    const created = JSON.parse(
      (await createSchedule(adminToken, { pipelineId: JSON.parse(saved.body).id })).body,
    ).schedule;
    const inDir = join(root, created.inputDir);
    put(inDir, "photo.png", PNG);
    put(inDir, "photo.jpg", await sharp(PNG).jpeg().toBuffer());

    const run = await runScheduledPipeline(created.id);
    expect(run).toMatchObject({ status: "completed", processed: 2, failed: 0 });
    expect(readdirSync(join(root, created.outputDir)).sort()).toEqual([
      "photo-2.webp",
      "photo.webp",
    ]);
  });

  it("does not let files that always fail starve later files (#6377)", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const inDir = join(root, created.inputDir);
    for (let i = 0; i < SCHEDULE_MAX_FILES_PER_RUN; i++) {
      put(inDir, `bad-${String(i).padStart(3, "0")}.png`, Buffer.from("not an image at all"));
    }
    put(inDir, "zzz-good.png", PNG);

    const run = await runScheduledPipeline(created.id);
    expect(run).toMatchObject({
      status: "failed",
      processed: 1,
      failed: SCHEDULE_MAX_FILES_PER_RUN,
    });
    expect(readdirSync(join(root, created.outputDir))).toEqual(["zzz-good.png"]);
  });

  it("leaves a file that is still being written for the next tick", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    const inDir = join(root, created.inputDir);
    put(inDir, "settled.png", PNG);
    put(inDir, "copying.png", PNG, 0);

    expect(await runScheduledPipeline(created.id)).toMatchObject({ processed: 1 });
    expect(readdirSync(join(root, created.outputDir))).toEqual(["settled.png"]);

    utimesSync(
      join(inDir, "copying.png"),
      new Date(Date.now() - 60_000),
      new Date(Date.now() - 60_000),
    );
    expect(await runScheduledPipeline(created.id)).toMatchObject({ processed: 1 });
    expect(readdirSync(join(root, created.outputDir)).sort()).toEqual([
      "copying.png",
      "settled.png",
    ]);
  });

  it("moves the exact file it processed when a name has a leading space", async () => {
    const created = JSON.parse(
      (await createSchedule(adminToken, { processedAction: "move" })).body,
    ).schedule;
    const inDir = join(root, created.inputDir);
    put(inDir, " a.png", PNG);

    expect(await runScheduledPipeline(created.id)).toMatchObject({
      status: "completed",
      processed: 1,
    });
    expect(readdirSync(join(inDir, ".processed"))).toEqual([" a.png"]);
    expect(readdirSync(inDir).filter((n) => !n.startsWith("."))).toEqual([]);
  });

  it("never runs one schedule twice at once, and takes over a lapsed lease", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    put(join(root, created.inputDir), "p.png", PNG);

    await db
      .update(schema.scheduledPipelines)
      .set({ lastRunStatus: "running", updatedAt: new Date() })
      .where(eq(schema.scheduledPipelines.id, created.id));
    expect(await runScheduledPipeline(created.id)).toEqual({ skipped: "not-claimed" });
    expect(readdirSync(join(root, created.outputDir))).toEqual([]);

    await db
      .update(schema.scheduledPipelines)
      .set({ updatedAt: new Date(Date.now() - SCHEDULE_RUN_LEASE_MS - 1000) })
      .where(eq(schema.scheduledPipelines.id, created.id));
    expect(await runScheduledPipeline(created.id)).toMatchObject({ processed: 1 });
  });

  it("does not run a disabled schedule on its tick, but does on Run now", async () => {
    const created = JSON.parse(
      (await createSchedule(adminToken, { enabled: false })).body,
    ).schedule;
    put(join(root, created.inputDir), "p.png", PNG);

    expect(await runScheduledPipeline(created.id)).toEqual({ skipped: "not-claimed" });
    expect(await runScheduledPipeline(created.id, { manual: true })).toMatchObject({
      processed: 1,
    });
  });

  it("fails the run before touching any file when the owner has lost a tool", async () => {
    const created = JSON.parse((await createSchedule(adminToken)).body).schedule;
    put(join(root, created.inputDir), "p.png", PNG);
    await db
      .update(schema.pipelines)
      .set({ steps: [{ toolId: "no-such-tool", settings: {} }] })
      .where(eq(schema.pipelines.id, pipelineId));
    try {
      const run = await runScheduledPipeline(created.id);
      expect(run).toMatchObject({ status: "failed", processed: 0 });
      expect((await scheduleRow(created.id)).lastRunStatus).toBe("failed");
      expect(readdirSync(join(root, created.outputDir))).toEqual([]);
    } finally {
      await db
        .update(schema.pipelines)
        .set({ steps: [{ toolId: "resize", settings: { width: 50 } }] })
        .where(eq(schema.pipelines.id, pipelineId));
    }
  });
});

describe("migration 0019: scheduled_pipelines (#180)", () => {
  const MIGRATIONS = join(process.cwd(), "apps/api/drizzle");
  const { TEST_PG_BASE_URL: baseUrl } = process.env as Record<string, string>;
  let folder: string;
  let dbName: string;
  let pool: pg.Pool;

  beforeAll(() => {
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta/_journal.json"), "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const target = journal.entries.find((e) => e.tag.endsWith("_scheduled_pipelines"));
    if (!target) throw new Error("no *_scheduled_pipelines migration");
    folder = mkdtempSync(join(tmpdir(), "snapotter-pre-schedules-"));
    mkdirSync(join(folder, "meta"));
    const kept = journal.entries.filter((e) => e.idx < target.idx);
    for (const e of kept) cpSync(join(MIGRATIONS, `${e.tag}.sql`), join(folder, `${e.tag}.sql`));
    writeFileSync(
      join(folder, "meta/_journal.json"),
      JSON.stringify({ ...journal, entries: kept }),
    );
  });

  afterAll(async () => {
    await pool?.end();
    if (dbName) {
      const admin = new pg.Client({ connectionString: baseUrl });
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
      await admin.end();
    }
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("applies on top of every earlier migration and keeps existing rows", async () => {
    dbName = `snapotter_test_sched_${process.pid}_${randomUUID().slice(0, 8).replace(/-/g, "")}`;
    const admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(baseUrl);
    url.pathname = `/${dbName}`;
    pool = new pg.Pool({ connectionString: url.toString(), max: 1 });

    await migrate(drizzle(pool), { migrationsFolder: folder });
    await pool.query(
      "INSERT INTO users (id, username, created_at, updated_at) VALUES ('u1', 'u1', now(), now())",
    );
    await pool.query(
      `INSERT INTO pipelines (id, name, steps, user_id, created_at) VALUES ('p1', 'p', '[]'::jsonb, 'u1', now())`,
    );
    const before = await pool.query("SELECT to_regclass('scheduled_pipelines') AS t");
    expect(before.rows[0].t).toBeNull();

    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });

    await pool.query(
      `INSERT INTO scheduled_pipelines (id, user_id, pipeline_id, name, cron_expression, input_dir, output_dir, created_at)
       VALUES ('s1', 'u1', 'p1', 'n', '0 2 * * *', 'in', 'out', now())`,
    );
    const { rows } = await pool.query(
      "SELECT timezone, processed_action, enabled, last_run_status, last_run_processed_count, processed_files FROM scheduled_pipelines",
    );
    expect(rows[0]).toMatchObject({
      timezone: "UTC",
      processed_action: "skip",
      enabled: true,
      last_run_status: "idle",
      last_run_processed_count: 0,
      processed_files: {},
    });

    // Deleting the pipeline removes its schedules.
    await pool.query("DELETE FROM pipelines WHERE id = 'p1'");
    expect((await pool.query("SELECT 1 FROM scheduled_pipelines")).rowCount).toBe(0);
  });
});
