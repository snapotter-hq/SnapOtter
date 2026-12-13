import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { RESULT_PAYLOAD_FILENAME } from "../../../apps/api/src/jobs/types.js";
import { deletePrefix, putObject } from "../../../apps/api/src/lib/object-storage.js";
import { hashShareToken } from "../../../apps/api/src/lib/result-share.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const OTHER = Buffer.from("a second result\n", "utf8");

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;
let adminUserId: string;
const jobIds: string[] = [];

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
  const [admin] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.username, "admin"));
  adminUserId = admin.id;
});

afterAll(async () => {
  if (jobIds.length > 0) {
    await db
      .delete(schema.resultShares)
      .where(inArray(schema.resultShares.jobId, jobIds))
      .catch(() => {});
    for (const jobId of jobIds) {
      await deletePrefix(`outputs/${jobId}/`).catch(() => {});
      await db
        .delete(schema.jobs)
        .where(eq(schema.jobs.id, jobId))
        .catch(() => {});
    }
  }
  await testApp.cleanup();
});

async function makeFinishedJob(options: {
  userId?: string;
  outputs?: string[];
  bytes?: Record<string, Buffer>;
  completedAt?: Date;
  deleteAfter?: Date | null;
}): Promise<string> {
  const jobId = randomUUID();
  const outputs = options.outputs ?? ["result.png"];
  const createdAt = options.completedAt ?? new Date();
  const outputRefs = outputs.map((name) => `outputs/${jobId}/${name}`);
  await db.insert(schema.jobs).values({
    id: jobId,
    userId: options.userId ?? adminUserId,
    toolId: "resize",
    type: "tool",
    status: "completed",
    outputRefs,
    progress: {
      percent: 100,
      result: { downloadUrl: `/api/v1/download/${jobId}/${encodeURIComponent(outputs[0])}` },
    },
    createdAt,
    completedAt: createdAt,
    deleteAfter: options.deleteAfter ?? null,
  });
  for (const name of outputs) {
    await putObject(
      `outputs/${jobId}/${name}`,
      options.bytes?.[name] ?? (name === "result.png" ? PNG : OTHER),
    );
  }
  jobIds.push(jobId);
  return jobId;
}

async function createShare(
  jobId: string,
  body: Record<string, unknown> = {},
  token = adminToken,
): Promise<{ statusCode: number; json: Record<string, unknown> }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/result-shares",
    headers: { authorization: `Bearer ${token}` },
    payload: {
      jobId,
      filename: "result.png",
      expiresIn: "24h",
      ...body,
    },
  });
  return { statusCode: res.statusCode, json: res.json() as Record<string, unknown> };
}

async function getShare(token: string, cookie?: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/shares/${token}`,
    headers: cookie ? { cookie } : undefined,
  });
}

async function downloadShare(token: string, cookie?: string) {
  return app.inject({
    method: "GET",
    url: `/api/v1/shares/${token}/download`,
    headers: cookie ? { cookie } : undefined,
  });
}

describe("result shares", () => {
  it("creates a link, stores only digests, resolves it, and downloads the one result", async () => {
    const jobId = await makeFinishedJob({});
    const created = await createShare(jobId);
    expect(created.statusCode).toBe(201);

    const token = String(created.json.token);
    const id = String(created.json.id);
    expect(created.json.path).toBe(`/s/${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [row] = await db.select().from(schema.resultShares).where(eq(schema.resultShares.id, id));
    expect(row.tokenHash).toBe(hashShareToken(token));
    expect(row.tokenHash).not.toContain(token);

    const meta = await getShare(token);
    expect(meta.statusCode).toBe(200);
    const info = meta.json() as Record<string, unknown>;
    expect(info).toMatchObject({
      requiresPassword: false,
      filename: "result.png",
      contentType: "image/png",
      previewable: true,
    });
    expect(info.downloadUrl).toBe(`/api/v1/shares/${token}/download`);
    expect(info.contentUrl).toBe(`/api/v1/shares/${token}/content`);

    const download = await downloadShare(token);
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toContain("attachment");
    expect(download.rawPayload.equals(PNG)).toBe(true);
  });

  it("returns the same 404 for unknown, expired, revoked, and swept links", async () => {
    const unknown = await getShare("a".repeat(43));
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ code: "NOT_FOUND" });

    const jobId = await makeFinishedJob({});
    const created = await createShare(jobId);
    const token = String(created.json.token);
    const id = String(created.json.id);

    await db
      .update(schema.resultShares)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.resultShares.id, id));
    const expired = await getShare(token);
    expect(expired.statusCode).toBe(404);

    const created2 = await createShare(jobId);
    const token2 = String(created2.json.token);
    const revoke = await app.inject({
      method: "DELETE",
      url: `/api/v1/result-shares/${created2.json.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(revoke.statusCode).toBe(200);
    expect((await getShare(token2)).statusCode).toBe(404);
    expect((await downloadShare(token2)).statusCode).toBe(404);

    const created3 = await createShare(jobId);
    const token3 = String(created3.json.token);
    await deletePrefix(`outputs/${jobId}/`);
    expect((await getShare(token3)).statusCode).toBe(404);
    expect((await downloadShare(token3)).statusCode).toBe(404);
  });

  it("checks the password, locks out repeated failures, and grants download only after unlock", async () => {
    const jobId = await makeFinishedJob({});
    const created = await createShare(jobId, { password: "s3cret-pass" });
    const token = String(created.json.token);

    const lockedMeta = await getShare(token);
    expect(lockedMeta.statusCode).toBe(200);
    expect(lockedMeta.json()).toMatchObject({ requiresPassword: true });
    expect(JSON.stringify(lockedMeta.json())).not.toContain("result.png");

    expect((await downloadShare(token)).statusCode).toBe(401);

    for (let attempt = 1; attempt <= 4; attempt++) {
      const wrong = await app.inject({
        method: "POST",
        url: `/api/v1/shares/${token}/unlock`,
        payload: { password: `wrong-${attempt}` },
      });
      expect(wrong.statusCode, `attempt ${attempt}`).toBe(401);
      expect(wrong.json()).toMatchObject({ code: "INVALID_PASSWORD" });
    }

    const fifth = await app.inject({
      method: "POST",
      url: `/api/v1/shares/${token}/unlock`,
      payload: { password: "wrong-5" },
    });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json()).toMatchObject({ code: "RATE_LIMITED" });

    const stillLocked = await app.inject({
      method: "POST",
      url: `/api/v1/shares/${token}/unlock`,
      payload: { password: "s3cret-pass" },
    });
    expect(stillLocked.statusCode).toBe(429);

    const [row] = await db
      .select()
      .from(schema.resultShares)
      .where(eq(schema.resultShares.tokenHash, hashShareToken(token)));
    await db
      .update(schema.resultShares)
      .set({ lockedUntil: new Date(Date.now() - 1000), failedAttempts: 0 })
      .where(eq(schema.resultShares.id, row.id));

    const unlocked = await app.inject({
      method: "POST",
      url: `/api/v1/shares/${token}/unlock`,
      payload: { password: "s3cret-pass" },
    });
    expect(unlocked.statusCode).toBe(200);
    const grant = unlocked.cookies.find((cookie) => cookie.name.startsWith("snapotter-share-"));
    expect(grant).toBeDefined();
    expect(grant?.httpOnly).toBe(true);

    const [afterUnlock] = await db
      .select()
      .from(schema.resultShares)
      .where(eq(schema.resultShares.id, row.id));
    expect(afterUnlock.accessTokenHash).toBe(hashShareToken(String(grant?.value)));

    const cookie = `${grant?.name}=${grant?.value}`;
    const meta = await getShare(token, cookie);
    expect(meta.statusCode).toBe(200);
    expect(meta.json()).toMatchObject({ requiresPassword: false, filename: "result.png" });

    const download = await downloadShare(token, cookie);
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(PNG)).toBe(true);
  });

  it("refuses another user's job and another user's link", async () => {
    const jobId = await makeFinishedJob({});
    const adminShare = await createShare(jobId);
    const token = String(adminShare.json.token);

    const other = await createUserAndLogin(app, "share-outside-user");
    const foreignCreate = await createShare(jobId, {}, other.token);
    expect(foreignCreate.statusCode).toBe(404);

    const foreignRevoke = await app.inject({
      method: "DELETE",
      url: `/api/v1/result-shares/${adminShare.json.id}`,
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(foreignRevoke.statusCode).toBe(404);

    // The owner's link is untouched and still public by token.
    expect((await getShare(token)).statusCode).toBe(200);
  });

  it("exposes exactly the one output the link was created for", async () => {
    const jobId = await makeFinishedJob({
      outputs: ["first.png", "second.txt"],
      bytes: { "first.png": PNG, "second.txt": OTHER },
    });

    const first = await createShare(jobId, { filename: "first.png" });
    expect(first.statusCode).toBe(201);
    expect((await downloadShare(String(first.json.token))).rawPayload.equals(PNG)).toBe(true);

    const second = await createShare(jobId, { filename: "second.txt" });
    expect(second.statusCode).toBe(201);
    expect((await downloadShare(String(second.json.token))).rawPayload.equals(OTHER)).toBe(true);

    const notAnOutput = await createShare(jobId, { filename: "third.png" });
    expect(notAnOutput.statusCode).toBe(404);

    const sidecar = await createShare(jobId, { filename: RESULT_PAYLOAD_FILENAME });
    expect(sidecar.statusCode).toBe(400);
  });

  it("clamps the link to the result's retention and never extends it", async () => {
    const deadline = new Date(Date.now() + 30 * 60 * 1000);
    const jobId = await makeFinishedJob({ deleteAfter: deadline });
    const created = await createShare(jobId, { expiresIn: "7d" });
    expect(created.statusCode).toBe(201);

    const expiresAt = new Date(String(created.json.expiresAt));
    expect(expiresAt.getTime()).toBeLessThanOrEqual(deadline.getTime());
    expect(created.json.clamped).toBe(true);

    const [job] = await db
      .select({ deleteAfter: schema.jobs.deleteAfter })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId));
    expect(job.deleteAfter?.getTime()).toBe(deadline.getTime());
  });

  it("refuses to create a link for an already expired result", async () => {
    const jobId = await makeFinishedJob({ deleteAfter: new Date(Date.now() - 60_000) });
    const created = await createShare(jobId);
    expect(created.statusCode).toBe(404);
    expect(created.json).toMatchObject({ code: "NOT_FOUND" });
  });
});
