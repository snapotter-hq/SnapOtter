/**
 * Unit coverage for the library orphan sweep (#1626).
 *
 * The sweep runs against a real temporary storage directory so the listing
 * seams (`listStoredFiles` / `listStoredThumbnails` in lib/file-storage.ts) are
 * exercised end to end. Only the database and the logger are mocked.
 *
 * Pinned behaviours:
 *   - a blob referenced by any user_files row is kept, thumbnail included
 *   - an unreferenced blob older than the grace period goes, thumbnail too
 *   - an unreferenced blob inside the grace period is kept (in-flight upload)
 *   - a storage listing failure aborts before any delete
 *   - dry run reports candidates and deletes nothing
 *   - 0 grace hours disables the sweep
 *   - a stale thumbnail staging file is swept regardless of rows (#6054)
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  FILES_STORAGE_PATH: "",
  STORAGE_MODE: "local" as "local" | "s3",
  S3_BUCKET: "snap-bucket",
  S3_REGION: "us-east-1",
  S3_ENDPOINT: "http://localhost:19000",
  S3_ACCESS_KEY_ID: "minioadmin",
  S3_SECRET_ACCESS_KEY: "minioadmin",
  S3_FORCE_PATH_STYLE: true,
  S3_PREFIX: "",
  LIBRARY_ORPHAN_SWEEP_GRACE_HOURS: 24,
  LIBRARY_ORPHAN_SWEEP_DRY_RUN: false,
}));

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

const dbState = vi.hoisted(() => ({
  rows: [] as Array<{ storedName: string }>,
  failSelect: false,
}));

vi.mock("../../../../apps/api/src/config.js", () => ({ env: config }));

vi.mock("../../../../apps/api/src/lib/logger.js", () => ({ logger: loggerMock }));

vi.mock("../../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => {
        if (dbState.failSelect) return Promise.reject(new Error("db down"));
        return Promise.resolve(dbState.rows);
      },
    }),
  },
  schema: { userFiles: { storedName: "user_files.stored_name" } },
}));

let testDir: string;
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
  testDir = join(tmpdir(), `snapotter-orphan-sweep-${randomUUID().slice(0, 8)}`);
  await mkdir(testDir, { recursive: true });
  config.FILES_STORAGE_PATH = testDir;
  config.STORAGE_MODE = "local";
  config.LIBRARY_ORPHAN_SWEEP_GRACE_HOURS = 24;
  config.LIBRARY_ORPHAN_SWEEP_DRY_RUN = false;
  dbState.rows = [];
  dbState.failSelect = false;
  for (const fn of Object.values(loggerMock)) fn.mockClear();
  vi.resetModules();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(testDir, { recursive: true, force: true });
});

async function importSweep() {
  return await import("../../../../apps/api/src/jobs/library-orphan-sweep.js");
}

async function writeAged(path: string, mtimeMs: number): Promise<void> {
  await writeFile(path, "payload");
  const at = new Date(mtimeMs);
  await utimes(path, at, at);
}

async function makeBlob(storedName: string, mtimeMs: number): Promise<void> {
  await writeAged(join(testDir, storedName), mtimeMs);
}

async function makeThumbnail(storedName: string, mtimeMs: number): Promise<void> {
  await mkdir(join(testDir, ".thumbs"), { recursive: true });
  await writeAged(join(testDir, ".thumbs", `${storedName}.thumb.jpg`), mtimeMs);
}

/** A partial thumbnail write: `<storedName>.thumb.jpg.<uuid>.tmp`. */
async function makeStagingThumbnail(storedName: string, mtimeMs: number): Promise<string> {
  await mkdir(join(testDir, ".thumbs"), { recursive: true });
  const name = `${storedName}.thumb.jpg.${randomUUID()}.tmp`;
  await writeAged(join(testDir, ".thumbs", name), mtimeMs);
  return name;
}

describe("library orphan sweep", () => {
  it("keeps a blob and thumbnail referenced by a user_files row, however old", async () => {
    const old = NOW - 48 * HOUR;
    await makeBlob("kept.png", old);
    await makeThumbnail("kept.png", old);
    dbState.rows = [{ storedName: "kept.png" }];

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ scanned: 2, referenced: 1, orphaned: 0, deleted: 0 });
    expect(existsSync(join(testDir, "kept.png"))).toBe(true);
    expect(existsSync(join(testDir, ".thumbs", "kept.png.thumb.jpg"))).toBe(true);
  });

  it("deletes an unreferenced blob older than the grace period, and its thumbnail", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("orphan.png", old);
    await makeThumbnail("orphan.png", old);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 2, deleted: 2, failed: 0, skipped: null });
    expect(existsSync(join(testDir, "orphan.png"))).toBe(false);
    expect(existsSync(join(testDir, ".thumbs", "orphan.png.thumb.jpg"))).toBe(false);
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.objectContaining({ scanned: 2, referenced: 0, orphaned: 2, deleted: 2 }),
      "Library orphan sweep complete",
    );
  });

  it("counts only objects that existed when an orphan blob has no thumbnail", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("no-thumb.png", old);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 1, deleted: 1, failed: 0 });
    expect(existsSync(join(testDir, "no-thumb.png"))).toBe(false);
  });

  it("leaves a young thumbnail for the next run when its orphan blob is old", async () => {
    await makeBlob("old-blob.png", NOW - 30 * HOUR);
    await makeThumbnail("old-blob.png", NOW - 1 * HOUR);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 1, deleted: 1 });
    expect(existsSync(join(testDir, "old-blob.png"))).toBe(false);
    expect(existsSync(join(testDir, ".thumbs", "old-blob.png.thumb.jpg"))).toBe(true);
  });

  it("keeps an unreferenced blob inside the grace period, thumbnail included", async () => {
    const fresh = NOW - 1 * HOUR;
    await makeBlob("in-flight.png", fresh);
    await makeThumbnail("in-flight.png", fresh);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 0, deleted: 0 });
    expect(existsSync(join(testDir, "in-flight.png"))).toBe(true);
    expect(existsSync(join(testDir, ".thumbs", "in-flight.png.thumb.jpg"))).toBe(true);
  });

  it("deletes nothing when listing storage fails", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("orphan.png", old);
    // A regular file where the thumbnail directory should be makes the
    // thumbnail listing throw ENOTDIR after the blob listing succeeded.
    await writeFile(join(testDir, ".thumbs"), "not a directory");

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ skipped: "list-failed", deleted: 0 });
    expect(existsSync(join(testDir, "orphan.png"))).toBe(true);
    expect(loggerMock.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      expect.stringContaining("skipping"),
    );
  });

  it("deletes nothing when reading user_files fails", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("orphan.png", old);
    dbState.failSelect = true;

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ skipped: "list-failed", deleted: 0 });
    expect(existsSync(join(testDir, "orphan.png"))).toBe(true);
  });

  it("logs candidates and deletes nothing in dry-run mode", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("orphan.png", old);
    await makeThumbnail("orphan.png", old);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW, dryRun: true });

    expect(result).toMatchObject({ dryRun: true, orphaned: 2, deleted: 0 });
    expect(existsSync(join(testDir, "orphan.png"))).toBe(true);
    expect(existsSync(join(testDir, ".thumbs", "orphan.png.thumb.jpg"))).toBe(true);
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true, orphaned: 2, deleted: 0 }),
      "Library orphan sweep: dry run, no objects deleted",
    );
  });

  it("skips the run entirely when the grace period is 0", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("orphan.png", old);
    config.LIBRARY_ORPHAN_SWEEP_GRACE_HOURS = 0;

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ skipped: "disabled", deleted: 0 });
    expect(existsSync(join(testDir, "orphan.png"))).toBe(true);
  });

  it("never deletes a thumbnail whose stored name still has a row", async () => {
    const old = NOW - 25 * HOUR;
    await makeBlob("kept.png", old);
    await makeThumbnail("kept.png", old);
    dbState.rows = [{ storedName: "kept.png" }];

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ referenced: 1, orphaned: 0, deleted: 0 });
    expect(existsSync(join(testDir, ".thumbs", "kept.png.thumb.jpg"))).toBe(true);
  });

  it("keeps a young thumbnail when its blob is also young", async () => {
    await makeThumbnail("young.png", NOW - 2 * HOUR);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 0, deleted: 0 });
    expect(existsSync(join(testDir, ".thumbs", "young.png.thumb.jpg"))).toBe(true);
  });

  it("cleans a leftover thumbnail whose blob is already gone", async () => {
    await makeThumbnail("stranded.png", NOW - 30 * HOUR);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ orphaned: 1, deleted: 1 });
    expect(existsSync(join(testDir, ".thumbs", "stranded.png.thumb.jpg"))).toBe(false);
  });

  // #6054: a crash between writing the staging file and renaming it leaves
  // `<storedName>.thumb.jpg.<uuid>.tmp` behind, and listStoredThumbnails never
  // saw it because it has no `.thumb.jpg` ending.
  it("deletes a staging thumbnail older than the grace period", async () => {
    const name = await makeStagingThumbnail("photo.png", NOW - 25 * HOUR);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ scanned: 1, orphaned: 1, deleted: 1, failed: 0 });
    expect(existsSync(join(testDir, ".thumbs", name))).toBe(false);
  });

  it("keeps a staging thumbnail inside the grace period", async () => {
    const name = await makeStagingThumbnail("photo.png", NOW - 1 * HOUR);

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ scanned: 1, orphaned: 0, deleted: 0 });
    expect(existsSync(join(testDir, ".thumbs", name))).toBe(true);
  });

  it("deletes an old staging file even when a row references its intended name", async () => {
    const name = await makeStagingThumbnail("photo.png", NOW - 30 * HOUR);
    await makeBlob("photo.png", NOW - 30 * HOUR);
    await makeThumbnail("photo.png", NOW - 30 * HOUR);
    dbState.rows = [{ storedName: "photo.png" }];

    const { sweepLibraryOrphans } = await importSweep();
    const result = await sweepLibraryOrphans({ now: NOW });

    expect(result).toMatchObject({ scanned: 3, referenced: 1, orphaned: 1, deleted: 1 });
    expect(existsSync(join(testDir, ".thumbs", name))).toBe(false);
    expect(existsSync(join(testDir, ".thumbs", "photo.png.thumb.jpg"))).toBe(true);
    expect(existsSync(join(testDir, "photo.png"))).toBe(true);
  });
});
