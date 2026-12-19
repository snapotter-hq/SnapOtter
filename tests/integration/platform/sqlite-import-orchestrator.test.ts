import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AnalyzeReport,
  analyzeSqlite,
  countLibraryBlobs,
  detachedSummarySuffix,
  evaluateBootState,
  formatDryRunReport,
  getImportMarker,
  resolveSource,
  runBootImport,
} from "../../../apps/api/src/db/sqlite-import.js";
import { logger } from "../../../apps/api/src/lib/logger.js";
import { buildLegacySqlite, seedRealistic1xData } from "../../helpers/legacy-sqlite-fixture.js";

async function truncateMigratedTables(): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.TEST_PRIVILEGED_DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      "TRUNCATE user_files, audit_log, jobs, pipelines, api_keys, sessions, roles, settings, teams, users CASCADE",
    );
  } finally {
    await client.end();
  }
}

describe("resolveSource", () => {
  it("returns null for the 'off' sentinel", () => {
    expect(resolveSource({ SQLITE_MIGRATE_PATH: "off", DATA_DIR: "/data" })).toBeNull();
    expect(resolveSource({ SQLITE_MIGRATE_PATH: "OFF", DATA_DIR: "/data" })).toBeNull();
  });
  it("prefers an explicit path", () => {
    expect(resolveSource({ SQLITE_MIGRATE_PATH: "/x/foo.db", DATA_DIR: "/data" })).toBe(
      "/x/foo.db",
    );
  });
  it("probes DATA_DIR/snapotter.db when unset", () => {
    const dir = mkdtempSync(join(tmpdir(), "src-"));
    writeFileSync(join(dir, "snapotter.db"), "x");
    expect(resolveSource({ SQLITE_MIGRATE_PATH: "", DATA_DIR: dir })).toBe(
      join(dir, "snapotter.db"),
    );
  });
  it("returns null when nothing is present", () => {
    const dir = mkdtempSync(join(tmpdir(), "src-"));
    expect(resolveSource({ SQLITE_MIGRATE_PATH: "", DATA_DIR: dir })).toBeNull();
  });
});

describe("evaluateBootState", () => {
  it("import when users empty, source present, no marker", () => {
    expect(evaluateBootState({ usersCount: 0, source: "/a.db", marker: null })).toBe("import");
  });
  it("leftover when a completed marker exists", () => {
    expect(
      evaluateBootState({ usersCount: 5, source: "/a.db", marker: { status: "completed" } }),
    ).toBe("leftover");
  });
  it("locked when source present, users non-empty, no marker", () => {
    expect(evaluateBootState({ usersCount: 1, source: "/a.db", marker: null })).toBe("locked");
  });
  it("none when no source", () => {
    expect(evaluateBootState({ usersCount: 0, source: null, marker: null })).toBe("none");
  });
});

describe("countLibraryBlobs", () => {
  it("counts present and missing library blobs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "blob-"));
    const dbPath = join(dir, "legacy.db");
    buildLegacySqlite(dbPath);
    await seedRealistic1xData(dbPath); // seeds user_files uf-1 -> stored_name abc123.png
    const filesDir = join(dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "abc123.png"), "img");
    expect(await countLibraryBlobs(dbPath, filesDir)).toEqual({ present: 1, missing: 0 });
  });
});

describe("analyzeSqlite", () => {
  it("reports counts, blobs, and out-of-enum statuses without a live Postgres", async () => {
    const dir = mkdtempSync(join(tmpdir(), "analyze-"));
    const dbPath = join(dir, "legacy.db");
    buildLegacySqlite(dbPath);
    await seedRealistic1xData(dbPath); // 1 user, 2 jobs (one "error"), 1 user_file
    const filesDir = join(dir, "files");
    mkdirSync(filesDir, { recursive: true });
    writeFileSync(join(filesDir, "abc123.png"), "img"); // the uf-1 blob
    const report = await analyzeSqlite(dbPath, filesDir);
    expect(report.tables.users).toBe(1);
    expect(report.tables.jobs).toBe(2);
    expect(report.blobs).toEqual({ present: 1, missing: 0 });
    expect(report.badStatuses).toContain("error"); // will be mapped to "failed" on import
  });

  it("previews duplicated identities with the affected users and writes nothing (#1215)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "analyze-twins-"));
    const dbPath = join(dir, "legacy.db");
    buildLegacySqlite(dbPath);
    const s = new Database(dbPath);
    try {
      const ins = s.prepare(
        `INSERT INTO users (id, username, password_hash, role, team, must_change_password,
          auth_provider, external_id, email, created_at, updated_at)
         VALUES (?,?,NULL,'user','Default',0,?,?,NULL,?,?)`,
      );
      // Ids run counter to age so a sort that reaches for id first picks wrong.
      ins.run("u-twin-b", "sso-user", "oidc", "ext-twin", 1748000000, 1748000000);
      ins.run("u-twin-a", "sso-user-2", "oidc", "ext-twin", 1748000060, 1748000060);
      ins.run("u-twin-c", "sso-user-3", "oidc", "ext-twin", 1748000120, 1748000120);
      // Unique identity and a local account are not duplicates.
      ins.run("u-other", "other-sso", "oidc", "ext-other", 1748000000, 1748000000);
      ins.run("u-local", "admin", "local", null, 1747000000, 1747000000);
    } finally {
      s.close();
    }

    const before = readFileSync(dbPath);
    const report = await analyzeSqlite(dbPath, join(dir, "files"));

    // Read-only by contract: the file must be byte-identical afterwards.
    expect(readFileSync(dbPath).equals(before)).toBe(true);

    expect(report.twinIdentities).toEqual([
      {
        provider: "oidc",
        externalId: "ext-twin",
        count: 3,
        users: [
          { id: "u-twin-b", username: "sso-user", keepsIdentity: true },
          { id: "u-twin-a", username: "sso-user-2", keepsIdentity: false },
          { id: "u-twin-c", username: "sso-user-3", keepsIdentity: false },
        ],
      },
    ]);
  });

  it("reports no duplicated identities for a source without them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "analyze-no-twins-"));
    const dbPath = join(dir, "legacy.db");
    buildLegacySqlite(dbPath);
    await seedRealistic1xData(dbPath);
    const report = await analyzeSqlite(dbPath, join(dir, "files"));
    expect(report.twinIdentities).toEqual([]);
  });
});

describe("formatDryRunReport", () => {
  const base: AnalyzeReport = {
    tables: { users: 4, jobs: 2 },
    blobs: { present: 1, missing: 2 },
    badStatuses: ["error"],
    twinIdentities: [],
  };

  it("names each duplicated identity, its keeper, and the users it detaches", () => {
    const lines = formatDryRunReport({
      ...base,
      twinIdentities: [
        {
          provider: "oidc",
          externalId: "ext-twin",
          count: 3,
          users: [
            { id: "u-twin-b", username: "sso-user", keepsIdentity: true },
            { id: "u-twin-a", username: "sso-user-2", keepsIdentity: false },
            { id: "u-twin-c", username: "sso-user-3", keepsIdentity: false },
          ],
        },
      ],
    });
    const identity = lines.find((l) => l.includes("external identity"));
    expect(identity).toContain('oidc "ext-twin"');
    expect(identity).toContain("shared by 3 users");
    expect(identity).toContain("sso-user (id u-twin-b) keeps it");
    expect(identity).toContain("sso-user-2 (id u-twin-a)");
    expect(identity).toContain("sso-user-3 (id u-twin-c)");
    // The preview is partial: an identity the target holds needs a live database.
    expect(lines.some((l) => l.includes("reported after the import runs"))).toBe(true);
    // Existing lines are untouched.
    expect(lines).toContain('  rows per table: {"users":4,"jobs":2}');
    expect(lines).toContain("  library blobs: 1 present, 2 missing");
    expect(lines).toContain(
      "  WARNING: some saved-library files are missing from the files directory.",
    );
    expect(lines).toContain("  job statuses to be mapped: error -> failed/processing");
    expect(lines).toContain("  would import 6 rows total (sessions are intentionally skipped).");
  });

  it("uses singular phrasing for one detached row", () => {
    const lines = formatDryRunReport({
      ...base,
      twinIdentities: [
        {
          provider: "oidc",
          externalId: "ext-1",
          count: 2,
          users: [
            { id: "u-1", username: "one", keepsIdentity: true },
            { id: "u-2", username: "two", keepsIdentity: false },
          ],
        },
      ],
    });
    expect(lines.find((l) => l.includes("external identity"))).toContain(
      "two (id u-2) is imported without it",
    );
  });

  it("says nothing about identities when the source has none", () => {
    const lines = formatDryRunReport(base);
    expect(lines.some((l) => l.includes("external identity"))).toBe(false);
    expect(lines.some((l) => l.includes("reported after the import runs"))).toBe(false);
  });
});

describe("detachedSummarySuffix", () => {
  it("formats zero, one, and multiple detached identities", () => {
    expect(detachedSummarySuffix(0)).toBe("");
    expect(detachedSummarySuffix(1)).toBe("; 1 user imported without their SSO identity");
    expect(detachedSummarySuffix(2)).toBe("; 2 users imported without their SSO identity");
  });
});

describe("runBootImport", () => {
  beforeEach(async () => {
    await truncateMigratedTables();
  });

  afterAll(async () => {
    await truncateMigratedTables();
  });

  it("records detached SSO identities in the sqlite_import marker and logs the count", async () => {
    const dir = mkdtempSync(join(tmpdir(), "boot-import-twins-"));
    const dbPath = join(dir, "snapotter.db");
    const filesDir = join(dir, "files");
    mkdirSync(filesDir, { recursive: true });

    buildLegacySqlite(dbPath);
    const s = new Database(dbPath);
    try {
      const ins = s.prepare(
        `INSERT INTO users (id, username, password_hash, role, team, must_change_password,
          auth_provider, external_id, email, created_at, updated_at)
         VALUES (?,?,NULL,'user','Default',0,?,?,NULL,?,?)`,
      );
      ins.run("u-twin-b", "sso-user", "oidc", "ext-twin", 1748000000, 1748000000);
      ins.run("u-twin-a", "sso-user-2", "oidc", "ext-twin", 1748000060, 1748000060);
      ins.run("u-twin-c", "sso-user-3", "oidc", "ext-twin", 1748000120, 1748000120);
    } finally {
      s.close();
    }

    const logs: string[] = [];
    const logSpy = vi.spyOn(logger, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const warns: string[] = [];
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation((...args: unknown[]) => {
      warns.push(args.map(String).join(" "));
    });
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const state = await runBootImport({
        SQLITE_MIGRATE_PATH: dbPath,
        DATA_DIR: dir,
        FILES_STORAGE_PATH: filesDir,
      });
      expect(state).toBe("import");
      // The per-identity warnings come from migrateFromSqlite; on boot they go
      // to the logger (and so the support bundle), not the console.
      expect(consoleWarn).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      consoleWarn.mockRestore();
    }
    expect(warns.filter((w) => w.includes("u-twin-a") || w.includes("u-twin-c"))).toHaveLength(2);

    const marker = await getImportMarker();
    expect(marker?.status).toBe("completed");
    expect(marker?.detached).toEqual([
      {
        id: "u-twin-a",
        username: "sso-user-2",
        authProvider: "oidc",
        externalId: "ext-twin",
        keptBy: { id: "u-twin-b", username: "sso-user" },
      },
      {
        id: "u-twin-c",
        username: "sso-user-3",
        authProvider: "oidc",
        externalId: "ext-twin",
        keptBy: { id: "u-twin-b", username: "sso-user" },
      },
    ]);

    const importedLine = logs.find((l) => l.startsWith("Imported 1.x SQLite database:"));
    expect(importedLine).toBeDefined();
    expect(importedLine).toContain("; 2 users imported without their SSO identity");
  });

  it("uses singular phrasing when 1 user is imported without their SSO identity", async () => {
    const dir = mkdtempSync(join(tmpdir(), "boot-import-one-twin-"));
    const dbPath = join(dir, "snapotter.db");
    const filesDir = join(dir, "files");
    mkdirSync(filesDir, { recursive: true });

    buildLegacySqlite(dbPath);
    const s = new Database(dbPath);
    try {
      const ins = s.prepare(
        `INSERT INTO users (id, username, password_hash, role, team, must_change_password,
          auth_provider, external_id, email, created_at, updated_at)
         VALUES (?,?,NULL,'user','Default',0,?,?,NULL,?,?)`,
      );
      ins.run("u-twin-1", "sso-1", "oidc", "ext-1", 1748000000, 1748000000);
      ins.run("u-twin-2", "sso-2", "oidc", "ext-1", 1748000060, 1748000060);
    } finally {
      s.close();
    }

    const logs: string[] = [];
    const logSpy = vi.spyOn(logger, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      await runBootImport({
        SQLITE_MIGRATE_PATH: dbPath,
        DATA_DIR: dir,
        FILES_STORAGE_PATH: filesDir,
      });
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }

    const importedLine = logs.find((l) => l.startsWith("Imported 1.x SQLite database:"));
    expect(importedLine).toContain("; 1 user imported without their SSO identity");
  });

  it("records an empty detached list and omits the suffix when no identities were detached", async () => {
    const dir = mkdtempSync(join(tmpdir(), "boot-import-clean-"));
    const dbPath = join(dir, "snapotter.db");
    const filesDir = join(dir, "files");
    mkdirSync(filesDir, { recursive: true });

    buildLegacySqlite(dbPath);
    await seedRealistic1xData(dbPath);

    const logs: string[] = [];
    const logSpy = vi.spyOn(logger, "info").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    try {
      await runBootImport({
        SQLITE_MIGRATE_PATH: dbPath,
        DATA_DIR: dir,
        FILES_STORAGE_PATH: filesDir,
      });
    } finally {
      logSpy.mockRestore();
    }

    const marker = await getImportMarker();
    expect(marker?.status).toBe("completed");
    expect(marker?.detached).toEqual([]);

    const importedLine = logs.find((l) => l.startsWith("Imported 1.x SQLite database:"));
    expect(importedLine).toBeDefined();
    expect(importedLine).not.toContain("without their SSO identity");
  });
});
