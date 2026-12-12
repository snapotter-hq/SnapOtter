/**
 * Soft delete and restore for library files (#5436).
 *
 * DELETE /api/v1/files trashes whole version chains, POST /api/v1/files/restore
 * brings them back, and the purge job removes what outlives the grace period.
 */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { libraryTrashPurgeJob } from "../../../apps/api/src/jobs/library-trash-purge.js";
import { storageReconciliationJob } from "../../../apps/api/src/jobs/storage-reconciliation.js";
import { getStoredFilePath } from "../../../apps/api/src/lib/file-storage.js";
import { TRASH_GRACE_MS } from "../../../apps/api/src/lib/library-trash.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const TINY_PNG = readFixture(fixtures.image.edge.px1);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

type Uploaded = { id: string; storedName: string; size: number };

async function upload(token: string, content: Buffer = PNG): Promise<Uploaded> {
  const payload = createMultipartPayload([
    { name: "file", filename: "photo.png", contentType: "image/png", content },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/files/upload",
    headers: { authorization: `Bearer ${token}`, "content-type": payload.contentType },
    body: payload.body,
  });
  expect(res.statusCode, res.body).toBe(201);
  const { id } = JSON.parse(res.body).files[0] as { id: string };
  const [row] = await db.select().from(schema.userFiles).where(eq(schema.userFiles.id, id));
  return { id, storedName: row?.storedName ?? "", size: row?.size ?? 0 };
}

async function saveVersion(token: string, parentId: string, content: Buffer): Promise<Uploaded> {
  const payload = createMultipartPayload([
    { name: "file", filename: "v.png", contentType: "image/png", content },
    { name: "parentId", content: parentId },
    { name: "toolId", content: "resize" },
  ]);
  const res = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/files/save-result",
    headers: { authorization: `Bearer ${token}`, "content-type": payload.contentType },
    body: payload.body,
  });
  expect(res.statusCode, res.body).toBe(201);
  const file = JSON.parse(res.body).file as { id: string };
  const [row] = await db.select().from(schema.userFiles).where(eq(schema.userFiles.id, file.id));
  return { id: file.id, storedName: row?.storedName ?? "", size: row?.size ?? 0 };
}

function del(token: string, ids: string[]) {
  return testApp.app.inject({
    method: "DELETE",
    url: "/api/v1/files",
    headers: { authorization: `Bearer ${token}` },
    payload: { ids },
  });
}

function restore(token: string, ids: string[]) {
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/files/restore",
    headers: { authorization: `Bearer ${token}` },
    payload: { ids },
  });
}

async function storageUsed(userId: string): Promise<number> {
  const [row] = await db
    .select({ storageUsed: schema.users.storageUsed })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return row?.storageUsed ?? 0;
}

async function deletedAtOf(id: string): Promise<Date | null | undefined> {
  const [row] = await db
    .select({ deletedAt: schema.userFiles.deletedAt })
    .from(schema.userFiles)
    .where(eq(schema.userFiles.id, id));
  return row ? row.deletedAt : undefined;
}

async function expire(ids: string[]): Promise<void> {
  await db
    .update(schema.userFiles)
    .set({ deletedAt: new Date(Date.now() - TRASH_GRACE_MS - 60_000) })
    .where(inArray(schema.userFiles.id, ids));
}

describe("delete is soft and restore undoes it", () => {
  it("hides a trashed file from every read, then brings it back", async () => {
    const { token } = await createUserAndLogin(testApp.app, "trash-reads");
    const file = await upload(token);

    const delRes = await del(token, [file.id]);
    expect(delRes.statusCode, delRes.body).toBe(200);
    expect(JSON.parse(delRes.body)).toEqual({ deleted: 1 });

    const headers = { authorization: `Bearer ${token}` };
    const list = await testApp.app.inject({ method: "GET", url: "/api/v1/files", headers });
    expect(JSON.parse(list.body).files.map((f: { id: string }) => f.id)).not.toContain(file.id);
    for (const url of [
      `/api/v1/files/${file.id}`,
      `/api/v1/files/${file.id}/download`,
      `/api/v1/files/${file.id}/thumbnail`,
    ]) {
      const res = await testApp.app.inject({ method: "GET", url, headers });
      expect(res.statusCode, url).toBe(404);
    }
    const zip = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/files/download",
      headers,
      payload: { ids: [file.id] },
    });
    expect(zip.statusCode).toBe(404);
    // The blob stays on disk until the purge.
    expect(existsSync(getStoredFilePath(file.storedName))).toBe(true);

    const restoreRes = await restore(token, [file.id]);
    expect(restoreRes.statusCode, restoreRes.body).toBe(200);
    expect(JSON.parse(restoreRes.body)).toEqual({ restored: 1 });
    const back = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/files/${file.id}/download`,
      headers,
    });
    expect(back.statusCode).toBe(200);
  });

  it("deleting an already trashed id is a no-op and releases quota once", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-twice");
    const file = await upload(token);
    expect(await storageUsed(userId)).toBe(file.size);

    expect(JSON.parse((await del(token, [file.id])).body)).toEqual({ deleted: 1 });
    expect(JSON.parse((await del(token, [file.id])).body)).toEqual({ deleted: 0 });
    expect(await storageUsed(userId)).toBe(0);

    expect(JSON.parse((await restore(token, [file.id])).body)).toEqual({ restored: 1 });
    expect(JSON.parse((await restore(token, [file.id])).body)).toEqual({ restored: 0 });
    expect(await storageUsed(userId)).toBe(file.size);
  });

  it("trashes and restores the whole version chain from any id in it", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-chain");
    const v1 = await upload(token);
    const v2 = await saveVersion(token, v1.id, TINY_PNG);
    const v3 = await saveVersion(token, v2.id, PNG);
    const total = v1.size + v2.size + v3.size;
    expect(await storageUsed(userId)).toBe(total);

    expect(JSON.parse((await del(token, [v3.id])).body)).toEqual({ deleted: 3 });
    for (const f of [v1, v2, v3]) expect(await deletedAtOf(f.id)).toBeInstanceOf(Date);
    expect(await storageUsed(userId)).toBe(0);

    // Restoring the middle version brings the root and the leaf with it.
    expect(JSON.parse((await restore(token, [v2.id])).body)).toEqual({ restored: 3 });
    for (const f of [v1, v2, v3]) expect(await deletedAtOf(f.id)).toBeNull();
    expect(await storageUsed(userId)).toBe(total);
  });

  it("handles hundreds of ids in one delete and one restore", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-many");
    const ids = Array.from({ length: 400 }, () => randomUUID());
    await db.insert(schema.userFiles).values(
      ids.map((id) => ({
        id,
        userId,
        originalName: `${id}.png`,
        storedName: `${id}.png`,
        mimeType: "image/png",
        size: 10,
      })),
    );
    await db.update(schema.users).set({ storageUsed: 4000 }).where(eq(schema.users.id, userId));

    expect(JSON.parse((await del(token, ids)).body)).toEqual({ deleted: 400 });
    expect(await storageUsed(userId)).toBe(0);
    expect(JSON.parse((await restore(token, ids)).body)).toEqual({ restored: 400 });
    expect(await storageUsed(userId)).toBe(4000);
  });

  it("refuses to save a result onto a trashed parent", async () => {
    const { token } = await createUserAndLogin(testApp.app, "trash-parent");
    const file = await upload(token);
    await del(token, [file.id]);
    const payload = createMultipartPayload([
      { name: "file", filename: "v.png", contentType: "image/png", content: TINY_PNG },
      { name: "parentId", content: file.id },
      { name: "toolId", content: "resize" },
    ]);
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/files/save-result",
      headers: { authorization: `Bearer ${token}`, "content-type": payload.contentType },
      body: payload.body,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("restore access and quota", () => {
  it("lets only the owner (or files:all) restore a file", async () => {
    const owner = await createUserAndLogin(testApp.app, "trash-owner");
    const other = await createUserAndLogin(testApp.app, "trash-other");
    const file = await upload(owner.token);
    await del(owner.token, [file.id]);

    expect(JSON.parse((await restore(other.token, [file.id])).body)).toEqual({ restored: 0 });
    expect(await deletedAtOf(file.id)).toBeInstanceOf(Date);

    // The admin role carries files:all.
    expect(JSON.parse((await restore(adminToken, [file.id])).body)).toEqual({ restored: 1 });
    expect(await deletedAtOf(file.id)).toBeNull();
  });

  it("answers 413 and restores nothing when the owner is over quota again", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-quota");
    const first = await upload(token);
    await del(token, [first.id]);
    // The freed bytes get used up by another upload.
    await db
      .update(schema.users)
      .set({ storageQuota: first.size + 10 })
      .where(eq(schema.users.id, userId));
    await upload(token);

    const res = await restore(token, [first.id]);
    expect(res.statusCode, res.body).toBe(413);
    expect(JSON.parse(res.body)).toMatchObject({ code: "STORAGE_QUOTA_EXCEEDED" });
    expect(await deletedAtOf(first.id)).toBeInstanceOf(Date);
  });

  it("will not restore a file past the grace period", async () => {
    const { token } = await createUserAndLogin(testApp.app, "trash-late");
    const file = await upload(token);
    await del(token, [file.id]);
    await expire([file.id]);
    expect(JSON.parse((await restore(token, [file.id])).body)).toEqual({ restored: 0 });
  });

  it("rejects an empty ids list", async () => {
    expect((await restore(adminToken, [])).statusCode).toBe(400);
  });

  it("records FILE_RESTORED in the audit log", async () => {
    const { token } = await createUserAndLogin(testApp.app, "trash-audit");
    const file = await upload(token);
    await del(token, [file.id]);
    await restore(token, [file.id]);
    const rows = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "FILE_RESTORED"));
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe("purge and hard deletes", () => {
  it("purges only what is past the grace period and leaves the counter alone", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-purge");
    const old = await upload(token);
    const fresh = await upload(token);
    await del(token, [old.id, fresh.id]);
    await expire([old.id]);
    const before = await storageUsed(userId);

    const { purged } = await libraryTrashPurgeJob();
    expect(purged).toBeGreaterThanOrEqual(1);

    expect(await deletedAtOf(old.id)).toBeUndefined();
    expect(existsSync(getStoredFilePath(old.storedName))).toBe(false);
    expect(await deletedAtOf(fresh.id)).toBeInstanceOf(Date);
    expect(existsSync(getStoredFilePath(fresh.storedName))).toBe(true);
    expect(await storageUsed(userId)).toBe(before);
  });

  it("removes trashed files immediately when the admin deletes their owner", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-userdel");
    const file = await upload(token);
    await del(token, [file.id]);
    expect(existsSync(getStoredFilePath(file.storedName))).toBe(true);

    const res = await testApp.app.inject({
      method: "DELETE",
      url: `/api/auth/users/${userId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(existsSync(getStoredFilePath(file.storedName))).toBe(false);
    expect(await deletedAtOf(file.id)).toBeUndefined();
  });

  it("storage reconciliation does not count trashed files", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "trash-recon");
    const kept = await upload(token);
    const gone = await upload(token, TINY_PNG);
    await del(token, [gone.id]);
    await db.update(schema.users).set({ storageUsed: 999 }).where(eq(schema.users.id, userId));

    await storageReconciliationJob();
    expect(await storageUsed(userId)).toBe(kept.size);
  });
});
