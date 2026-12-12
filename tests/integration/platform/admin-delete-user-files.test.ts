import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { libraryTrashPurgeJob } from "../../../apps/api/src/jobs/library-trash-purge.js";
import { getStoredFilePath, saveThumbnail } from "../../../apps/api/src/lib/file-storage.js";
import { TRASH_GRACE_MS } from "../../../apps/api/src/lib/library-trash.js";
import { STORAGE_NOT_WRITABLE_MESSAGE } from "../../../apps/api/src/lib/object-storage.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

/**
 * Deleting a user from the admin panel removed the user row and let the FK
 * cascade drop their user_files rows, but left every stored object, thumbnail,
 * and cached preview on disk with nothing pointing at them (#1405). The GDPR
 * purge already cleaned storage; the admin delete has to do the same.
 */
const PNG = readFixture(fixtures.image.base.png200);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function uploadAs(token: string): Promise<{ id: string; storedName: string }> {
  const payload = createMultipartPayload([
    { name: "file", filename: "photo.png", contentType: "image/png", content: PNG },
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
  return { id, storedName: row?.storedName ?? "" };
}

/** Age a trashed file past the grace period so the purge job picks it up. */
async function expireTrash(id: string): Promise<void> {
  await db
    .update(schema.userFiles)
    .set({ deletedAt: new Date(Date.now() - TRASH_GRACE_MS - 60_000) })
    .where(eq(schema.userFiles.id, id));
}

function thumbnailPath(storedName: string): string {
  return join(env.FILES_STORAGE_PATH, ".thumbs", `${storedName}.thumb.jpg`);
}

function previewPath(id: string): string {
  return join(env.FILES_STORAGE_PATH, ".previews", `${id}.pdf`);
}

describe("admin user delete removes the user's library storage (#1405)", () => {
  it("removes stored files, thumbnails, and cached previews along with the user", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "doomed-1405");
    const files = [await uploadAs(token), await uploadAs(token)];
    for (const file of files) {
      await saveThumbnail(file.storedName, Buffer.from("thumb"));
      await mkdir(join(env.FILES_STORAGE_PATH, ".previews"), { recursive: true });
      await writeFile(previewPath(file.id), "preview");
      expect(existsSync(getStoredFilePath(file.storedName))).toBe(true);
      expect(existsSync(thumbnailPath(file.storedName))).toBe(true);
    }

    const res = await testApp.app.inject({
      method: "DELETE",
      url: `/api/auth/users/${userId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode, res.body).toBe(200);

    const rows = await db
      .select()
      .from(schema.userFiles)
      .where(eq(schema.userFiles.userId, userId));
    expect(rows).toEqual([]);
    for (const file of files) {
      expect(existsSync(getStoredFilePath(file.storedName)), "stored file").toBe(false);
      expect(existsSync(thumbnailPath(file.storedName)), "thumbnail").toBe(false);
      expect(existsSync(previewPath(file.id)), "cached preview").toBe(false);
    }
  });

  it("leaves another user's files alone", async () => {
    const keeper = await createUserAndLogin(testApp.app, "keeper-1405");
    const doomed = await createUserAndLogin(testApp.app, "doomed2-1405");
    const kept = await uploadAs(keeper.token);
    await uploadAs(doomed.token);

    const res = await testApp.app.inject({
      method: "DELETE",
      url: `/api/auth/users/${doomed.userId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(existsSync(getStoredFilePath(kept.storedName))).toBe(true);
  });
});

describe("library purge removes cached previews (#1320, #1407, #5436)", () => {
  it("deletes every cached preview for the file once the trash grace period passes", async () => {
    const { token } = await createUserAndLogin(testApp.app, "library-1407");
    const file = await uploadAs(token);
    const previews = [".mp4", ".mp3", ".pdf"].map((ext) =>
      join(env.FILES_STORAGE_PATH, ".previews", `${file.id}${ext}`),
    );
    await mkdir(join(env.FILES_STORAGE_PATH, ".previews"), { recursive: true });
    for (const path of previews) await writeFile(path, "preview");

    const res = await testApp.app.inject({
      method: "DELETE",
      url: "/api/v1/files",
      headers: { authorization: `Bearer ${token}` },
      payload: { ids: [file.id] },
    });
    expect(res.statusCode, res.body).toBe(200);
    // Undo needs the blob and its previews, so the delete leaves them in place.
    for (const path of previews) expect(existsSync(path), path).toBe(true);
    expect(existsSync(getStoredFilePath(file.storedName))).toBe(true);

    await expireTrash(file.id);
    await libraryTrashPurgeJob();
    for (const path of previews) expect(existsSync(path), path).toBe(false);
    expect(existsSync(getStoredFilePath(file.storedName))).toBe(false);
  });
});

/**
 * Make one stored file undeletable without touching the rest of the folder:
 * chmod on FILES_STORAGE_PATH would make every file in it undeletable, and
 * the other tests in this file upload into it. A non-empty directory in the
 * file's place makes unlink fail (EPERM on macOS, EISDIR on Linux) for this
 * file alone.
 */
async function makeUndeletable(storedName: string): Promise<void> {
  const path = getStoredFilePath(storedName);
  await rm(path, { force: true });
  await mkdir(path);
  await writeFile(join(path, "keep"), "keep");
}

/**
 * The production handler's body for a delete that failed (#1455, #1243).
 * EPERM is an operational write errno, so the reply is the 503 SafeError with
 * its own message and code; EISDIR is not, so it is masked behind the 500.
 */
function expectStorageDeleteFailure(res: { statusCode: number; body: string }): void {
  if (res.statusCode === 503) {
    expect(JSON.parse(res.body)).toMatchObject({
      error: STORAGE_NOT_WRITABLE_MESSAGE,
      code: "storage-not-writable",
    });
    return;
  }
  expect(res.statusCode, res.body).toBe(500);
  expect(JSON.parse(res.body)).toMatchObject({ error: "Internal server error" });
}

describe("a storage delete that fails stops the delete (#1455)", () => {
  afterAll(async () => {
    // Tidy the stand-in directories; nothing else in this file reads them.
    for (const path of stuck) await rm(path, { recursive: true, force: true });
  });
  const stuck: string[] = [];

  it("the trash purge fails and keeps the row", async () => {
    const { token } = await createUserAndLogin(testApp.app, "stuck-lib-1455");
    const file = await uploadAs(token);
    await makeUndeletable(file.storedName);
    stuck.push(getStoredFilePath(file.storedName));

    const res = await testApp.app.inject({
      method: "DELETE",
      url: "/api/v1/files",
      headers: { authorization: `Bearer ${token}` },
      payload: { ids: [file.id] },
    });
    expect(res.statusCode, res.body).toBe(200);
    await expireTrash(file.id);
    // The purge rejects with whatever the storage layer threw, and stops
    // before dropping the row.
    await expect(libraryTrashPurgeJob()).rejects.toBeDefined();
    const rows = await db.select().from(schema.userFiles).where(eq(schema.userFiles.id, file.id));
    expect(rows, "the row still points at the file, so a retry can finish").toHaveLength(1);
  });

  it("the admin user delete fails and keeps the user", async () => {
    const { token, userId } = await createUserAndLogin(testApp.app, "stuck-admin-1455");
    const file = await uploadAs(token);
    await makeUndeletable(file.storedName);
    stuck.push(getStoredFilePath(file.storedName));

    const res = await testApp.app.inject({
      method: "DELETE",
      url: `/api/auth/users/${userId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expectStorageDeleteFailure(res);
    const users = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(users).toHaveLength(1);
  });
});
