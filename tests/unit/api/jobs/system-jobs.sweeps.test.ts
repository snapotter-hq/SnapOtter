/**
 * Focused unit coverage for the system-jobs sweep, scheduling, and cron-monitor
 * branches that the integration suite exercises only on the happy path:
 *   - storageTtlSweep: legal-hold users/teams, team retention deadline
 *     backfill (#4938) and stale deadline clearing (#5121), deleteAfter
 *     sweep (ok + error),
 *     maxAgeMs<=0 and empty-dir early returns, per-dir deletePrefix failure,
 *     legal-hold skip on expired dirs, and what each outcome logs.
 *   - retentionSweep: jobs/audit retention on and off, tamper-resistant guard.
 *   - scheduleSystemJobs: the CLEANUP_INTERVAL_MINUTES>0 upsert path.
 *   - enqueueSystemJob: one-shot enqueue.
 *   - withCronMonitor: monitor disabled/enabled, Sentry import failure fallback.
 *
 * A dedicated fluent db mock keyed by the `from` table drives the many chained
 * select() calls in storageTtlSweep/retentionSweep deterministically.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// The code under test logs through the API's pino logger (#1500); mock it,
// since config.js is stubbed without LOG_DIR, and read the calls from it.
const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

function loggerCalls(level: "info" | "warn" | "error") {
  loggerMock[level].mockClear();
  return loggerMock[level];
}

const getQueueMock = vi.hoisted(() => vi.fn());
const runSiemForwardMock = vi.hoisted(() => vi.fn());
const runAuditArchiveMock = vi.hoisted(() => vi.fn());
const getMaxAgeMsMock = vi.hoisted(() => vi.fn());
const deletePrefixMock = vi.hoisted(() => vi.fn());
const listJobDirsMock = vi.hoisted(() => vi.fn());
const getSettingStrictMock = vi.hoisted(() => vi.fn());
const parseNumericSettingValueMock = vi.hoisted(() =>
  vi.fn((_key: string, raw: string | undefined, defaultValue = 0) =>
    raw === undefined ? defaultValue : Number(raw),
  ),
);
const analyticsEnabledMock = vi.hoisted(() => vi.fn());
const dbExecuteMock = vi.hoisted(() => vi.fn());
const dbUpdateMock = vi.hoisted(() => vi.fn());
const reportErrorMock = vi.hoisted(() => vi.fn());
const enterpriseFeatureMock = vi.hoisted(() => vi.fn());

// db.update(jobs).set().from().<join>().where().returning() resolves to the
// next queued rows (the team retention backfill, then the stale deadline
// clear), or rejects on THROW.
const updateQueue = vi.hoisted(() => [] as unknown[]);
const updateCalls = vi.hoisted(() => [] as { set: unknown }[]);

// -- Fluent db.select() mock --------------------------------------------------
// Each call to db.select(cols).from(table) pulls the next queued result for
// that table. .where() and .limit() are chainable and the builder is thenable
// so `await db.select()...where()` resolves to the queued rows.
type TableName = "users" | "teams" | "jobs";

const selectQueues = vi.hoisted(() => ({
  users: [] as unknown[][],
  teams: [] as unknown[][],
  jobs: [] as unknown[][],
}));

const schemaMock = vi.hoisted(() => ({
  users: { id: "users.id", legalHold: "users.legalHold", team: "users.team" },
  teams: { id: "teams.id", legalHold: "teams.legalHold", retentionHours: "teams.retentionHours" },
  jobs: {
    id: "jobs.id",
    userId: "jobs.userId",
    createdAt: "jobs.createdAt",
    completedAt: "jobs.completedAt",
    deleteAfter: "jobs.deleteAfter",
    purgedAt: "jobs.purgedAt",
    status: "jobs.status",
    toolId: "jobs.toolId",
    type: "jobs.type",
  },
}));

function tableNameOf(table: unknown): TableName {
  if (table === schemaMock.users) return "users";
  if (table === schemaMock.teams) return "teams";
  if (table === schemaMock.jobs) return "jobs";
  throw new Error("Unexpected table passed to db.select().from()");
}

// Sentinel: a queued THROW marker makes the resolved builder reject, letting a
// test drive the outer try/catch around a select() call.
const THROW = vi.hoisted(() => ({ __throw: new Error("select failed") }));

function makeBuilder() {
  let resolved: unknown[] = [];
  let rejection: Error | null = null;
  const builder: Record<string, unknown> = {
    from(table: unknown) {
      const name = tableNameOf(table);
      const queue = selectQueues[name];
      const next: unknown = queue.length > 0 ? queue.shift() : [];
      if (next === THROW) {
        rejection = THROW.__throw;
        resolved = [];
      } else {
        rejection = null;
        resolved = next as unknown[];
      }
      return builder;
    },
    where() {
      return builder;
    },
    limit() {
      return builder;
    },
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable mocking an awaitable Drizzle query builder
    then(onFulfilled: (v: unknown[]) => unknown, onRejected?: (e: unknown) => unknown) {
      if (rejection) return Promise.reject(rejection).then(onFulfilled, onRejected);
      return Promise.resolve(resolved).then(onFulfilled, onRejected);
    },
  };
  return builder;
}

function makeUpdateBuilder() {
  const next: unknown = updateQueue.length > 0 ? updateQueue.shift() : [];
  const builder: Record<string, unknown> = {
    set(values: unknown) {
      updateCalls.push({ set: values });
      return builder;
    },
    from: () => builder,
    innerJoin: () => builder,
    leftJoin: () => builder,
    where: () => builder,
    returning: () => builder,
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable mocking an awaitable Drizzle query builder
    then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      if (next === THROW) return Promise.reject(THROW.__throw).then(onFulfilled, onRejected);
      return Promise.resolve(next).then(onFulfilled, onRejected);
    },
  };
  return builder;
}

function queueSelect(table: TableName, rows: unknown[] | typeof THROW): void {
  selectQueues[table].push(rows as unknown[]);
}

function resetSelectQueues(): void {
  selectQueues.users = [];
  selectQueues.teams = [];
  selectQueues.jobs = [];
  updateQueue.length = 0;
  updateCalls.length = 0;
}

async function loadSystemJobs(
  envOverrides: Record<string, unknown> = {},
): Promise<typeof import("../../../../apps/api/src/jobs/system-jobs.js")> {
  vi.resetModules();
  resetSelectQueues();
  getQueueMock.mockReset();
  runSiemForwardMock.mockReset();
  runAuditArchiveMock.mockReset();
  getMaxAgeMsMock.mockReset();
  deletePrefixMock.mockReset();
  listJobDirsMock.mockReset();
  getSettingStrictMock.mockReset();
  parseNumericSettingValueMock.mockClear();
  analyticsEnabledMock.mockReset();
  dbExecuteMock.mockReset();
  dbUpdateMock.mockReset();
  reportErrorMock.mockReset();
  enterpriseFeatureMock.mockReset();

  // Sensible defaults; individual tests override.
  deletePrefixMock.mockResolvedValue(undefined);
  listJobDirsMock.mockResolvedValue([]);
  dbExecuteMock.mockResolvedValue(undefined);
  analyticsEnabledMock.mockReturnValue(true);
  dbUpdateMock.mockImplementation(() => makeUpdateBuilder());
  enterpriseFeatureMock.mockResolvedValue(true);

  vi.doMock("drizzle-orm", () => ({
    and: vi.fn(() => "and"),
    eq: vi.fn(() => "eq"),
    inArray: vi.fn(() => "inArray"),
    isNotNull: vi.fn(() => "isNotNull"),
    isNull: vi.fn(() => "isNull"),
    lt: vi.fn(() => "lt"),
    ne: vi.fn(() => "ne"),
    sql: vi.fn(() => "sql"),
  }));

  vi.doMock("../../../../apps/api/src/config.js", () => ({
    env: {
      CLEANUP_INTERVAL_MINUTES: 15,
      LIBRARY_ORPHAN_SWEEP_GRACE_HOURS: 24,
      JOBS_RETENTION_DAYS: 30,
      AUDIT_RETENTION_DAYS: 90,
      ...envOverrides,
    },
  }));

  vi.doMock("../../../../apps/api/src/db/index.js", () => ({
    db: {
      select: vi.fn(() => makeBuilder()),
      execute: dbExecuteMock,
      update: dbUpdateMock,
    },
    schema: schemaMock,
  }));

  vi.doMock("../../../../apps/api/src/lib/analytics-gate.js", () => ({
    analyticsEnabled: analyticsEnabledMock,
  }));

  vi.doMock("../../../../apps/api/src/lib/cleanup.js", () => ({
    getMaxAgeMs: getMaxAgeMsMock,
  }));

  vi.doMock("../../../../apps/api/src/lib/object-storage.js", () => ({
    deletePrefix: deletePrefixMock,
    listJobDirs: listJobDirsMock,
    setWorkspaceReclaimer: vi.fn(),
  }));

  const actualSettingsHelpers = await vi.importActual<
    typeof import("../../../../apps/api/src/lib/settings-helpers.js")
  >("../../../../apps/api/src/lib/settings-helpers.js");
  parseNumericSettingValueMock.mockImplementation(actualSettingsHelpers.parseNumericSettingValue);

  vi.doMock("../../../../apps/api/src/lib/settings-helpers.js", () => ({
    getSettingStrict: getSettingStrictMock,
    parseNumericSettingValue: parseNumericSettingValueMock,
  }));

  vi.doMock("../../../../apps/api/src/jobs/audit-archive.js", () => ({
    runAuditArchive: runAuditArchiveMock,
  }));

  vi.doMock("../../../../apps/api/src/jobs/queues.js", () => ({
    getQueue: getQueueMock,
  }));

  vi.doMock("../../../../apps/api/src/jobs/siem-forward.js", () => ({
    runSiemForward: runSiemForwardMock,
  }));

  // restoreAllMocks() keeps a vi.fn()'s calls, so start each load with none.
  for (const fn of Object.values(loggerMock)) fn.mockClear();
  vi.doMock("../../../../apps/api/src/lib/logger.js", () => ({ logger: loggerMock }));

  vi.doMock("../../../../apps/api/src/lib/enterprise-feature.js", () => ({
    isEnterpriseFeatureEnabled: enterpriseFeatureMock,
  }));

  vi.doMock("../../../../apps/api/src/lib/error-report.js", () => ({
    reportError: reportErrorMock,
  }));

  return import("../../../../apps/api/src/jobs/system-jobs.js");
}

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
});

// -- scheduleSystemJobs / enqueueSystemJob ------------------------------------

describe("scheduleSystemJobs (interval > 0)", () => {
  it("upserts the storageTtl scheduler with the configured interval", async () => {
    const queue = {
      upsertJobScheduler: vi.fn().mockResolvedValue(undefined),
      removeJobScheduler: vi.fn().mockResolvedValue(undefined),
    };
    const { SYSTEM_JOBS, scheduleSystemJobs } = await loadSystemJobs({
      CLEANUP_INTERVAL_MINUTES: 15,
    });
    getQueueMock.mockReturnValue(queue);

    await scheduleSystemJobs();

    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(SYSTEM_JOBS.storageTtl, {
      every: 15 * 60_000,
    });
    // The disabled-path removeJobScheduler must NOT run when interval > 0.
    expect(queue.removeJobScheduler).not.toHaveBeenCalled();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(SYSTEM_JOBS.siemForward, {
      every: 30_000,
    });
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(SYSTEM_JOBS.alertEvaluator, {
      every: 60_000,
    });
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(SYSTEM_JOBS.pdfEditorSessionSweep, {
      every: 15 * 60_000,
    });
  });
});

describe("enqueueSystemJob", () => {
  it("adds a payload-less job under the given name to the system queue", async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const { enqueueSystemJob } = await loadSystemJobs();
    getQueueMock.mockReturnValue({ add });

    await enqueueSystemJob("system:storage-ttl");

    expect(getQueueMock).toHaveBeenCalledWith("system");
    expect(add).toHaveBeenCalledWith("system:storage-ttl", {});
  });
});

// -- withCronMonitor via runSystemJob -----------------------------------------

describe("withCronMonitor", () => {
  it("runs the job directly when the job name has no monitor config", async () => {
    // siemForward has no MONITOR_CONFIG entry, so withCronMonitor short-circuits.
    process.env.SENTRY_CRON_MONITORS = "1";
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    runSiemForwardMock.mockResolvedValue({ forwarded: 3 });

    await expect(runSystemJob({ name: SYSTEM_JOBS.siemForward } as never)).resolves.toEqual({
      forwarded: 3,
    });
  });

  it("runs the job directly when cron monitors are disabled", async () => {
    // sessionPurge HAS a monitor config, but SENTRY_CRON_MONITORS is unset.
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    await runSystemJob({ name: SYSTEM_JOBS.sessionPurge } as never);

    // sessionPurge executes a DELETE via db.execute.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
  });

  it("runs the job directly when analytics is disabled even if the env flag is set", async () => {
    process.env.SENTRY_CRON_MONITORS = "true";
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    analyticsEnabledMock.mockReturnValue(false);

    await runSystemJob({ name: SYSTEM_JOBS.sessionPurge } as never);

    expect(analyticsEnabledMock).toHaveBeenCalled();
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to running the job when the Sentry import path throws", async () => {
    // Enabled path: cfg present + monitors enabled -> tries to import @sentry/node.
    // We don't mock @sentry/node; whether the import resolves or the catch fires,
    // the underlying job must still run. Assert on the job's observable effect.
    process.env.SENTRY_CRON_MONITORS = "1";
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    await runSystemJob({ name: SYSTEM_JOBS.sessionPurge } as never);

    // Whether withMonitor wraps fn or the catch fallback re-runs it, the
    // underlying sessionPurge DELETE must have executed.
    expect(dbExecuteMock).toHaveBeenCalled();
  });

  it("runs the job exactly once when the job throws and the monitor propagates it", async () => {
    process.env.SENTRY_CRON_MONITORS = "1";
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    // Make the job throw
    dbExecuteMock.mockRejectedValueOnce(new Error("Job failure"));

    await expect(runSystemJob({ name: SYSTEM_JOBS.sessionPurge } as never)).rejects.toThrow(
      "Job failure",
    );
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
  });
});

// -- dispatchSystemJob: retention + auditArchive ------------------------------

describe("dispatchSystemJob retention", () => {
  it("deletes old jobs and old audit rows when both retentions are positive and tamper mode is off", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const warnSpy = loggerCalls("warn");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock
      .mockResolvedValueOnce("60")
      .mockResolvedValueOnce("180")
      .mockResolvedValueOnce(undefined);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // One DELETE FROM jobs + one DELETE FROM audit_log.
    expect(dbExecuteMock).toHaveBeenCalledTimes(2);
    expect(getSettingStrictMock).toHaveBeenCalledWith("jobsRetentionDays");
    expect(getSettingStrictMock).toHaveBeenCalledWith("auditRetentionDays");
    expect(getSettingStrictMock).toHaveBeenCalledWith("tamperResistantAudit");
    expect(parseNumericSettingValueMock).toHaveBeenCalledWith("jobsRetentionDays", "60", 0);
    expect(parseNumericSettingValueMock).toHaveBeenCalledWith("auditRetentionDays", "180", 0);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("skips the jobs delete when jobsRetentionDays is 0", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce(undefined);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // Only the audit_log delete runs.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
  });

  it("skips the audit delete when auditRetentionDays is 0", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock.mockResolvedValueOnce("30").mockResolvedValueOnce("0");

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // Only the jobs delete runs; the settings lookup for tamper mode is skipped.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(getSettingStrictMock).not.toHaveBeenCalledWith("tamperResistantAudit");
  });

  it("preserves audit rows when tamper-resistant mode is on", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const warnSpy = loggerCalls("warn");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce("true");

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // Jobs delete runs, but the audit_log delete is suppressed without warning.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("logs the error and skips the jobs sweep when reading jobsRetentionDays fails (#2718)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const readErr = new Error("connection terminated unexpectedly");
    getSettingStrictMock
      .mockRejectedValueOnce(readErr)
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce(undefined);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // Only the audit_log delete runs; the jobs delete is skipped.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(parseNumericSettingValueMock).toHaveBeenCalledTimes(1);
    expect(parseNumericSettingValueMock).toHaveBeenCalledWith("auditRetentionDays", "90", 0);
    expect(errSpy).toHaveBeenCalledWith(
      { err: readErr },
      "Retention: jobsRetentionDays read failed; skipping jobs sweep",
    );
    errSpy.mockRestore();
  });

  it("logs the error and skips the audit_log sweep when reading auditRetentionDays fails (#2718)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const readErr = new Error("connection terminated unexpectedly");
    getSettingStrictMock.mockResolvedValueOnce("30").mockRejectedValueOnce(readErr);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    // Only the jobs delete runs; the audit_log delete is skipped.
    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(parseNumericSettingValueMock).toHaveBeenCalledTimes(1);
    expect(parseNumericSettingValueMock).toHaveBeenCalledWith("jobsRetentionDays", "30", 0);
    expect(errSpy).toHaveBeenCalledWith(
      { err: readErr },
      "Retention: auditRetentionDays read failed; skipping audit_log sweep",
    );
    errSpy.mockRestore();
  });

  it("skips pruning a table when its stored retention setting row is corrupt (#2718)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const warnSpy = loggerCalls("warn");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock.mockResolvedValueOnce("corrupt").mockResolvedValueOnce("-5");

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      { key: "jobsRetentionDays", value: "corrupt" },
      "invalid numeric setting, using default",
    );
    expect(warnSpy).toHaveBeenCalledWith(
      { key: "auditRetentionDays", value: "-5" },
      "invalid numeric setting, using default",
    );
    warnSpy.mockRestore();
  });

  it("logs the error and still runs the audit_log sweep when DELETE FROM jobs fails (#2736)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const deleteErr = new Error("canceling statement due to lock timeout");
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce(undefined);
    dbExecuteMock.mockRejectedValueOnce(deleteErr).mockResolvedValueOnce(undefined);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).toHaveBeenCalledTimes(2);
    expect(errSpy).toHaveBeenCalledWith({ err: deleteErr }, "Retention: jobs sweep failed");
    errSpy.mockRestore();
  });

  it("logs the error when DELETE FROM audit_log fails (#2736)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const deleteErr = new Error("canceling statement due to lock timeout");
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce(undefined);
    dbExecuteMock.mockResolvedValueOnce(undefined).mockRejectedValueOnce(deleteErr);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).toHaveBeenCalledTimes(2);
    expect(errSpy).toHaveBeenCalledWith({ err: deleteErr }, "Retention: audit_log sweep failed");
    errSpy.mockRestore();
  });

  it("logs the error and skips the audit_log sweep when reading tamperResistantAudit fails (#2736)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const readErr = new Error("connection terminated unexpectedly");
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockRejectedValueOnce(readErr);

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledWith(
      { err: readErr },
      "Retention: tamperResistantAudit read failed; skipping audit_log sweep",
    );
    errSpy.mockRestore();
  });

  it("logs a warning and skips the audit_log sweep when tamperResistantAudit holds a corrupt non-'false' value (#2736)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const warnSpy = loggerCalls("warn");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce("TRUE");

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      { key: "tamperResistantAudit", value: "TRUE" },
      "invalid boolean setting, treating tamperResistantAudit as enabled",
    );

    // An empty string stored in settings.value is also corrupt (not unset) and must fail closed.
    dbExecuteMock.mockClear();
    warnSpy.mockClear();
    getSettingStrictMock
      .mockResolvedValueOnce("30")
      .mockResolvedValueOnce("90")
      .mockResolvedValueOnce("");

    await runSystemJob({ name: SYSTEM_JOBS.retention } as never);

    expect(dbExecuteMock).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      { key: "tamperResistantAudit", value: "" },
      "invalid boolean setting, treating tamperResistantAudit as enabled",
    );
    warnSpy.mockRestore();
  });
});

describe("dispatchSystemJob auditArchive", () => {
  it("delegates to runAuditArchive", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    runAuditArchiveMock.mockResolvedValue(undefined);

    await runSystemJob({ name: SYSTEM_JOBS.auditArchive } as never);

    expect(runAuditArchiveMock).toHaveBeenCalledTimes(1);
  });
});

// -- storageTtlSweep ----------------------------------------------------------

describe("storageTtlSweep", () => {
  // Helper: minimal held-user/held-team select seeding for a sweep with no
  // legal holds (the common case).
  function seedNoLegalHold(): void {
    queueSelect("users", []); // held direct users
    queueSelect("teams", []); // held teams (length 0 -> team-user lookup skipped)
  }

  it("cleans jobs by deleteAfter, then early-returns when maxAgeMs <= 0", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const logSpy = loggerCalls("info");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    seedNoLegalHold();
    // Two jobs past their deleteAfter deadline.
    queueSelect("jobs", [
      { id: "job-a", userId: null },
      { id: "job-b", userId: "user-x" },
    ]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    const logCalls = logSpy.mock.calls.map((c) => c[0]);
    expect(result).toEqual({ removed: 2, failed: 0 });
    // Two prefixes per job (uploads + outputs) x 2 jobs.
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-a");
    expect(deletePrefixMock).toHaveBeenCalledWith("outputs/job-a");
    expect(deletePrefixMock).toHaveBeenCalledTimes(4);
    expect(logCalls).toContain("Storage TTL: cleaned up 2 jobs by deleteAfter");
    logSpy.mockRestore();
  });

  it("marks a cleaned job purged after both prefixes go and selects only unmarked rows (#1526)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const drizzle = await import("drizzle-orm");

    seedNoLegalHold();
    queueSelect("jobs", [{ id: "job-marked", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    // The candidate query skips rows a previous sweep already emptied.
    expect(drizzle.isNull).toHaveBeenCalledWith("jobs.purgedAt");
    // And the row is stamped so the next run cannot recount it.
    expect(updateCalls).toContainEqual({ set: { purgedAt: expect.any(Date) } });
  });

  it("leaves a job unmarked when a prefix delete fails, so the next sweep retries it (#1526)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    seedNoLegalHold();
    queueSelect("jobs", [{ id: "job-retry", userId: null }]);
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "outputs/job-retry") throw new Error("S3 down");
    });
    getMaxAgeMsMock.mockResolvedValue(0);

    const first = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(first).toEqual({ removed: 0, failed: 1 });
    expect(updateCalls.some((c) => (c.set as { purgedAt?: unknown }).purgedAt)).toBe(false);

    // The row is still selectable: the next sweep deletes again and marks it.
    seedNoLegalHold();
    queueSelect("jobs", [{ id: "job-retry", userId: null }]);
    deletePrefixMock.mockResolvedValue(undefined);

    const second = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(second).toEqual({ removed: 1, failed: 0 });
    expect(updateCalls).toContainEqual({ set: { purgedAt: expect.any(Date) } });
  });

  it("logs the error and skips the global sweep when reading tempFileMaxAgeHours fails (#1525)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    seedNoLegalHold();
    queueSelect("jobs", [
      { id: "da-ok", userId: null },
      { id: "da-fail", userId: null },
    ]);
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "uploads/da-fail") throw new Error("S3 down");
    });
    const readErr = new Error("connection terminated unexpectedly");
    getMaxAgeMsMock.mockRejectedValue(readErr);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockResolvedValue([
      { key: "uploads/protected-by-admin-ttl", size: 0, mtimeMs: oldMtime },
    ]);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 1 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/da-ok");
    expect(deletePrefixMock).toHaveBeenCalledWith("outputs/da-ok");
    expect(listJobDirsMock).not.toHaveBeenCalled();
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/protected-by-admin-ttl");
    expect(errSpy).toHaveBeenCalledWith(
      { err: readErr },
      "Storage TTL: tempFileMaxAgeHours read failed; skipping global sweep",
    );
    errSpy.mockRestore();
  });

  it("skips deleteAfter jobs belonging to a legal-hold user", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", [{ id: "held-user" }]); // one held user
    queueSelect("teams", []); // no held teams
    // First deleteAfter job is held (skipped), second is deletable.
    queueSelect("jobs", [
      { id: "job-held", userId: "held-user" },
      { id: "job-free", userId: "other" },
    ]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-free");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/job-held");
  });

  it("expands legal hold through team membership", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []); // no direct held users
    queueSelect("teams", [{ id: "team-1" }]); // one held team
    queueSelect("users", [{ id: "team-user" }]); // members of held teams
    // deleteAfter job belongs to the team member -> must be skipped.
    queueSelect("jobs", [{ id: "job-team", userId: "team-user" }]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 0 });
    expect(deletePrefixMock).not.toHaveBeenCalled();
  });

  // #1442: these failures used to vanish in an empty catch, so a team's
  // retention deadline could stop being honored with no trace anywhere.
  it("counts and logs a deleteAfter deletePrefix failure instead of swallowing it", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", [{ id: "boom", userId: null }]);
    deletePrefixMock.mockRejectedValue(new Error("S3 down"));
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    // Neither prefix went, so the job isn't cleaned, and both failures count
    // (per dir, like the global sweep) on the early-return path too.
    expect(result).toEqual({ removed: 0, failed: 2 });
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("deleteAfter");
    expect(logged).toContain("uploads/boom: S3 down");
    expect(logged).toContain("outputs/boom: S3 down");
    errSpy.mockRestore();
  });

  // The paths a default install takes (FILE_MAX_AGE_HOURS > 0) must report
  // deadline failures too, not only the maxAge <= 0 early return.
  it("adds deleteAfter failures to the global sweep's own count on the final return", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", [{ id: "da", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);
    const old = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") =>
      prefix === "uploads"
        ? [
            { key: "uploads/stale", size: 0, mtimeMs: old },
            { key: "uploads/broken", size: 0, mtimeMs: old },
          ]
        : [],
    );
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "uploads/da" || prefix === "uploads/broken") throw new Error("S3 down");
    });

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    // Global: 1 removed, 1 failed. Deadline: 1 failed, job not cleaned.
    expect(result).toEqual({ removed: 1, failed: 2 });
    errSpy.mockRestore();
  });

  it("reports deleteAfter failures on the empty-dir early return", async () => {
    // A permission fault fails the deadline deletes and, on the local
    // backend, empties the global listing too, so this path is reachable.
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", [{ id: "da", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);
    deletePrefixMock.mockRejectedValue(new Error("EACCES: permission denied"));

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 2 });
    errSpy.mockRestore();
  });

  it("caps the logged deleteAfter failures during a store-wide fault", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect(
      "jobs",
      Array.from({ length: 15 }, (_, i) => ({ id: `job-${i}`, userId: null })),
    );
    getMaxAgeMsMock.mockResolvedValue(0);
    deletePrefixMock.mockRejectedValue(new Error("S3 down"));

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 30 });
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("30 deleteAfter cleanup failure(s)");
    expect(logged.match(/: S3 down/g)).toHaveLength(20);
    expect(logged).toContain("...and 10 more");
    errSpy.mockRestore();
  });

  it("still deletes outputs/ when uploads/ fails, and doesn't count the job as cleaned", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const logSpy = loggerCalls("info");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", [{ id: "half", userId: null }]);
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "uploads/half") throw new Error("EACCES: permission denied");
    });
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(deletePrefixMock).toHaveBeenCalledWith("outputs/half");
    expect(result).toEqual({ removed: 0, failed: 1 });
    expect(logSpy.mock.calls.map((c) => c[0])).not.toContain(
      "Storage TTL: cleaned up 1 jobs by deleteAfter",
    );
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("recovers when the whole deleteAfter query throws (best-effort), then runs the global sweep", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    // The deleteAfter select rejects; the outer try/catch logs it and the
    // global sweep still runs.
    queueSelect("jobs", THROW);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") return [{ key: "uploads/after-throw", size: 0, mtimeMs: oldMtime }];
      return [];
    });

    const errSpy = loggerCalls("error");

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    // deleteAfterCleaned stayed 0 (query threw); the global sweep still removed 1.
    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/after-throw");
    // The query failure is logged rather than swallowed (#1442), with the
    // error object itself so a wrapped cause (DrizzleQueryError) survives.
    const call = errSpy.mock.calls.find((c) => String(c[1]).includes("deleteAfter sweep failed"));
    expect(call, "the failed deadline query was not logged").toBeDefined();
    expect(call?.[0]).toMatchObject({ err: { message: "select failed" } });
    errSpy.mockRestore();
  });

  it("expires stale local dirs in the global sweep and logs the removal", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const logSpy = loggerCalls("info");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []); // no deleteAfter jobs
    getMaxAgeMsMock.mockResolvedValue(3_600_000); // 1h max age

    const now = Date.now();
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        return [
          { key: "uploads/stale", size: 0, mtimeMs: now - 7_200_000 }, // 2h old -> expired
          { key: "uploads/fresh", size: 0, mtimeMs: now }, // fresh -> kept
        ];
      }
      return [];
    });

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    const logCalls = logSpy.mock.calls.map((c) => c[0]);
    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/stale");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/fresh");
    expect(logCalls).toContain("Storage TTL: removed 1 expired job dirs");
    logSpy.mockRestore();
  });

  it("never expires pdf editor session dirs, local or S3 (the session sweep owns them)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    queueSelect("jobs", [{ id: "stale", createdAt: new Date(0), completedAt: new Date(0) }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const now = Date.now();
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") =>
      prefix === "uploads"
        ? [
            { key: "uploads/pe-aaa", size: 0, mtimeMs: now - 48 * 3_600_000 },
            { key: "uploads/pe-bbb", size: 0, mtimeMs: 0 },
            { key: "uploads/stale", size: 0, mtimeMs: now - 7_200_000 },
          ]
        : [],
    );

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledTimes(1);
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/stale");
  });

  it("records failures and logs them when a global-sweep deletePrefix throws", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        return [{ key: "uploads/broken", size: 0, mtimeMs: oldMtime }];
      }
      return [{ key: "outputs/okay", size: 0, mtimeMs: oldMtime }];
    });
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "uploads/broken") throw new Error("perm denied");
    });

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    const errCalls = errSpy.mock.calls.map((c) => c[0]);
    expect(result).toEqual({ removed: 1, failed: 1 });
    expect(errCalls.some((m) => String(m).includes("uploads/broken: perm denied"))).toBe(true);
    errSpy.mockRestore();
  });

  it("caps the logged global-sweep failures when every delete is refused (#1500)", async () => {
    // A store that refuses every delete (say, dirs left behind by a root
    // container) fails every expired dir, every sweep. The line now lands in
    // the size-limited LOG_DIR, so it must not grow with the dir count.
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") =>
      Array.from({ length: 15 }, (_, i) => ({
        key: `${prefix}/job-${i}`,
        size: 0,
        mtimeMs: oldMtime,
      })),
    );
    deletePrefixMock.mockRejectedValue(new Error("EACCES: permission denied"));

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 30 });
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("30 dir(s) failed to delete");
    expect(logged.match(/: EACCES: permission denied/g)).toHaveLength(20);
    expect(logged).toContain("...and 10 more");
  });

  it("stringifies non-Error rejections from a failed deletePrefix", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") return [{ key: "uploads/weird", size: 0, mtimeMs: oldMtime }];
      return [];
    });
    // Reject with a non-Error value to hit the String(err) branch.
    deletePrefixMock.mockRejectedValue("plain string failure");

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    const errCalls = errSpy.mock.calls.map((c) => c[0]);
    expect(result).toEqual({ removed: 0, failed: 1 });
    expect(errCalls.some((m) => String(m).includes("uploads/weird: plain string failure"))).toBe(
      true,
    );
    errSpy.mockRestore();
  });

  it("sweeps outputs/ and records the failure when listJobDirs('uploads') throws (#1498)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        throw Object.assign(new Error("EACCES: permission denied, scandir 'uploads'"), {
          code: "EACCES",
          syscall: "scandir",
        });
      }
      return [{ key: "outputs/stale-out", size: 0, mtimeMs: oldMtime }];
    });

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 1 });
    expect(deletePrefixMock).toHaveBeenCalledWith("outputs/stale-out");
    const errCalls = errSpy.mock.calls.map((c) => String(c[0]));
    expect(
      errCalls.some((m) => m.includes("uploads: EACCES: permission denied, scandir 'uploads'")),
    ).toBe(true);
    errSpy.mockRestore();
  });

  it("reports listJobDirs failures and adds deleteAfter failures when both prefix roots are unreadable (#1498)", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", [{ id: "da-job", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix === "uploads/da-job") throw new Error("deleteAfter perm denied");
    });

    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") throw new Error("EACCES: uploads denied");
      throw "outputs string fault";
    });

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 3 });
    const logged = errSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("Storage TTL: 2 dir(s) failed to delete:");
    expect(logged).toContain("uploads: EACCES: uploads denied");
    expect(logged).toContain("outputs: outputs string fault");
    errSpy.mockRestore();
  });

  it("skips deleting expired dirs whose job belongs to a legal-hold user", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", [{ id: "vip" }]); // one held user -> triggers jobUserMap lookup
    queueSelect("teams", []);
    queueSelect("jobs", []); // no deleteAfter jobs
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const oldMtime = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        return [
          { key: "uploads/held-dir", size: 0, mtimeMs: oldMtime },
          { key: "uploads/free-dir", size: 0, mtimeMs: oldMtime },
        ];
      }
      return [];
    });
    // jobUserMap lookup: held-dir -> vip (held), free-dir -> someone else.
    queueSelect("jobs", [
      { id: "held-dir", userId: "vip" },
      { id: "free-dir", userId: "nobody" },
    ]);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/free-dir");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/held-dir");
  });

  it("resolves S3 dirs (mtimeMs=0) against the batched jobs rows", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []); // no deleteAfter jobs
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const cutoff = Date.now() - 3_600_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        return [
          { key: "uploads/s3-old", size: 0, mtimeMs: 0 },
          { key: "uploads/s3-new", size: 0, mtimeMs: 0 },
        ];
      }
      return [];
    });
    // Batched rows lookup for the unknown-mtime dirs.
    queueSelect("jobs", [
      { id: "s3-old", createdAt: new Date(cutoff - 10_000), completedAt: null },
      { id: "s3-new", createdAt: new Date(cutoff + 10_000), completedAt: null },
    ]);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/s3-old");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/s3-new");
  });
});

// -- in-flight jobs (#1412) ---------------------------------------------------

describe("storageTtlSweep keeps dirs of in-flight jobs (#1412)", () => {
  it("maps a dir to its own job plus the pipeline or batch it belongs to", async () => {
    const { owningJobIds } = await loadSystemJobs();
    expect(owningJobIds("abc")).toEqual(["abc"]);
    // Pipeline step output: <pipelineId>-s<i>.
    expect(owningJobIds("pipe-s2")).toEqual(["pipe-s2", "pipe"]);
    // Batch child (or per-file pipeline flow): <parentId>-f<i>.
    expect(owningJobIds("batch-f3")).toEqual(["batch-f3", "batch"]);
    // Per-file pipeline step: <parentId>-f<i>-s<j>, owned by the flow and the batch.
    expect(owningJobIds("batch-f1-s0")).toEqual(["batch-f1-s0", "batch-f1", "batch"]);
    // UUID dashes are not step or file suffixes.
    const uuid = "6f1c2d9e-8a4b-4c3d-9e2f-1a2b3c4d5e6f";
    expect(owningJobIds(uuid)).toEqual([uuid]);
  });

  it("skips an expired dir while any owning job is queued or processing", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []); // no deleteAfter jobs
    // Active owners among the expired candidates.
    queueSelect("jobs", [{ id: "live" }, { id: "pipe" }, { id: "batch" }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);

    const old = Date.now() - 7_200_000;
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") => {
      if (prefix === "uploads") {
        return [
          { key: "uploads/live", size: 0, mtimeMs: old },
          { key: "uploads/batch-f0-s0", size: 0, mtimeMs: old },
          { key: "uploads/gone", size: 0, mtimeMs: old },
        ];
      }
      return [{ key: "outputs/pipe-s0", size: 0, mtimeMs: old }];
    });

    const logSpy = loggerCalls("info");
    const drizzle = await import("drizzle-orm");

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledTimes(1);
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/gone");
    // In flight means queued or processing, and only rows job-reconciliation
    // settles (any row with a tool id), so a stuck row cannot pin a dir. Since
    // #1441 that includes gdpr-export's system rows.
    expect(drizzle.inArray).toHaveBeenCalledWith("jobs.status", ["queued", "processing"]);
    expect(drizzle.isNotNull).toHaveBeenCalledWith("jobs.toolId");
    expect(drizzle.ne).toHaveBeenCalledWith("jobs.toolId", "");
    expect(drizzle.ne).not.toHaveBeenCalledWith("jobs.type", "system");
    expect(logSpy.mock.calls.map((c) => c[0])).toContain(
      "Storage TTL: kept 3 expired job dirs whose jobs are still in flight",
    );
    logSpy.mockRestore();
  });

  it("keeps an S3 dir (no mtime) whose job is queued even though its row is past the cutoff", async () => {
    // On S3, decideExpiry ages a queued row from createdAt, so the in-flight
    // check is the only thing between a queued job and the loss of its input.
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []); // no deleteAfter jobs
    const old = new Date(Date.now() - 7_200_000);
    queueSelect("jobs", [{ id: "s3-q", createdAt: old, completedAt: null }]); // rowsById
    queueSelect("jobs", [{ id: "s3-q" }]); // in flight
    getMaxAgeMsMock.mockResolvedValue(3_600_000);
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") =>
      prefix === "uploads" ? [{ key: "uploads/s3-q", size: 0, mtimeMs: 0 }] : [],
    );

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 0, failed: 0 });
    expect(deletePrefixMock).not.toHaveBeenCalled();
  });

  it("does not look up owners when nothing has expired", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    // Would make every dir look live if it were (wrongly) consumed.
    queueSelect("jobs", [{ id: "fresh" }]);
    getMaxAgeMsMock.mockResolvedValue(3_600_000);
    listJobDirsMock.mockImplementation(async (prefix: "uploads" | "outputs") =>
      prefix === "uploads" ? [{ key: "uploads/fresh", size: 0, mtimeMs: Date.now() }] : [],
    );

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(deletePrefixMock).not.toHaveBeenCalled();
    expect(selectQueues.jobs).toHaveLength(1);
  });

  it("restricts the deleteAfter sweep to finished jobs", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const drizzle = await import("drizzle-orm");

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(drizzle.inArray).toHaveBeenCalledWith("jobs.status", [
      "completed",
      "failed",
      "canceled",
    ]);
  });
});

// #4938: a failed computeDeleteAfter at enqueue left delete_after NULL, so the
// job's files fell back to the global TTL instead of the team's retention.
describe("storageTtlSweep team retention deadline backfill (#4938)", () => {
  it("backfills missing deadlines, logs and reports each once, and deletes none of them in the same pass", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const warnSpy = loggerCalls("warn");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const deadline = new Date(Date.now() - 60_000);

    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push([{ id: "job-backfilled", deleteAfter: deadline }]);
    // The backfilled deadline has already passed, so the deadline select sees
    // it next to a job whose own deadline expired.
    queueSelect("jobs", [
      { id: "job-backfilled", userId: "u1" },
      { id: "job-expired", userId: "u2" },
    ]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-expired");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("uploads/job-backfilled");
    expect(deletePrefixMock).not.toHaveBeenCalledWith("outputs/job-backfilled");

    const backfillLogs = warnSpy.mock.calls.filter((c) =>
      String(c[1]).includes("backfilled a missing team retention deadline"),
    );
    expect(backfillLogs).toEqual([
      [
        { jobId: "job-backfilled", deleteAfter: deadline },
        "Storage TTL: backfilled a missing team retention deadline",
      ],
    ]);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
    const [err, ctx] = reportErrorMock.mock.calls[0];
    expect((err as Error).name).toBe("SafeError");
    expect(ctx).toEqual({
      source: "cron",
      subsystem: "retention",
      jobId: "job-backfilled",
      periodic: true,
      job: SYSTEM_JOBS.storageTtl,
    });
    warnSpy.mockRestore();
  });

  it("deletes a backfilled job on the next pass once its deadline has passed", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    // First pass backfills it and leaves it alone.
    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push([{ id: "job-late", deleteAfter: new Date(Date.now() - 60_000) }]);
    queueSelect("jobs", [{ id: "job-late", userId: "u1" }]);
    getMaxAgeMsMock.mockResolvedValue(0);
    expect(await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never)).toEqual({
      removed: 0,
      failed: 0,
    });

    // Second pass: nothing left to backfill, so the deadline is honored.
    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push([]);
    queueSelect("jobs", [{ id: "job-late", userId: "u1" }]);
    expect(await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never)).toEqual({
      removed: 1,
      failed: 0,
    });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-late");
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
  });

  it("fills only finished jobs with no deadline whose team has a retention override, from created_at", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const drizzle = await import("drizzle-orm");

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(dbUpdateMock).toHaveBeenCalledWith(schemaMock.jobs);
    expect(drizzle.eq).toHaveBeenCalledWith("teams.id", "users.team");
    expect(drizzle.eq).toHaveBeenCalledWith("jobs.userId", "users.id");
    expect(drizzle.isNull).toHaveBeenCalledWith("jobs.deleteAfter");
    expect(drizzle.isNotNull).toHaveBeenCalledWith("teams.retentionHours");
    expect(drizzle.inArray).toHaveBeenCalledWith("jobs.status", [
      "completed",
      "failed",
      "canceled",
    ]);
    const sqlCall = vi
      .mocked(drizzle.sql)
      .mock.calls.find((c) => (c[0] as unknown as string[]).join("?").includes("make_interval"));
    expect(sqlCall, "the deadline expression was not built").toBeDefined();
    expect(sqlCall?.slice(1)).toEqual(["jobs.createdAt", "teams.retentionHours"]);
    // The backfill is the first update; the #5121 clear follows it.
    expect(updateCalls[0]).toEqual({ set: { deleteAfter: "sql" } });
    expect(reportErrorMock).not.toHaveBeenCalled();
  });

  it("skips the backfill when team retention overrides are not licensed", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    enterpriseFeatureMock.mockResolvedValue(false);

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(enterpriseFeatureMock).toHaveBeenCalledWith("team_retention_overrides", "cron");
    expect(dbUpdateMock).not.toHaveBeenCalled();
  });

  it("logs a failed backfill and still runs the deadline and global sweeps", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push(THROW);
    queueSelect("jobs", [{ id: "job-expired", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-expired");
    expect(errSpy).toHaveBeenCalledWith(
      { err: THROW.__throw },
      "Storage TTL: team retention deadline backfill failed",
    );
    expect(reportErrorMock).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

// #5121: before #5100, enqueue wrote a FILE_MAX_AGE_HOURS deadline for a team
// with no override, so those files expired on the env value instead of the
// global tempFileMaxAgeHours setting.
describe("storageTtlSweep clears deadlines no team override backs (#5121)", () => {
  it("clears a deadline whose team has no override, or no team row, before the deadline sweep", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const infoSpy = loggerCalls("info");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const drizzle = await import("drizzle-orm");

    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push([]); // backfill
    updateQueue.push([{ id: "job-stale-1" }, { id: "job-stale-2" }]);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(updateCalls).toEqual([{ set: { deleteAfter: "sql" } }, { set: { deleteAfter: null } }]);
    expect(drizzle.isNotNull).toHaveBeenCalledWith("jobs.deleteAfter");
    expect(drizzle.isNull).toHaveBeenCalledWith("teams.retentionHours");
    expect(infoSpy).toHaveBeenCalledWith(
      "Storage TTL: cleared 2 team retention deadlines with no team override behind them",
    );
    expect(reportErrorMock).not.toHaveBeenCalled();
    infoSpy.mockRestore();
  });

  it("joins teams with a left join so a member of a missing team is cleared too", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    const builders: Record<string, ReturnType<typeof vi.fn>>[] = [];
    dbUpdateMock.mockImplementation(() => {
      const b = makeUpdateBuilder() as Record<string, unknown>;
      const spied = {
        innerJoin: vi.fn(b.innerJoin as () => unknown),
        leftJoin: vi.fn(b.leftJoin as () => unknown),
      };
      Object.assign(b, spied);
      builders.push(spied);
      return b;
    });

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(builders).toHaveLength(2);
    expect(builders[1].leftJoin).toHaveBeenCalledWith(schemaMock.teams, "eq");
    expect(builders[1].innerJoin).not.toHaveBeenCalled();
  });

  it("logs nothing when there is nothing to clear", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const infoSpy = loggerCalls("info");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(updateCalls).toHaveLength(2);
    expect(
      infoSpy.mock.calls.filter((c) => String(c[0]).includes("team retention deadline")),
    ).toEqual([]);
    infoSpy.mockRestore();
  });

  it("leaves deadlines alone when team retention overrides are not licensed", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();
    enterpriseFeatureMock.mockResolvedValue(false);

    queueSelect("users", []);
    queueSelect("teams", []);
    queueSelect("jobs", []);
    getMaxAgeMsMock.mockResolvedValue(0);

    await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(dbUpdateMock).not.toHaveBeenCalled();
  });

  it("logs a failed clear and still runs the deadline and global sweeps", async () => {
    delete process.env.SENTRY_CRON_MONITORS;
    const errSpy = loggerCalls("error");
    const { SYSTEM_JOBS, runSystemJob } = await loadSystemJobs();

    queueSelect("users", []);
    queueSelect("teams", []);
    updateQueue.push([]); // backfill
    updateQueue.push(THROW);
    queueSelect("jobs", [{ id: "job-expired", userId: null }]);
    getMaxAgeMsMock.mockResolvedValue(0);

    const result = await runSystemJob({ name: SYSTEM_JOBS.storageTtl } as never);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledWith("uploads/job-expired");
    expect(errSpy).toHaveBeenCalledWith(
      { err: THROW.__throw },
      "Storage TTL: clearing team retention deadlines with no override failed",
    );
    errSpy.mockRestore();
  });
});
