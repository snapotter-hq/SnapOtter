/**
 * Integration tests for the system job dispatcher and schedulers.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Job } from "bullmq";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { runMigrations } from "../../../apps/api/src/db/migrate.js";
import { closeQueues, getQueue } from "../../../apps/api/src/jobs/queues.js";
import {
  decideExpiry,
  runSystemJob,
  SYSTEM_JOBS,
  scheduleSystemJobs,
} from "../../../apps/api/src/jobs/system-jobs.js";
import * as enterpriseFeature from "../../../apps/api/src/lib/enterprise-feature.js";
import { logger } from "../../../apps/api/src/lib/logger.js";
import type { ObjectInfo } from "../../../apps/api/src/lib/object-storage.js";
import * as objectStorage from "../../../apps/api/src/lib/object-storage.js";

beforeAll(async () => {
  await runMigrations();
});

afterAll(async () => {
  const q = getQueue("system");
  for (const name of Object.values(SYSTEM_JOBS)) {
    await q.removeJobScheduler(name).catch(() => {});
  }
  await closeQueues();
});

// -- decideExpiry (pure function) ---------------------------------------------

describe("decideExpiry", () => {
  const cutoff = Date.now() - 3600_000;

  it("expires local dir whose mtimeMs is older than cutoff", () => {
    const dir: ObjectInfo = { key: "uploads/job-old", size: 0, mtimeMs: cutoff - 1000 };
    expect(decideExpiry(dir, cutoff, new Map())).toBe("expired");
  });

  it("keeps local dir whose mtimeMs is newer than cutoff", () => {
    const dir: ObjectInfo = { key: "uploads/job-new", size: 0, mtimeMs: cutoff + 1000 };
    expect(decideExpiry(dir, cutoff, new Map())).toBe("keep");
  });

  it("expires S3 dir (mtimeMs=0) with old completed row", () => {
    const dir: ObjectInfo = { key: "outputs/job-s3", size: 0, mtimeMs: 0 };
    const rows = new Map([
      ["job-s3", { createdAt: new Date(cutoff - 2000), completedAt: new Date(cutoff - 1000) }],
    ]);
    expect(decideExpiry(dir, cutoff, rows)).toBe("expired");
  });

  it("keeps S3 dir (mtimeMs=0) with recent row", () => {
    const dir: ObjectInfo = { key: "outputs/job-s3-new", size: 0, mtimeMs: 0 };
    const rows = new Map([
      ["job-s3-new", { createdAt: new Date(cutoff + 1000), completedAt: null }],
    ]);
    expect(decideExpiry(dir, cutoff, rows)).toBe("keep");
  });

  it("skips S3 dir (mtimeMs=0) without a jobs row", () => {
    const dir: ObjectInfo = { key: "uploads/orphan-x", size: 0, mtimeMs: 0 };
    expect(decideExpiry(dir, cutoff, new Map())).toBe("skip");
  });

  it("uses completedAt over createdAt when both are present", () => {
    const dir: ObjectInfo = { key: "outputs/job-both", size: 0, mtimeMs: 0 };
    // createdAt is old but completedAt is recent: dir should be kept
    const rows = new Map([
      ["job-both", { createdAt: new Date(cutoff - 5000), completedAt: new Date(cutoff + 1000) }],
    ]);
    expect(decideExpiry(dir, cutoff, rows)).toBe("keep");
  });
});

// -- runSystemJob -------------------------------------------------------------

describe("runSystemJob", () => {
  const testUserId = `sys-test-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    await db.insert(schema.users).values({
      id: testUserId,
      username: `systest-${randomUUID().slice(0, 8)}`,
      passwordHash: "hash",
      role: "user",
      team: "Default",
      mustChangePassword: false,
    });
  });

  afterAll(async () => {
    await db
      .delete(schema.sessions)
      .where(eq(schema.sessions.userId, testUserId))
      .catch(() => {});
    await db
      .delete(schema.users)
      .where(eq(schema.users.id, testUserId))
      .catch(() => {});
  });

  it("storageTtl removes stale local dirs and keeps fresh ones", async () => {
    const staleJobId = `oldjob-${randomUUID().slice(0, 8)}`;
    const freshJobId = `newjob-${randomUUID().slice(0, 8)}`;

    const staleDir = join(env.WORKSPACE_PATH, "uploads", staleJobId);
    const freshDir = join(env.WORKSPACE_PATH, "uploads", freshJobId);

    mkdirSync(staleDir, { recursive: true });
    writeFileSync(join(staleDir, "f.txt"), "stale");
    // Write file first, THEN backdate the directory mtime
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(join(staleDir, "f.txt"), past, past);
    utimesSync(staleDir, past, past);

    mkdirSync(freshDir, { recursive: true });
    writeFileSync(join(freshDir, "g.txt"), "fresh");

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
    expect((result as { removed: number }).removed).toBeGreaterThanOrEqual(1);
    expect(existsSync(staleDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);

    await rm(freshDir, { recursive: true, force: true }).catch(() => {});
  });

  it("storageTtl skips the global sweep instead of falling back to FILE_MAX_AGE_HOURS when reading tempFileMaxAgeHours fails (#1525)", async () => {
    const protectedJobId = `protected-${randomUUID().slice(0, 8)}`;
    const protectedDir = join(env.WORKSPACE_PATH, "uploads", protectedJobId);

    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, "f.txt"), "protected");
    // Older than FILE_MAX_AGE_HOURS (1h in test env), younger than the admin's 168h setting
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(join(protectedDir, "f.txt"), twoHoursAgo, twoHoursAgo);
    utimesSync(protectedDir, twoHoursAgo, twoHoursAgo);

    await db
      .insert(schema.settings)
      .values({ key: "tempFileMaxAgeHours", value: "168" })
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value: "168", updatedAt: new Date() },
      });

    const readError = new Error("connection terminated unexpectedly");
    const originalSelect = db.select.bind(db);
    const selectSpy = vi.spyOn(db, "select").mockImplementation((...args: unknown[]) => {
      // biome-ignore lint/suspicious/noExplicitAny: passthrough to the real overloaded implementation
      const builder = (originalSelect as any)(...args);
      const originalFrom = builder.from.bind(builder);
      builder.from = (table: unknown) => {
        if (table === schema.settings) {
          throw readError;
        }
        return originalFrom(table);
      };
      return builder;
    });
    const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    try {
      const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      expect((result as { removed: number }).removed).toBe(0);
      expect(existsSync(protectedDir)).toBe(true);
      expect(errSpy).toHaveBeenCalledWith(
        { err: readError },
        "Storage TTL: tempFileMaxAgeHours read failed; skipping global sweep",
      );

      // Corrupt or non-positive setting values also skip the global sweep rather than falling back to FILE_MAX_AGE_HOURS (#2752)
      selectSpy.mockRestore();
      const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
      try {
        for (const invalid of ["corrupt", "", "0", "-5", "Infinity", "1abc"]) {
          warnSpy.mockClear();
          await db
            .update(schema.settings)
            .set({ value: invalid, updatedAt: new Date() })
            .where(eq(schema.settings.key, "tempFileMaxAgeHours"));

          const corruptResult = await runSystemJob({
            name: SYSTEM_JOBS.storageTtl,
          } as unknown as Job);
          expect((corruptResult as { removed: number }).removed).toBe(0);
          expect(existsSync(protectedDir)).toBe(true);
          expect(warnSpy).toHaveBeenCalledWith(
            { key: "tempFileMaxAgeHours", value: invalid },
            "invalid numeric setting, using default",
          );
        }

        // Restoring a valid 168h setting continues protecting the 2-hour-old directory without warnings
        warnSpy.mockClear();
        await db
          .update(schema.settings)
          .set({ value: "168", updatedAt: new Date() })
          .where(eq(schema.settings.key, "tempFileMaxAgeHours"));

        const recoveredResult = await runSystemJob({
          name: SYSTEM_JOBS.storageTtl,
        } as unknown as Job);
        expect((recoveredResult as { removed: number }).removed).toBe(0);
        expect(existsSync(protectedDir)).toBe(true);
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    } finally {
      selectSpy.mockRestore();
      errSpy.mockRestore();
      await rm(protectedDir, { recursive: true, force: true }).catch(() => {});
      await db
        .delete(schema.settings)
        .where(eq(schema.settings.key, "tempFileMaxAgeHours"))
        .catch(() => {});
    }
  });

  it("sessionPurge deletes expired sessions", async () => {
    const sessionId = `sess-${randomUUID().slice(0, 8)}`;
    await db.insert(schema.sessions).values({
      id: sessionId,
      userId: testUserId,
      expiresAt: new Date(Date.now() - 86_400_000),
    });

    await runSystemJob({ name: SYSTEM_JOBS.sessionPurge } as unknown as Job);

    const [row] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, sessionId));
    expect(row).toBeUndefined();
  });

  it("retention removes old completed jobs and old audit rows", async () => {
    const oldJobId = `old-j-${randomUUID().slice(0, 8)}`;
    const freshJobId = `new-j-${randomUUID().slice(0, 8)}`;
    const oldAuditId = `old-a-${randomUUID().slice(0, 8)}`;

    await db.execute(
      sql`INSERT INTO jobs (id, type, status, created_at) VALUES (${oldJobId}, 'tool', 'completed', now() - interval '90 days')`,
    );

    await db.insert(schema.jobs).values({
      id: freshJobId,
      type: "tool",
      status: "completed",
    });

    await db.execute(
      sql`INSERT INTO audit_log (id, actor_username, action, created_at) VALUES (${oldAuditId}, 'test', 'test', now() - interval '90 days')`,
    );

    const origJobsRetention = env.JOBS_RETENTION_DAYS;
    const origAuditRetention = env.AUDIT_RETENTION_DAYS;
    (env as Record<string, unknown>).JOBS_RETENTION_DAYS = 30;
    (env as Record<string, unknown>).AUDIT_RETENTION_DAYS = 30;

    try {
      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);

      const [oldRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, oldJobId));
      expect(oldRow).toBeUndefined();

      const [freshRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, freshJobId));
      expect(freshRow).toBeDefined();

      const [auditRow] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, oldAuditId));
      expect(auditRow).toBeUndefined();
    } finally {
      (env as Record<string, unknown>).JOBS_RETENTION_DAYS = origJobsRetention;
      (env as Record<string, unknown>).AUDIT_RETENTION_DAYS = origAuditRetention;
      await db
        .delete(schema.jobs)
        .where(eq(schema.jobs.id, freshJobId))
        .catch(() => {});
    }
  });

  it("retention skips pruning jobs and audit_log when reading retention settings fails (#2718)", async () => {
    const protectedJobId = `prot-j-${randomUUID().slice(0, 8)}`;
    const protectedAuditId = `prot-a-${randomUUID().slice(0, 8)}`;

    // Aged 60 days: older than env defaults (30d), younger than the admin's 365d setting
    await db.execute(
      sql`INSERT INTO jobs (id, type, status, created_at) VALUES (${protectedJobId}, 'tool', 'completed', now() - interval '60 days')`,
    );
    await db.execute(
      sql`INSERT INTO audit_log (id, actor_username, action, created_at) VALUES (${protectedAuditId}, 'test', 'test', now() - interval '60 days')`,
    );

    await db
      .insert(schema.settings)
      .values([
        { key: "jobsRetentionDays", value: "365" },
        { key: "auditRetentionDays", value: "365" },
      ])
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value: "365", updatedAt: new Date() },
      });

    const origJobsRetention = env.JOBS_RETENTION_DAYS;
    const origAuditRetention = env.AUDIT_RETENTION_DAYS;
    (env as Record<string, unknown>).JOBS_RETENTION_DAYS = 30;
    (env as Record<string, unknown>).AUDIT_RETENTION_DAYS = 30;

    const readError = new Error("connection terminated unexpectedly");
    const originalSelect = db.select.bind(db);
    let settingsSelectCount = 0;
    const selectSpy = vi.spyOn(db, "select").mockImplementation((...args: unknown[]) => {
      // biome-ignore lint/suspicious/noExplicitAny: passthrough to the real overloaded implementation
      const builder = (originalSelect as any)(...args);
      const originalFrom = builder.from.bind(builder);
      builder.from = (table: unknown) => {
        if (table === schema.settings && settingsSelectCount < 2) {
          settingsSelectCount++;
          throw readError;
        }
        return originalFrom(table);
      };
      return builder;
    });
    const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});

    try {
      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);

      const [jobRow] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, protectedJobId));
      expect(jobRow).toBeDefined();

      const [auditRow] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, protectedAuditId));
      expect(auditRow).toBeDefined();

      expect(errSpy).toHaveBeenCalledWith(
        { err: readError },
        "Retention: jobsRetentionDays read failed; skipping jobs sweep",
      );
      expect(errSpy).toHaveBeenCalledWith(
        { err: readError },
        "Retention: auditRetentionDays read failed; skipping audit_log sweep",
      );

      // Corrupt setting values also skip pruning rather than falling back to 30d
      selectSpy.mockRestore();
      await db
        .update(schema.settings)
        .set({ value: "corrupt", updatedAt: new Date() })
        .where(inArray(schema.settings.key, ["jobsRetentionDays", "auditRetentionDays"]));

      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);

      const [jobRowAfterCorrupt] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, protectedJobId));
      expect(jobRowAfterCorrupt).toBeDefined();

      const [auditRowAfterCorrupt] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, protectedAuditId));
      expect(auditRowAfterCorrupt).toBeDefined();

      // Restoring valid 365d settings continues protecting the 60-day-old rows
      await db
        .update(schema.settings)
        .set({ value: "365", updatedAt: new Date() })
        .where(inArray(schema.settings.key, ["jobsRetentionDays", "auditRetentionDays"]));

      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);

      const [jobRowAfterRecovery] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, protectedJobId));
      expect(jobRowAfterRecovery).toBeDefined();

      const [auditRowAfterRecovery] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, protectedAuditId));
      expect(auditRowAfterRecovery).toBeDefined();
    } finally {
      selectSpy.mockRestore();
      errSpy.mockRestore();
      warnSpy.mockRestore();
      (env as Record<string, unknown>).JOBS_RETENTION_DAYS = origJobsRetention;
      (env as Record<string, unknown>).AUDIT_RETENTION_DAYS = origAuditRetention;
      await db
        .delete(schema.jobs)
        .where(eq(schema.jobs.id, protectedJobId))
        .catch(() => {});
      await db
        .delete(schema.auditLog)
        .where(eq(schema.auditLog.id, protectedAuditId))
        .catch(() => {});
      await db
        .delete(schema.settings)
        .where(inArray(schema.settings.key, ["jobsRetentionDays", "auditRetentionDays"]))
        .catch(() => {});
    }
  });

  it("retention fails closed on corrupt or unreadable tamperResistantAudit and isolates jobs delete errors (#2736)", async () => {
    const oldJobId = `iso-j-${randomUUID().slice(0, 8)}`;
    const oldAuditId = `iso-a-${randomUUID().slice(0, 8)}`;

    await db.execute(
      sql`INSERT INTO jobs (id, type, status, created_at) VALUES (${oldJobId}, 'tool', 'completed', now() - interval '60 days')`,
    );
    await db.execute(
      sql`INSERT INTO audit_log (id, actor_username, action, created_at) VALUES (${oldAuditId}, 'test', 'test', now() - interval '60 days')`,
    );

    await db
      .insert(schema.settings)
      .values([
        { key: "jobsRetentionDays", value: "30" },
        { key: "auditRetentionDays", value: "30" },
        { key: "tamperResistantAudit", value: "TRUE" },
      ])
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: { value: sql`excluded.value`, updatedAt: new Date() },
      });

    const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    let selectSpy: { mockRestore(): void } | undefined;
    let executeSpy: { mockRestore(): void } | undefined;

    try {
      // 1. Corrupt non-"false" tamperResistantAudit ("TRUE") fails closed:
      //    old jobs row is pruned, old audit_log row is preserved with a warning.
      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);

      const [jobAfterCorruptTamper] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, oldJobId));
      expect(jobAfterCorruptTamper).toBeUndefined();

      const [auditAfterCorruptTamper] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, oldAuditId));
      expect(auditAfterCorruptTamper).toBeDefined();
      expect(warnSpy).toHaveBeenCalledWith(
        { key: "tamperResistantAudit", value: "TRUE" },
        "invalid boolean setting, treating tamperResistantAudit as enabled",
      );

      // 2. Unreadable tamperResistantAudit also fails closed:
      await db
        .update(schema.settings)
        .set({ value: "false", updatedAt: new Date() })
        .where(eq(schema.settings.key, "tamperResistantAudit"));

      const tamperReadErr = new Error("tamperResistantAudit query failed");
      const originalSelect = db.select.bind(db);
      let settingsSelectCount = 0;
      selectSpy = vi.spyOn(db, "select").mockImplementation((...args: unknown[]) => {
        // biome-ignore lint/suspicious/noExplicitAny: passthrough to the real overloaded implementation
        const builder = (originalSelect as any)(...args);
        const originalFrom = builder.from.bind(builder);
        builder.from = (table: unknown) => {
          if (table === schema.settings) {
            settingsSelectCount++;
            if (settingsSelectCount === 3) {
              throw tamperReadErr;
            }
          }
          return originalFrom(table);
        };
        return builder;
      });

      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);
      selectSpy.mockRestore();

      const [auditAfterReadErr] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, oldAuditId));
      expect(auditAfterReadErr).toBeDefined();
      expect(errSpy).toHaveBeenCalledWith(
        { err: tamperReadErr },
        "Retention: tamperResistantAudit read failed; skipping audit_log sweep",
      );

      // 3. When DELETE FROM jobs fails, retentionSweep logs the error and still
      //    prunes audit_log when tamperResistantAudit is "false":
      await db.execute(
        sql`INSERT INTO jobs (id, type, status, created_at) VALUES (${oldJobId}, 'tool', 'completed', now() - interval '60 days')`,
      );
      const jobsDeleteErr = new Error("canceling statement due to lock timeout");
      const originalExecute = db.execute.bind(db);
      let executeCount = 0;
      executeSpy = vi.spyOn(db, "execute").mockImplementation(((query: unknown) => {
        executeCount++;
        if (executeCount === 1) {
          return Promise.reject(jobsDeleteErr);
        }
        return originalExecute(query as Parameters<typeof db.execute>[0]);
      }) as typeof db.execute);

      await runSystemJob({ name: SYSTEM_JOBS.retention } as unknown as Job);
      executeSpy.mockRestore();

      expect(errSpy).toHaveBeenCalledWith({ err: jobsDeleteErr }, "Retention: jobs sweep failed");
      const [jobStillPresent] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.id, oldJobId));
      expect(jobStillPresent).toBeDefined();

      const [auditNowPruned] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.id, oldAuditId));
      expect(auditNowPruned).toBeUndefined();
    } finally {
      selectSpy?.mockRestore();
      executeSpy?.mockRestore();
      errSpy.mockRestore();
      warnSpy.mockRestore();
      await db
        .delete(schema.jobs)
        .where(eq(schema.jobs.id, oldJobId))
        .catch(() => {});
      await db
        .delete(schema.auditLog)
        .where(eq(schema.auditLog.id, oldAuditId))
        .catch(() => {});
      await db
        .delete(schema.settings)
        .where(
          inArray(schema.settings.key, [
            "jobsRetentionDays",
            "auditRetentionDays",
            "tamperResistantAudit",
          ]),
        )
        .catch(() => {});
    }
  });

  it("throws on unknown system job name", async () => {
    await expect(runSystemJob({ name: "system:bogus" } as unknown as Job)).rejects.toThrow(
      "Unknown system job: system:bogus",
    );
  });

  it("continues sweeping when a per-dir deletePrefix fails", async () => {
    const failJobId = `fail-${randomUUID().slice(0, 8)}`;
    const okJobId = `ok-${randomUUID().slice(0, 8)}`;

    const failDir = join(env.WORKSPACE_PATH, "uploads", failJobId);
    const okDir = join(env.WORKSPACE_PATH, "uploads", okJobId);

    mkdirSync(failDir, { recursive: true });
    writeFileSync(join(failDir, "a.txt"), "fail");
    mkdirSync(okDir, { recursive: true });
    writeFileSync(join(okDir, "b.txt"), "ok");

    // Backdate both dirs so they are expired
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(join(failDir, "a.txt"), past, past);
    utimesSync(failDir, past, past);
    utimesSync(join(okDir, "b.txt"), past, past);
    utimesSync(okDir, past, past);

    const realDeletePrefix = objectStorage.deletePrefix;
    const spy = vi
      .spyOn(objectStorage, "deletePrefix")
      .mockImplementation(async (prefix: string) => {
        if (prefix.includes(failJobId)) {
          throw new Error("S3 partial failure");
        }
        return realDeletePrefix(prefix);
      });

    try {
      const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      const typed = result as { removed: number; failed: number };
      expect(typed.removed).toBeGreaterThanOrEqual(1);
      expect(typed.failed).toBeGreaterThanOrEqual(1);
      // The ok dir should have been cleaned
      expect(existsSync(okDir)).toBe(false);
      // The fail dir should still exist (deletion failed)
      expect(existsSync(failDir)).toBe(true);
    } finally {
      spy.mockRestore();
      await rm(failDir, { recursive: true, force: true }).catch(() => {});
      await rm(okDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  it.skipIf(isRoot)(
    "counts and logs a permission fault on uploads/ while still sweeping expired dirs under outputs/ (#1498)",
    async () => {
      const staleOutId = `stale-out-${randomUUID().slice(0, 8)}`;
      const staleOutDir = join(env.WORKSPACE_PATH, "outputs", staleOutId);
      const uploadsRoot = join(env.WORKSPACE_PATH, "uploads");

      mkdirSync(uploadsRoot, { recursive: true });
      mkdirSync(staleOutDir, { recursive: true });
      writeFileSync(join(staleOutDir, "out.txt"), "stale");
      const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
      utimesSync(join(staleOutDir, "out.txt"), past, past);
      utimesSync(staleOutDir, past, past);

      const { chmod } = await import("node:fs/promises");
      await chmod(uploadsRoot, 0o000);
      const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      try {
        const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
        const typed = result as { removed: number; failed: number };
        expect(typed.removed).toBeGreaterThanOrEqual(1);
        expect(typed.failed).toBe(1);
        expect(existsSync(staleOutDir)).toBe(false);
        const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
        expect(logged).toMatch(/uploads: EACCES|uploads: EPERM/);
      } finally {
        errSpy.mockRestore();
        await chmod(uploadsRoot, 0o755).catch(() => {});
        await rm(staleOutDir, { recursive: true, force: true }).catch(() => {});
      }
    },
  );

  // #1412: the sweep expired dirs by age alone, so a job that waited in the
  // queue past FILE_MAX_AGE_HOURS lost its input before the worker ran it.
  describe("in-flight jobs (#1412)", () => {
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const createdIds: string[] = [];
    const createdDirs: string[] = [];

    afterAll(async () => {
      for (const d of createdDirs) await rm(d, { recursive: true, force: true }).catch(() => {});
      if (createdIds.length > 0) {
        await db.delete(schema.jobs).where(inArray(schema.jobs.id, createdIds));
      }
    });

    async function insertJob(
      id: string,
      type: string,
      status: "queued" | "processing" | "completed" | "failed" | "canceled",
      extra: { deleteAfter?: Date; toolId?: string | null } = {},
    ): Promise<void> {
      createdIds.push(id);
      await db.insert(schema.jobs).values({
        id,
        userId: testUserId,
        toolId: "resize",
        type,
        status,
        createdAt: past,
        ...extra,
      });
    }

    /** A job dir with one file, both backdated past the TTL cutoff. */
    function staleDir(prefix: "uploads" | "outputs", dirId: string): string {
      const dir = join(env.WORKSPACE_PATH, prefix, dirId);
      createdDirs.push(dir);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "f.bin"), "x");
      utimesSync(join(dir, "f.bin"), past, past);
      utimesSync(dir, past, past);
      return dir;
    }

    it("keeps a queued or processing job's stale input and still expires a finished job's", async () => {
      const queuedId = `q-${randomUUID()}`;
      const processingId = `p-${randomUUID()}`;
      const doneId = `d-${randomUUID()}`;
      const failedId = `f-${randomUUID()}`;
      const canceledId = `c-${randomUUID()}`;
      await insertJob(queuedId, "single", "queued");
      await insertJob(processingId, "single", "processing");
      await insertJob(doneId, "single", "completed");
      await insertJob(failedId, "single", "failed");
      await insertJob(canceledId, "single", "canceled");
      const queuedDir = staleDir("uploads", queuedId);
      const processingDir = staleDir("uploads", processingId);
      const finishedDirs = [doneId, failedId, canceledId].map((id) => staleDir("uploads", id));

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect(existsSync(queuedDir)).toBe(true);
      expect(existsSync(processingDir)).toBe(true);
      for (const dir of finishedDirs) expect(existsSync(dir)).toBe(false);
    });

    it("does not let a progress placeholder, which reconciliation never settles, pin a stale dir", async () => {
      // A placeholder (no tool id) can stay non-terminal until the next boot,
      // so it does not count as in flight.
      const placeholderId = `ph-${randomUUID()}`;
      await insertJob(placeholderId, "batch", "processing", { toolId: null });
      const placeholderChildDir = staleDir("outputs", `${placeholderId}-f0`);

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect(existsSync(placeholderChildDir)).toBe(false);
    });

    it("keeps a queued GDPR export's dir, since reconciliation now settles those rows (#1441)", async () => {
      const systemId = `sys-${randomUUID()}`;
      await insertJob(systemId, "system", "queued", { toolId: "gdpr-export" });
      const systemDir = staleDir("outputs", systemId);

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect(existsSync(systemDir)).toBe(true);
    });

    it("keeps a finished pipeline step's output while its pipeline is still running", async () => {
      // The next step reads outputs/<pipelineId>-s0 after step 0's row is
      // already completed, so the pipeline row is what says it is in use.
      const pipelineId = randomUUID();
      await insertJob(pipelineId, "pipeline", "processing");
      await insertJob(`${pipelineId}-s0`, "pipeline-step", "completed");
      const inputDir = staleDir("uploads", pipelineId);
      const stepOutputDir = staleDir("outputs", `${pipelineId}-s0`);

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect(existsSync(inputDir)).toBe(true);
      expect(existsSync(stepOutputDir)).toBe(true);
    });

    it("keeps batch child and per-file pipeline dirs while the batch parent is queued", async () => {
      const parentId = randomUUID();
      await insertJob(parentId, "batch", "queued");
      const childDir = staleDir("uploads", `${parentId}-f0`);
      const perFileStepDir = staleDir("uploads", `${parentId}-f1-s0`);

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect(existsSync(childDir)).toBe(true);
      expect(existsSync(perFileStepDir)).toBe(true);
    });

    it("waits for a queued job to finish before honoring its passed deleteAfter deadline", async () => {
      const id = `da-${randomUUID()}`;
      await insertJob(id, "single", "queued", { deleteAfter: new Date(Date.now() - 60_000) });
      // Fresh mtime, so only the deleteAfter sweep could remove it.
      const dir = join(env.WORKSPACE_PATH, "uploads", id);
      createdDirs.push(dir);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "f.bin"), "x");

      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      expect(existsSync(dir)).toBe(true);

      await db
        .update(schema.jobs)
        .set({ status: "completed", completedAt: new Date() })
        .where(eq(schema.jobs.id, id));
      await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      expect(existsSync(dir)).toBe(false);
    });
  });
});

// #4938: a failed computeDeleteAfter at enqueue left delete_after NULL, so the
// job's files followed the global TTL instead of the team's retention.
describe("storageTtl team retention deadline backfill (#4938)", () => {
  const suffix = randomUUID().slice(0, 8);
  const overrideTeamId = `ret-team-${suffix}`;
  const plainTeamId = `plain-team-${suffix}`;
  const overrideUserId = `ret-user-${suffix}`;
  const plainUserId = `plain-user-${suffix}`;
  const createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const jobIds: string[] = [];
  const dirs: string[] = [];

  beforeAll(async () => {
    await db.insert(schema.teams).values([
      { id: overrideTeamId, name: `Retention ${suffix}`, retentionHours: 1 },
      { id: plainTeamId, name: `Plain ${suffix}` },
    ]);
    await db.insert(schema.users).values([
      {
        id: overrideUserId,
        username: `ret-${suffix}`,
        passwordHash: "hash",
        role: "user",
        team: overrideTeamId,
        mustChangePassword: false,
      },
      {
        id: plainUserId,
        username: `plain-${suffix}`,
        passwordHash: "hash",
        role: "user",
        team: plainTeamId,
        mustChangePassword: false,
      },
    ]);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => {});
    if (jobIds.length > 0) await db.delete(schema.jobs).where(inArray(schema.jobs.id, jobIds));
    await db.delete(schema.users).where(inArray(schema.users.id, [overrideUserId, plainUserId]));
    await db.delete(schema.teams).where(inArray(schema.teams.id, [overrideTeamId, plainTeamId]));
  });

  async function insertJob(
    userId: string,
    status: "queued" | "completed",
    deleteAfter: Date | null = null,
  ): Promise<string> {
    const id = `bf-${randomUUID()}`;
    jobIds.push(id);
    await db
      .insert(schema.jobs)
      .values({ id, userId, toolId: "resize", type: "single", status, createdAt, deleteAfter });
    // A fresh dir, so only the deadline sweep could remove it.
    const dir = join(env.WORKSPACE_PATH, "uploads", id);
    dirs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "f.bin"), "x");
    return id;
  }

  async function deadlineOf(id: string): Promise<Date | null> {
    const [row] = await db
      .select({ deleteAfter: schema.jobs.deleteAfter })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, id));
    return row.deleteAfter;
  }

  it("fills the missing deadline from created_at, then deletes the job on the next pass", async () => {
    vi.spyOn(enterpriseFeature, "isEnterpriseFeatureEnabled").mockImplementation(
      async (feature) => feature === "team_retention_overrides",
    );
    const missing = await insertJob(overrideUserId, "completed");
    const stillQueued = await insertJob(overrideUserId, "queued");
    const noOverride = await insertJob(plainUserId, "completed");
    const ownDeadline = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const alreadySet = await insertJob(overrideUserId, "completed", ownDeadline);
    const warnSpy = vi.spyOn(logger, "warn");

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

    expect((await deadlineOf(missing))?.getTime()).toBe(createdAt.getTime() + 60 * 60 * 1000);
    expect(await deadlineOf(stillQueued)).toBeNull();
    expect(await deadlineOf(noOverride)).toBeNull();
    expect((await deadlineOf(alreadySet))?.getTime()).toBe(ownDeadline.getTime());
    // The backfilled deadline has passed, but the job waits for the next pass.
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", missing))).toBe(true);
    const backfillLogs = warnSpy.mock.calls.filter(
      (c) => (c[0] as { jobId?: string })?.jobId === missing,
    );
    expect(backfillLogs).toHaveLength(1);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", missing))).toBe(false);
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", stillQueued))).toBe(true);
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", noOverride))).toBe(true);
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", alreadySet))).toBe(true);
    // Logged once: the second pass found nothing left to fill in.
    expect(
      warnSpy.mock.calls.filter((c) => (c[0] as { jobId?: string })?.jobId === missing),
    ).toHaveLength(1);
  });
});

// #5121: before #5100, enqueue wrote a FILE_MAX_AGE_HOURS deadline for a team
// with no override, so those files expired on the env value instead of the
// global tempFileMaxAgeHours setting.
describe("storageTtl clears deadlines no team override backs (#5121)", () => {
  const suffix = randomUUID().slice(0, 8);
  const overrideTeamId = `stale-ret-team-${suffix}`;
  const plainTeamId = `stale-plain-team-${suffix}`;
  const overrideUserId = `stale-ret-user-${suffix}`;
  const plainUserId = `stale-plain-user-${suffix}`;
  // users.team has no foreign key, so a member can point at a deleted team.
  const orphanUserId = `stale-orphan-user-${suffix}`;
  const userIds = [overrideUserId, plainUserId, orphanUserId];
  const jobIds: string[] = [];
  const dirs: string[] = [];

  beforeAll(async () => {
    await db.insert(schema.teams).values([
      { id: overrideTeamId, name: `Stale retention ${suffix}`, retentionHours: 1 },
      { id: plainTeamId, name: `Stale plain ${suffix}` },
    ]);
    await db.insert(schema.users).values(
      [
        [overrideUserId, overrideTeamId],
        [plainUserId, plainTeamId],
        [orphanUserId, `gone-team-${suffix}`],
      ].map(([id, team]) => ({
        id,
        username: id,
        passwordHash: "hash",
        role: "user",
        team,
        mustChangePassword: false,
      })),
    );
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => {});
    if (jobIds.length > 0) await db.delete(schema.jobs).where(inArray(schema.jobs.id, jobIds));
    await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    await db.delete(schema.teams).where(inArray(schema.teams.id, [overrideTeamId, plainTeamId]));
  });

  async function insertJob(userId: string, deleteAfter: Date): Promise<string> {
    const id = `stale-${randomUUID()}`;
    jobIds.push(id);
    await db
      .insert(schema.jobs)
      .values({ id, userId, toolId: "resize", type: "single", status: "completed", deleteAfter });
    // A fresh dir, so only the deadline sweep could remove it.
    const dir = join(env.WORKSPACE_PATH, "uploads", id);
    dirs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "f.bin"), "x");
    return id;
  }

  async function deadlineOf(id: string): Promise<Date | null> {
    const [row] = await db
      .select({ deleteAfter: schema.jobs.deleteAfter })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, id));
    return row.deleteAfter;
  }

  it("clears a passed deadline with no override behind it and keeps the files, but honors an override's", async () => {
    vi.spyOn(enterpriseFeature, "isEnterpriseFeatureEnabled").mockImplementation(
      async (feature) => feature === "team_retention_overrides",
    );
    const passed = new Date(Date.now() - 60_000);
    const noOverride = await insertJob(plainUserId, passed);
    const missingTeam = await insertJob(orphanUserId, passed);
    const override = await insertJob(overrideUserId, passed);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

    expect(await deadlineOf(noOverride)).toBeNull();
    expect(await deadlineOf(missingTeam)).toBeNull();
    expect((await deadlineOf(override))?.getTime()).toBe(passed.getTime());
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", noOverride))).toBe(true);
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", missingTeam))).toBe(true);
    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", override))).toBe(false);
  });

  it("leaves the deadline in place when team retention overrides are not licensed", async () => {
    vi.spyOn(enterpriseFeature, "isEnterpriseFeatureEnabled").mockResolvedValue(false);
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const noOverride = await insertJob(plainUserId, future);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

    expect((await deadlineOf(noOverride))?.getTime()).toBe(future.getTime());
  });
});

// #1526: the deleteAfter sweep left delete_after set, so every finished job
// past its deadline was selected and deleted again on every sweep, and the
// "cleaned up N jobs" line recounted the same rows until retention pruned them.
describe("storageTtl deleteAfter purge marker (#1526)", () => {
  const testUserId = `purge-user-${randomUUID().slice(0, 8)}`;
  const jobIds: string[] = [];
  const dirs: string[] = [];

  beforeAll(async () => {
    await db.insert(schema.users).values({
      id: testUserId,
      username: `purge-${randomUUID().slice(0, 8)}`,
      passwordHash: "hash",
      role: "user",
      team: "Default",
      mustChangePassword: false,
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => {});
    if (jobIds.length > 0) await db.delete(schema.jobs).where(inArray(schema.jobs.id, jobIds));
    await db
      .delete(schema.users)
      .where(eq(schema.users.id, testUserId))
      .catch(() => {});
  });

  /** A finished job past its deadline with a fresh dir only the deadline can remove. */
  async function insertExpiredJob(): Promise<{ id: string; dir: string }> {
    const id = `purge-${randomUUID()}`;
    jobIds.push(id);
    await db.insert(schema.jobs).values({
      id,
      userId: testUserId,
      toolId: "resize",
      type: "single",
      status: "completed",
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      deleteAfter: new Date(Date.now() - 60_000),
    });
    const dir = join(env.WORKSPACE_PATH, "uploads", id);
    dirs.push(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "f.bin"), "x");
    return { id, dir };
  }

  async function purgedAtOf(id: string): Promise<Date | null> {
    const [row] = await db
      .select({ purgedAt: schema.jobs.purgedAt })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, id));
    return row.purgedAt;
  }

  function deleteAfterLogs(spy: { mock: { calls: unknown[][] } }): string[] {
    return spy.mock.calls
      .map((c) => String(c[0]))
      .filter((m) => /cleaned up \d+ jobs by deleteAfter/.test(m));
  }

  it("deletes and counts once, then selects nothing on the next sweep", async () => {
    const { id, dir } = await insertExpiredJob();
    const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => {});

    try {
      const first = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      expect((first as { removed: number }).removed).toBeGreaterThanOrEqual(1);
      expect(existsSync(dir)).toBe(false);
      expect(await purgedAtOf(id)).not.toBeNull();
      expect(deleteAfterLogs(infoSpy)).toEqual(["Storage TTL: cleaned up 1 jobs by deleteAfter"]);

      const second = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
      // The row is still there (retention prunes it later) but not a candidate,
      // so the deadline sweep neither deletes nor recounts it.
      expect(await purgedAtOf(id)).not.toBeNull();
      expect(deleteAfterLogs(infoSpy)).toHaveLength(1);
      expect((second as { failed: number }).failed).toBe(0);
    } finally {
      infoSpy.mockRestore();
    }
  });

  it("keeps a job retryable when one prefix fails, then marks it once the retry succeeds", async () => {
    const { id, dir } = await insertExpiredJob();
    const errSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    const realDeletePrefix = objectStorage.deletePrefix;
    const spy = vi
      .spyOn(objectStorage, "deletePrefix")
      .mockImplementation(async (prefix: string) => {
        if (prefix === `uploads/${id}`) throw new Error("S3 partial failure");
        return realDeletePrefix(prefix);
      });

    try {
      const first = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);

      expect((first as { failed: number }).failed).toBeGreaterThanOrEqual(1);
      expect(existsSync(dir)).toBe(true);
      expect(await purgedAtOf(id)).toBeNull();
      const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(logged).toContain(`uploads/${id}: S3 partial failure`);

      spy.mockRestore();
      const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => {});
      try {
        await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as unknown as Job);
        expect(existsSync(dir)).toBe(false);
        expect(await purgedAtOf(id)).not.toBeNull();
        expect(deleteAfterLogs(infoSpy)).toEqual(["Storage TTL: cleaned up 1 jobs by deleteAfter"]);
      } finally {
        infoSpy.mockRestore();
      }
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

// -- scheduleSystemJobs -------------------------------------------------------

describe("scheduleSystemJobs", () => {
  it("registers all three system job schedulers", async () => {
    await scheduleSystemJobs();
    const q = getQueue("system");
    const schedulers = await q.getJobSchedulers();
    const ids = schedulers.map((s) => s.key);
    expect(ids).toContain(SYSTEM_JOBS.storageTtl);
    expect(ids).toContain(SYSTEM_JOBS.sessionPurge);
    expect(ids).toContain(SYSTEM_JOBS.retention);
  });

  it("skips storageTtl scheduler when CLEANUP_INTERVAL_MINUTES <= 0", async () => {
    const orig = env.CLEANUP_INTERVAL_MINUTES;
    (env as Record<string, unknown>).CLEANUP_INTERVAL_MINUTES = 0;

    try {
      const q = getQueue("system");
      for (const name of Object.values(SYSTEM_JOBS)) {
        await q.removeJobScheduler(name).catch(() => {});
      }

      await scheduleSystemJobs();
      const schedulers = await q.getJobSchedulers();
      const ids = schedulers.map((s) => s.key);
      expect(ids).not.toContain(SYSTEM_JOBS.storageTtl);
      expect(ids).toContain(SYSTEM_JOBS.sessionPurge);
      expect(ids).toContain(SYSTEM_JOBS.retention);
    } finally {
      (env as Record<string, unknown>).CLEANUP_INTERVAL_MINUTES = orig;
    }
  });

  it("removes stale storageTtl scheduler when CLEANUP_INTERVAL_MINUTES changes to 0", async () => {
    const orig = env.CLEANUP_INTERVAL_MINUTES;
    (env as Record<string, unknown>).CLEANUP_INTERVAL_MINUTES = 5;

    try {
      await scheduleSystemJobs();
      const q = getQueue("system");
      let schedulers = await q.getJobSchedulers();
      let ids = schedulers.map((s) => s.key);
      expect(ids).toContain(SYSTEM_JOBS.storageTtl);
      expect(ids).toContain(SYSTEM_JOBS.sessionPurge);
      expect(ids).toContain(SYSTEM_JOBS.retention);

      // Operator disables cleanup; stale scheduler must be removed
      (env as Record<string, unknown>).CLEANUP_INTERVAL_MINUTES = 0;
      await scheduleSystemJobs();
      schedulers = await q.getJobSchedulers();
      ids = schedulers.map((s) => s.key);
      expect(ids).not.toContain(SYSTEM_JOBS.storageTtl);
      expect(ids).toContain(SYSTEM_JOBS.sessionPurge);
      expect(ids).toContain(SYSTEM_JOBS.retention);
    } finally {
      (env as Record<string, unknown>).CLEANUP_INTERVAL_MINUTES = orig;
    }
  });
});

// -- on-demand sweep at the workspace cap (#5926) -----------------------------

// scheduleSystemJobs is the only thing that hands the sweep to the cap check,
// so these drive it the way boot does and then trip the cap for real.
describe("a tripped workspace cap runs the storage sweep (#5926)", () => {
  const MB = 1024 * 1024;
  const originalCap = env.MAX_WORKSPACE_SIZE_GB;
  const originalInterval = env.CLEANUP_INTERVAL_MINUTES;
  let expiredDir = "";
  let freshDir = "";
  let writeId = "";

  // An expired 2 MB result, a fresh 1 KB one, and a cap that leaves 1 MB free
  // once the expired one is gone. Whatever earlier tests left in the workspace
  // is counted into the cap, so only the expired result holds it over.
  async function fillPastCap(): Promise<void> {
    const leftover = await objectStorage.computeWorkspaceUsedBytes(env.WORKSPACE_PATH);
    expiredDir = join(env.WORKSPACE_PATH, "outputs", `expired-${randomUUID().slice(0, 8)}`);
    freshDir = join(env.WORKSPACE_PATH, "outputs", `fresh-${randomUUID().slice(0, 8)}`);
    mkdirSync(expiredDir, { recursive: true });
    writeFileSync(join(expiredDir, "big.bin"), Buffer.alloc(2 * MB));
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(join(expiredDir, "big.bin"), past, past);
    utimesSync(expiredDir, past, past);
    mkdirSync(freshDir, { recursive: true });
    writeFileSync(join(freshDir, "small.bin"), Buffer.alloc(1024));
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB =
      (leftover + 1024 + MB) / 1024 ** 3;
    // A delete drops the 30-second size cache, so the cap check measures the
    // workspace as it is now.
    await objectStorage.deletePrefix(`uploads/${randomUUID()}`);
  }

  afterEach(async () => {
    objectStorage.setWorkspaceReclaimer(null);
    (env as { MAX_WORKSPACE_SIZE_GB: number }).MAX_WORKSPACE_SIZE_GB = originalCap;
    (env as { CLEANUP_INTERVAL_MINUTES: number }).CLEANUP_INTERVAL_MINUTES = originalInterval;
    await rm(expiredDir, { recursive: true, force: true }).catch(() => {});
    await rm(freshDir, { recursive: true, force: true }).catch(() => {});
    if (writeId) await objectStorage.deletePrefix(`uploads/${writeId}`).catch(() => {});
    writeId = "";
  });

  it("deletes the expired result and stores the write, leaving fresh results alone", async () => {
    await scheduleSystemJobs();
    await fillPastCap();
    writeId = randomUUID();

    await objectStorage.putObject(`uploads/${writeId}/in.bin`, Buffer.alloc(1024));

    expect(existsSync(join(env.WORKSPACE_PATH, "uploads", writeId, "in.bin"))).toBe(true);
    expect(existsSync(expiredDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);
  });

  it("makes room for an upload the batch pre-check would otherwise refuse", async () => {
    await scheduleSystemJobs();
    await fillPastCap();

    expect(await objectStorage.workspaceHeadroomBytes(MB / 2)).toBeGreaterThanOrEqual(MB / 2);
    expect(existsSync(expiredDir)).toBe(false);
    expect(existsSync(freshDir)).toBe(true);
  });

  it("refuses the write and deletes nothing once CLEANUP_INTERVAL_MINUTES is 0", async () => {
    await scheduleSystemJobs();
    (env as { CLEANUP_INTERVAL_MINUTES: number }).CLEANUP_INTERVAL_MINUTES = 0;
    await scheduleSystemJobs();
    await fillPastCap();
    writeId = randomUUID();

    await expect(
      objectStorage.putObject(`uploads/${writeId}/in.bin`, Buffer.alloc(1024)),
    ).rejects.toMatchObject({ statusCode: 503, code: "workspace-cap" });
    expect(existsSync(expiredDir)).toBe(true);
  });
});
