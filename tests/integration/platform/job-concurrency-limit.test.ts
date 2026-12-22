/**
 * maxConcurrentJobsPerUser on every route that queues work. Batches, pipelines
 * and the custom AI routes used to skip it, so one user could fill the queues.
 */
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";

const { buildTestApp, createMultipartPayload, loginAsAdmin } = await import("../test-server.js");
const { db, schema } = await import("../../../apps/api/src/db/index.js");

import type { TestApp } from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const SETTING = "maxConcurrentJobsPerUser";
const file = { name: "file", filename: "a.png", contentType: "image/png", content: PNG };
const resize = { name: "settings", content: JSON.stringify({ width: 50 }) };
const pipeline = {
  name: "pipeline",
  content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 50 } }] }),
};

let testApp: TestApp;
let adminId: string;
let otherId: string;
let token: string;
let seeded: string[] = [];

async function seed(userId: string, row: Partial<typeof schema.jobs.$inferInsert> = {}) {
  const id = row.id ?? randomUUID();
  await db.insert(schema.jobs).values({
    id,
    userId,
    toolId: "resize",
    pool: "image",
    type: "tool",
    status: "processing",
    inputRefs: [],
    settings: {},
    ...row,
  });
  seeded.push(id);
  return id;
}

async function post(url: string, parts: Parameters<typeof createMultipartPayload>[0]) {
  const { body, contentType } = createMultipartPayload(parts);
  return testApp.app.inject({
    method: "POST",
    url,
    headers: { authorization: `Bearer ${token}`, "content-type": contentType },
    body,
  });
}

const adminJobIds = async () =>
  (
    await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.userId, adminId))
  ).map((row) => row.id);

beforeAll(async () => {
  testApp = await buildTestApp();
  token = await loginAsAdmin(testApp.app);
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.username, "admin"));
  adminId = admin.id;
  otherId = randomUUID();
  await db.insert(schema.users).values({
    id: otherId,
    username: `limit-${otherId.slice(0, 8)}`,
    role: "user",
    team: admin.team,
  });
});

beforeEach(async () => {
  await db
    .insert(schema.settings)
    .values({ key: SETTING, value: "1" })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: "1" } });
});

afterEach(async () => {
  await db.delete(schema.settings).where(eq(schema.settings.key, SETTING));
  if (seeded.length > 0) await db.delete(schema.jobs).where(inArray(schema.jobs.id, seeded));
  seeded = [];
});

const ROUTES: Array<[string, string, Parameters<typeof createMultipartPayload>[0]]> = [
  ["a single tool", "/api/v1/tools/image/resize", [file, resize]],
  ["a batch", "/api/v1/tools/image/resize/batch", [file, resize]],
  ["a pipeline", "/api/v1/pipeline/execute", [file, pipeline]],
  ["a pipeline batch", "/api/v1/pipeline/batch", [file, pipeline]],
  [
    "a custom AI route",
    "/api/v1/tools/image/ocr",
    [file, { name: "settings", content: JSON.stringify({ quality: "fast" }) }],
  ],
];

describe("maxConcurrentJobsPerUser", () => {
  for (const [name, url, parts] of ROUTES) {
    it(`refuses ${name} at the limit and queues nothing`, async () => {
      const running = await seed(adminId);
      const before = await adminJobIds();
      expect(before).toContain(running);

      const res = await post(url, parts);

      expect(res.statusCode, res.body).toBe(429);
      expect(res.body).toContain("Too many concurrent jobs");
      expect((await adminJobIds()).sort()).toEqual(before.sort());
    });
  }

  it("does not count another user's jobs or finished jobs", async () => {
    await seed(otherId);
    await seed(adminId, { status: "completed" });

    for (const [, url, parts] of ROUTES.slice(1, 4)) {
      const res = await post(url, parts);
      expect([200, 202], `${url}: ${res.body.slice(0, 300)}`).toContain(res.statusCode);
    }
  });

  it("lets a resent batch attach to the run that fills the limit", async () => {
    const parentId = await seed(adminId, { type: "batch", pool: "system" });
    const clientJobId = randomUUID();
    await seed(adminId, {
      id: clientJobId,
      toolId: null,
      type: "batch-alias",
      status: "completed",
      settings: { batchJobId: parentId, batchToolId: "resize" },
    });

    const res = await post("/api/v1/tools/image/resize/batch", [
      file,
      resize,
      { name: "clientJobId", content: clientJobId },
    ]);

    expect(res.statusCode, res.body).toBe(202);
  });
});
