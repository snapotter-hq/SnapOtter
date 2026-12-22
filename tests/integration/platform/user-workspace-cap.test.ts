/**
 * MAX_WORKSPACE_PER_USER_GB. The workspace cap covers the whole instance, so
 * one user could fill it and get everyone else refused.
 */
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../fixtures/index.js";

const { buildTestApp, createMultipartPayload, loginAsAdmin } = await import("../test-server.js");
const { db, schema } = await import("../../../apps/api/src/db/index.js");
const { env } = await import("../../../apps/api/src/config.js");
const { storesTemporaryFiles, userWorkspaceBytes } = await import(
  "../../../apps/api/src/plugins/user-workspace-cap.js"
);

import type { TestApp } from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const KB = 1024;
/** 100 KB: room for one small request, not for the files seeded below. */
const CAP_GB = (100 * KB) / 1024 ** 3;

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
const originalCap = env.MAX_WORKSPACE_PER_USER_GB;
let seeded: string[] = [];

/** Store `bytes` for a job. `dir` defaults to the job's own id. */
async function store(
  userId: string,
  bytes: number,
  opts: { prefix?: "uploads" | "outputs"; suffix?: string; purged?: boolean } = {},
) {
  const id = randomUUID();
  await db.insert(schema.jobs).values({
    id,
    userId,
    toolId: "resize",
    pool: "image",
    type: "tool",
    status: "completed",
    inputRefs: [],
    settings: {},
    ...(opts.purged && { purgedAt: new Date() }),
  });
  seeded.push(id);
  const dir = join(env.WORKSPACE_PATH, opts.prefix ?? "outputs", `${id}${opts.suffix ?? ""}`);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "f.bin"), Buffer.alloc(bytes));
  return dir;
}

let dirs: string[] = [];

async function post(url: string, parts: Parameters<typeof createMultipartPayload>[0]) {
  const { body, contentType } = createMultipartPayload(parts);
  return testApp.app.inject({
    method: "POST",
    url,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": contentType,
      "content-length": String(body.length),
    },
    body,
  });
}

beforeAll(async () => {
  testApp = await buildTestApp();
  token = await loginAsAdmin(testApp.app);
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.username, "admin"));
  adminId = admin.id;
  otherId = randomUUID();
  await db.insert(schema.users).values({
    id: otherId,
    username: `cap-${otherId.slice(0, 8)}`,
    role: "user",
    team: admin.team,
  });
});

beforeEach(() => {
  env.MAX_WORKSPACE_PER_USER_GB = CAP_GB;
});

afterEach(async () => {
  env.MAX_WORKSPACE_PER_USER_GB = originalCap;
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  if (seeded.length > 0) await db.delete(schema.jobs).where(inArray(schema.jobs.id, seeded));
  dirs = [];
  seeded = [];
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("userWorkspaceBytes", () => {
  it("adds up the user's inputs, results and derived job folders, and nobody else's", async () => {
    const before = await userWorkspaceBytes(adminId);
    dirs.push(
      await store(adminId, 3 * KB, { prefix: "uploads" }),
      await store(adminId, 5 * KB),
      await store(adminId, 7 * KB, { suffix: "-f2-s1" }),
      await store(otherId, 90 * KB),
      await store(adminId, 40 * KB, { purged: true }),
    );
    expect((await userWorkspaceBytes(adminId)) - before).toBe(15 * KB);
    expect(await userWorkspaceBytes(otherId)).toBe(90 * KB);
  });
});

describe("MAX_WORKSPACE_PER_USER_GB", () => {
  const ROUTES: Array<[string, string, Parameters<typeof createMultipartPayload>[0]]> = [
    ["a single tool", "/api/v1/tools/image/resize", [file, resize]],
    ["a batch", "/api/v1/tools/image/resize/batch", [file, resize]],
    ["a pipeline", "/api/v1/pipeline/execute", [file, pipeline]],
    ["a pipeline batch", "/api/v1/pipeline/batch", [file, pipeline]],
    ["an upload", "/api/v1/upload", [file]],
  ];

  for (const [name, url, parts] of ROUTES) {
    it(`refuses ${name} from a user over the cap`, async () => {
      dirs.push(await store(adminId, 101 * KB));
      const res = await post(url, parts);
      expect(res.statusCode, res.body.slice(0, 300)).toBe(429);
      expect(JSON.parse(res.body).code).toBe("user-workspace-cap");
    });
  }

  it("counts the size of the new request", async () => {
    dirs.push(await store(adminId, 60 * KB));
    const big = { ...file, name: "file", content: Buffer.alloc(60 * KB) };
    const res = await post("/api/v1/upload", [big]);
    expect(res.statusCode).toBe(429);
  });

  it("does not hold another user's files against you", async () => {
    dirs.push(await store(otherId, 500 * KB));
    const held = await userWorkspaceBytes(adminId);
    env.MAX_WORKSPACE_PER_USER_GB = (held + 100 * KB) / 1024 ** 3;
    const res = await post("/api/v1/tools/image/resize", [file, resize]);
    expect([200, 202], res.body.slice(0, 300)).toContain(res.statusCode);
  });

  it("is off at 0", async () => {
    env.MAX_WORKSPACE_PER_USER_GB = 0;
    dirs.push(await store(adminId, 500 * KB));
    const res = await post("/api/v1/tools/image/resize", [file, resize]);
    expect([200, 202], res.body.slice(0, 300)).toContain(res.statusCode);
  });

  it("leaves requests that store no temporary files alone", async () => {
    dirs.push(await store(adminId, 500 * KB));
    const res = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/jobs",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("storesTemporaryFiles", () => {
  it.each([
    ["POST", "/api/v1/tools/:section/:toolId/batch", true],
    ["POST", "/api/v1/tools/image/ocr", true],
    ["POST", "/api/v1/fetch-urls", true],
    ["GET", "/api/v1/tools/image/ocr", false],
    ["POST", "/api/v1/jobs/:jobId/cancel", false],
    ["POST", "/api/v1/pipeline/save", false],
    ["POST", undefined, false],
  ])("%s %s -> %s", (method, url, expected) => {
    expect(storesTemporaryFiles(method, url)).toBe(expected);
  });
});
