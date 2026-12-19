import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeNextCronRun,
  isValidCronTimezone,
  normalizeCronExpression,
} from "../../../apps/api/src/lib/cron.js";
import {
  archiveProcessedWatchInput,
  assertDisjointWatchDirs,
  buildWatchFileFingerprint,
  normalizeWatchSubpath,
  readWatchFile,
  resolveWatchFolders,
  scanWatchInputFiles,
  userWatchBase,
  watchPathsOverlap,
  writeWatchOutputAtomically,
} from "../../../apps/api/src/lib/watch-folders.js";

describe("5-field cron and timezone validation (#180)", () => {
  it.each([
    "*/15 * * * *",
    "0 * * * *",
    "0 2 * * *",
    "0 3 * * 0",
    "0 3 * * 7",
    "30 9-17/2 1,15 1-6 1-5",
    "  5   4  *   *  1,3,5 ",
  ])("accepts valid 5-field cron expression %j", (expr) => {
    const normalized = normalizeCronExpression(expr);
    expect(normalized.split(" ")).toHaveLength(5);
  });

  it.each([
    ["empty", ""],
    ["4 fields", "* * * *"],
    ["6 fields (seconds)", "0 */15 * * * *"],
    ["minute > 59", "60 * * * *"],
    ["hour > 23", "0 24 * * *"],
    ["dayOfMonth 0", "0 0 0 * *"],
    ["dayOfMonth > 31", "0 0 32 * *"],
    ["month 0", "0 0 * 0 *"],
    ["month > 12", "0 0 * 13 *"],
    ["dayOfWeek > 7", "0 0 * * 8"],
    ["inverted range", "20-10 * * * *"],
    ["zero step", "*/0 * * * *"],
    ["negative number", "-1 * * * *"],
    ["non-numeric token", "foo * * * *"],
    ["trailing comma", "1, * * * *"],
    ["impossible calendar date Feb 31", "0 0 31 2 *"],
    ["impossible calendar date Apr 31", "0 0 31 4 *"],
  ])("rejects invalid cron expression (%s): %j", (_reason, expr) => {
    expect(() => normalizeCronExpression(expr)).toThrow();
  });

  it("validates IANA timezones via Intl.DateTimeFormat", () => {
    expect(isValidCronTimezone("UTC")).toBe(true);
    expect(isValidCronTimezone("Asia/Singapore")).toBe(true);
    expect(isValidCronTimezone("America/New_York")).toBe(true);
    expect(isValidCronTimezone("")).toBe(false);
    expect(isValidCronTimezone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidCronTimezone("UTC+99")).toBe(false);
  });

  it("computes deterministic nextRunAt in UTC and non-UTC timezones", () => {
    const base = new Date("2026-12-15T13:07:25.000Z");
    const nextQuarter = computeNextCronRun("*/15 * * * *", "UTC", base);
    expect(nextQuarter?.toISOString()).toBe("2026-12-15T13:15:00.000Z");

    // 02:00 Asia/Singapore (UTC+8) on 2026-12-16 is 2026-12-15T18:00:00Z
    const nextSingapore = computeNextCronRun("0 2 * * *", "Asia/Singapore", base);
    expect(nextSingapore?.toISOString()).toBe("2026-12-15T18:00:00.000Z");
  });

  it("reads a day-of-month field that spans the whole month as a wildcard, as BullMQ does", () => {
    // 2026-12-16 is a Wednesday; with 1-31 as a wildcard only weekdays fire.
    const next = computeNextCronRun("0 9 1-31 * 1-5", "UTC", new Date("2026-12-18T10:00:00Z"));
    expect(next?.toISOString()).toBe("2026-12-21T09:00:00.000Z");
  });

  it("uses POSIX OR matching when both day-of-month and day-of-week are restricted", () => {
    // 2026-12-15 is Tuesday. Restricting dom=20 and dow=3 (Wednesday) should match
    // Wednesday 2026-12-16 before the 20th.
    const base = new Date("2026-12-15T10:00:00.000Z");
    const next = computeNextCronRun("0 12 20 * 3", "UTC", base);
    expect(next?.toISOString()).toBe("2026-12-16T12:00:00.000Z");
  });
});

describe("watch-folder containment and loop protection (#180)", () => {
  let tempRoot: string;
  let outsideDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), "snapotter-watch-root-"));
    outsideDir = await mkdtemp(join(tmpdir(), "snapotter-watch-outside-"));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  });

  it("normalizes clean relative watch subpaths and strips redundant leading/trailing slashes", () => {
    expect(normalizeWatchSubpath("incoming", "inputDir")).toBe("incoming");
    expect(normalizeWatchSubpath("team-a/incoming/", "inputDir")).toBe("team-a/incoming");
  });

  it.each([
    ["empty", ""],
    ["whitespace", "   "],
    ["root absolute path", "/etc/passwd"],
    ["container root", "/data/postgres"],
    ["windows drive", "C:/watch/in"],
    ["backslash path", "incoming\\nested"],
    ["parent traversal", "../outside"],
    ["nested parent traversal", "incoming/../../outside"],
    ["dot segment", "./incoming"],
    ["double slash", "incoming//nested"],
    ["hidden dot-directory", ".processed"],
    ["nested hidden dot-directory", "incoming/.processed"],
    ["NUL byte", "incoming\0evil"],
  ])("rejects unsafe subpath (%s): %j", (_label, raw) => {
    expect(() => normalizeWatchSubpath(raw, "inputDir")).toThrow();
  });

  it.each([
    ["identical folders", "incoming", "incoming"],
    ["output nested inside input", "incoming", "incoming/output"],
    ["input nested inside output", "batches/incoming", "batches"],
  ])("rejects overlapping input/output folders that would loop (%s)", (_label, input, output) => {
    expect(() => assertDisjointWatchDirs(input, output)).toThrow(/overlap|same/i);
  });

  it("refuses with WATCH_FOLDERS_DISABLED when WATCH_FOLDERS_ROOT is empty", async () => {
    await expect(resolveWatchFolders("", "incoming", "outgoing")).rejects.toMatchObject({
      code: "WATCH_FOLDERS_DISABLED",
    });
  });

  it("rejects directory symlinks escaping WATCH_FOLDERS_ROOT", async () => {
    await symlink(outsideDir, join(tempRoot, "escaped-in"));
    await expect(
      resolveWatchFolders(tempRoot, "escaped-in", "outgoing", { create: true }),
    ).rejects.toMatchObject({
      code: "WATCH_FOLDER_SYMLINK",
    });

    await mkdir(join(tempRoot, "nested"));
    await symlink(outsideDir, join(tempRoot, "nested", "escaped-out"));
    await expect(
      resolveWatchFolders(tempRoot, "incoming", "nested/escaped-out", { create: true }),
    ).rejects.toMatchObject({
      code: "WATCH_FOLDER_SYMLINK",
    });
  });

  it("scans only regular top-level files, skipping dotfiles, directories, symlinks, and already-processed fingerprints", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    await writeFile(join(resolved.inputReal, "a.png"), "alpha");
    await writeFile(join(resolved.inputReal, "b.png"), "bravo");
    await writeFile(join(resolved.inputReal, ".hidden.png"), "dotfile");
    await mkdir(join(resolved.inputReal, ".processed"));
    await writeFile(join(resolved.inputReal, ".processed", "old.png"), "archived");
    await mkdir(join(resolved.inputReal, "subdir"));
    await writeFile(join(resolved.inputReal, "subdir", "nested.png"), "nested");
    await writeFile(join(outsideDir, "secret.txt"), "top-secret");
    await symlink(join(outsideDir, "secret.txt"), join(resolved.inputReal, "link.png"));

    const firstScan = await scanWatchInputFiles(resolved.inputReal, "skip", {}, { settleMs: 0 });
    expect(firstScan.eligible.map((f) => f.name)).toEqual(["a.png", "b.png"]);

    const processedMap: Record<string, string> = {
      "a.png": firstScan.eligible[0].fingerprint,
      "deleted.png": "99:12345",
    };
    const secondScan = await scanWatchInputFiles(resolved.inputReal, "skip", processedMap, {
      settleMs: 0,
    });
    expect(secondScan.eligible.map((f) => f.name)).toEqual(["b.png"]);
    // Stale deleted.png is pruned from currentFingerprints while a.png is retained
    expect(Object.keys(secondScan.currentFingerprints)).toEqual(["a.png", "b.png"]);

    // Updating a.png's mtime or size invalidates its fingerprint so it runs again
    const future = new Date(Date.now() + 10_000);
    await utimes(join(resolved.inputReal, "a.png"), future, future);
    const thirdScan = await scanWatchInputFiles(resolved.inputReal, "skip", processedMap, {
      settleMs: 0,
    });
    expect(thirdScan.eligible.map((f) => f.name)).toEqual(["a.png", "b.png"]);
    expect(buildWatchFileFingerprint(5, future.getTime())).not.toBe(processedMap["a.png"]);
  });

  it("writes outputs atomically and refuses to clobber a symlink in outputDir", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    const outPath = await writeWatchOutputAtomically(
      resolved.outputReal,
      "result.png",
      Buffer.from("processed-bytes"),
    );
    expect(await readFile(outPath, "utf8")).toBe("processed-bytes");

    const secretTarget = join(outsideDir, "clobber.txt");
    await writeFile(secretTarget, "original");
    await symlink(secretTarget, join(resolved.outputReal, "evil.png"));

    await expect(
      writeWatchOutputAtomically(resolved.outputReal, "evil.png", Buffer.from("overwritten")),
    ).rejects.toMatchObject({
      code: "WATCH_FOLDER_SYMLINK",
    });
    expect(await readFile(secretTarget, "utf8")).toBe("original");
  });

  it("archives processed inputs into .processed without clobbering earlier identically named files or following a .processed symlink", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    const firstInput = join(resolved.inputReal, "photo.jpg");
    await writeFile(firstInput, "first-version");
    const archived1 = await archiveProcessedWatchInput(resolved.inputReal, "photo.jpg");
    expect(await readFile(archived1, "utf8")).toBe("first-version");

    await writeFile(firstInput, "second-version");
    const archived2 = await archiveProcessedWatchInput(resolved.inputReal, "photo.jpg");
    expect(archived2).not.toBe(archived1);
    expect(await readFile(archived1, "utf8")).toBe("first-version");
    expect(await readFile(archived2, "utf8")).toBe("second-version");
    expect((await readdir(resolved.inputReal)).filter((n) => !n.startsWith("."))).toEqual([]);

    // Replace .processed with a symlink escaping root -> must refuse!
    await rm(join(resolved.inputReal, ".processed"), { recursive: true, force: true });
    await symlink(outsideDir, join(resolved.inputReal, ".processed"));
    await writeFile(firstInput, "third-version");
    await expect(archiveProcessedWatchInput(resolved.inputReal, "photo.jpg")).rejects.toMatchObject(
      {
        code: "WATCH_FOLDER_SYMLINK",
      },
    );
  });
  it("leaves a file that was just modified for the next tick, so a half-copied file is never read", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    await writeFile(join(resolved.inputReal, "fresh.png"), "x");
    await writeFile(join(resolved.inputReal, "old.png"), "y");
    const old = new Date(Date.now() - 60_000);
    await utimes(join(resolved.inputReal, "old.png"), old, old);

    const scan = await scanWatchInputFiles(resolved.inputReal, "skip", {});
    expect(scan.eligible.map((f) => f.name)).toEqual(["old.png"]);
    expect(Object.keys(scan.currentFingerprints)).toEqual(["old.png"]);
  });

  it("refuses to read a scanned file that was swapped for a symlink or changed since the scan", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    const target = join(resolved.inputReal, "a.png");
    await writeFile(target, "alpha");
    const scan = await scanWatchInputFiles(resolved.inputReal, "skip", {}, { settleMs: 0 });
    const file = scan.eligible[0];
    expect((await readWatchFile(file)).toString()).toBe("alpha");

    await writeFile(target, "alpha plus more");
    await expect(readWatchFile(file)).rejects.toMatchObject({ code: "WATCH_FILE_CHANGED" });

    await rm(target);
    await writeFile(join(outsideDir, "secret.txt"), "top-secret");
    await symlink(join(outsideDir, "secret.txt"), target);
    await expect(readWatchFile(file)).rejects.toMatchObject({ code: "WATCH_FOLDER_SYMLINK" });
  });

  it("archives the exact scanned file, not a sanitized lookalike", async () => {
    const resolved = await resolveWatchFolders(tempRoot, "in", "out", { create: true });
    await writeFile(join(resolved.inputReal, " a.jpg"), "spaced");
    await writeFile(join(resolved.inputReal, "a.jpg"), "plain");

    await archiveProcessedWatchInput(resolved.inputReal, " a.jpg");
    expect(await readdir(join(resolved.inputReal, ".processed"))).toEqual([" a.jpg"]);
    expect(await readFile(join(resolved.inputReal, "a.jpg"), "utf8")).toBe("plain");
    await expect(archiveProcessedWatchInput(resolved.inputReal, "../x")).rejects.toMatchObject({
      code: "INVALID_WATCH_FOLDER",
    });
  });

  it("treats the same folder and a folder inside another as overlapping", () => {
    expect(watchPathsOverlap("a", "a")).toBe(true);
    expect(watchPathsOverlap("a", "a/b")).toBe(true);
    expect(watchPathsOverlap("a/b", "a")).toBe(true);
    expect(watchPathsOverlap("a", "ab")).toBe(false);
  });
});

describe("per-user watch folders (#6376)", () => {
  it("gives an admin the whole root and anyone else their username folder", () => {
    expect(userWatchBase({ username: "root-admin", role: "admin" })).toBe("");
    expect(userWatchBase({ username: "alice", role: "user" })).toBe("alice");
  });

  it.each(["a/b", "..", ".hidden", "a\\b", ""])("has no folder for username %j", (username) => {
    expect(() => userWatchBase({ username, role: "user" })).toThrow();
  });

  it("resolves a user's folders inside their own folder and creates it", async () => {
    const root = await mkdtemp(join(tmpdir(), "snapotter-base-"));
    try {
      const r = await resolveWatchFolders(root, "in", "out", { create: true, base: "alice" });
      expect(r.inputReal).toBe(join(r.rootReal, "alice", "in"));
      expect(r.outputReal).toBe(join(r.rootReal, "alice", "out"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a user's folder that is a symlink out of the root", async () => {
    const root = await mkdtemp(join(tmpdir(), "snapotter-base-"));
    const elsewhere = await mkdtemp(join(tmpdir(), "snapotter-elsewhere-"));
    try {
      await symlink(elsewhere, join(root, "alice"));
      await expect(
        resolveWatchFolders(root, "in", "out", { create: true, base: "alice" }),
      ).rejects.toMatchObject({ code: "WATCH_FOLDER_SYMLINK" });
      expect(await readdir(elsewhere)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});
