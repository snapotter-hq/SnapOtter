/**
 * System job dispatcher and schedulers.
 *
 * Three repeatable system jobs replace the old setInterval crons:
 *   - storageTtl: sweeps uploads/ and outputs/ dirs past FILE_MAX_AGE_HOURS
 *   - sessionPurge: removes expired sessions (hourly)
 *   - retention: prunes old jobs and audit_log rows per retention env vars (6-hourly)
 *
 * The system pool also handles batch-finalize (routed by the worker before
 * calling runSystemJob); anything else is a bug. Storage housekeeping beyond the
 * workspace is its own job:
 *   - libraryOrphanSweep: deletes library blobs with no user_files row once they
 *     are past LIBRARY_ORPHAN_SWEEP_GRACE_HOURS (daily; 0 disables)
 */
import { SafeError } from "@snapotter/shared";
import type { Job } from "bullmq";
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { analyticsEnabled } from "../lib/analytics-gate.js";
import { getMaxAgeMs } from "../lib/cleanup.js";
import { isEnterpriseFeatureEnabled } from "../lib/enterprise-feature.js";
import { reportError } from "../lib/error-report.js";
import { getActiveAndQueuedInstalls } from "../lib/feature-install-queue.js";
import { logger } from "../lib/logger.js";
import {
  deletePrefix,
  listJobDirs,
  type ObjectInfo,
  setWorkspaceReclaimer,
} from "../lib/object-storage.js";
import { getSettingStrict, parseNumericSettingValue } from "../lib/settings-helpers.js";
import { runAuditArchive } from "./audit-archive.js";
import { reconcilableJobRows } from "./job-reconciliation.js";
import { getQueue } from "./queues.js";
import { runSiemForward } from "./siem-forward.js";

export const SYSTEM_JOBS = {
  storageTtl: "system:storage-ttl",
  sessionPurge: "system:session-purge",
  retention: "system:retention",
  siemForward: "system:siem-forward",
  auditArchive: "system:audit-archive",
  storageReconciliation: "system:storage-reconciliation",
  libraryOrphanSweep: "system:library-orphan-sweep",
  libraryTrashPurge: "system:library-trash-purge",
  jobReconciliation: "system:job-reconciliation",
  gdprExport: "system:gdpr-export",
  alertEvaluator: "system:alert-evaluator",
  scheduledPipeline: "system:scheduled-pipeline",
  pdfEditorSessionSweep: "system:pdf-editor-session-sweep",
} as const;

// -- Scheduling ---------------------------------------------------------------

/**
 * Register a repeatable job only when its feature is licensed, and remove a
 * scheduler a previous boot left in Redis when it is not. The license is read
 * once at boot (`initEnterprise` in index.ts) and cannot change while the
 * process runs, so deciding here is enough: an unlicensed instance never pays
 * a Redis round trip and a worker wakeup for a job that returns immediately.
 */
async function syncLicensedScheduler(
  q: ReturnType<typeof getQueue>,
  name: string,
  licensed: boolean,
  repeat: { every: number },
): Promise<void> {
  if (licensed) {
    await q.upsertJobScheduler(name, repeat);
    return;
  }
  await q.removeJobScheduler(name).catch((err) => {
    logger.warn({ err, name }, "Failed to remove orphaned scheduler from Redis");
  });
}

export async function scheduleSystemJobs(): Promise<void> {
  const q = getQueue("system");
  // 0 = disabled; skip storage TTL scheduler
  if (env.CLEANUP_INTERVAL_MINUTES > 0) {
    await q.upsertJobScheduler(SYSTEM_JOBS.storageTtl, {
      every: env.CLEANUP_INTERVAL_MINUTES * 60_000,
    });
    // A tripped MAX_WORKSPACE_SIZE_GB cap runs the same sweep before it
    // refuses a write (#5926). Workers run in this process, so one
    // registration covers uploads and job outputs.
    setWorkspaceReclaimer(storageTtlSweep);
  } else {
    // An operator who turned the interval sweep off does not get it back on
    // demand. The startup sweep is a separate setting and still runs at boot.
    setWorkspaceReclaimer(null);
    // A scheduler registered by a previous boot survives in Redis; remove it
    // so setting CLEANUP_INTERVAL_MINUTES=0 actually disables the sweep.
    await q.removeJobScheduler(SYSTEM_JOBS.storageTtl).catch((err) => {
      logger.warn({ err }, "Failed to remove orphaned storageTtl scheduler from Redis");
    });
  }
  await q.upsertJobScheduler(SYSTEM_JOBS.sessionPurge, { every: 60 * 60_000 });
  // Deliberately not part of storageTtl: CLEANUP_INTERVAL_MINUTES=0 turns that
  // sweep off, and trashed library files must still leave the disk (#5436).
  await q.upsertJobScheduler(SYSTEM_JOBS.libraryTrashPurge, { every: 15 * 60_000 });
  await q.upsertJobScheduler(SYSTEM_JOBS.retention, { every: 6 * 60 * 60_000 });
  await syncLicensedScheduler(
    q,
    SYSTEM_JOBS.siemForward,
    await isEnterpriseFeatureEnabled("siem_forwarding", "boot"),
    { every: 30_000 },
  );
  // Monthly: 2:00 AM on the 1st of each month
  await q.upsertJobScheduler(SYSTEM_JOBS.auditArchive, {
    pattern: "0 2 1 * *",
  });
  // Weekly: 3:00 AM Sunday -- reconcile storageUsed counters
  await q.upsertJobScheduler(SYSTEM_JOBS.storageReconciliation, {
    pattern: "0 3 * * 0",
  });
  // Library orphan sweep: daily at 4:00 AM. There is no admin setting behind
  // the grace period, so a zero value removes a scheduler a previous boot left
  // in Redis instead of waking a worker for a run that returns immediately.
  if (env.LIBRARY_ORPHAN_SWEEP_GRACE_HOURS > 0) {
    await q.upsertJobScheduler(SYSTEM_JOBS.libraryOrphanSweep, {
      pattern: "0 4 * * *",
    });
  } else {
    await q.removeJobScheduler(SYSTEM_JOBS.libraryOrphanSweep).catch((err) => {
      logger.warn({ err }, "Failed to remove orphaned libraryOrphanSweep scheduler from Redis");
    });
  }
  // Alert evaluator: every 60 seconds, licensed instances only
  await syncLicensedScheduler(
    q,
    SYSTEM_JOBS.alertEvaluator,
    await isEnterpriseFeatureEnabled("admin_alerts", "boot"),
    { every: 60_000 },
  );
  // Stranded-job reconciliation: every 5 minutes. The interval is the recovery
  // latency after a database outage swallows a terminal write; a stranded row
  // only ever shows the wrong status in job history, and anything stranded
  // across a restart is settled at startup, so minutes are fine. The sweep is
  // a single indexed query that normally matches nothing. Redis carries the
  // schedule, so it survives the process that lost the write and fires again
  // as soon as Postgres answers.
  await q.upsertJobScheduler(SYSTEM_JOBS.jobReconciliation, { every: 5 * 60_000 });
  // PDF editor sessions expire on their own TTL in Redis; storageTtl skips pe-
  // dirs, so this sweep is what frees their files.
  await q.upsertJobScheduler(SYSTEM_JOBS.pdfEditorSessionSweep, { every: 15 * 60_000 });
}

/** Enqueue a one-shot system job (e.g. startup cleanup trigger). */
export async function enqueueSystemJob(name: string): Promise<void> {
  const q = getQueue("system");
  // System cron jobs carry no tool payload; processor routes on job.name
  await q.add(name, {} as never);
}

// -- Cron monitors (canonical host only) --------------------------------------

// Sentry cron monitors for the repeatable sweeps, so a silently-dead scheduler
// (disks fill, audit rows never prune) is caught. OFF by default: only the
// maintainers' canonical hosted instance sets SENTRY_CRON_MONITORS=1, because
// thousands of self-hosted installs checking into one org's monitors would make
// a "missed" signal meaningless. High-frequency pollers (siemForward,
// alertEvaluator, jobReconciliation) and on-demand jobs (gdprExport) are
// intentionally excluded.
type MonitorSchedule =
  | { type: "crontab"; value: string }
  | { type: "interval"; value: number; unit: "minute" | "hour" | "day" };

interface MonitorConfig {
  schedule: MonitorSchedule;
  checkinMargin: number;
  maxRuntime: number;
}

const MONITOR_CONFIG: Record<string, MonitorConfig> = {
  [SYSTEM_JOBS.storageTtl]: {
    schedule: {
      type: "interval",
      value: Math.max(1, env.CLEANUP_INTERVAL_MINUTES),
      unit: "minute",
    },
    checkinMargin: 5,
    maxRuntime: 20,
  },
  [SYSTEM_JOBS.sessionPurge]: {
    schedule: { type: "interval", value: 1, unit: "hour" },
    checkinMargin: 10,
    maxRuntime: 5,
  },
  [SYSTEM_JOBS.retention]: {
    schedule: { type: "interval", value: 6, unit: "hour" },
    checkinMargin: 15,
    maxRuntime: 30,
  },
  [SYSTEM_JOBS.auditArchive]: {
    schedule: { type: "crontab", value: "0 2 1 * *" },
    checkinMargin: 30,
    maxRuntime: 60,
  },
  [SYSTEM_JOBS.storageReconciliation]: {
    schedule: { type: "crontab", value: "0 3 * * 0" },
    checkinMargin: 30,
    maxRuntime: 60,
  },
  [SYSTEM_JOBS.libraryOrphanSweep]: {
    schedule: { type: "crontab", value: "0 4 * * *" },
    checkinMargin: 30,
    maxRuntime: 60,
  },
  [SYSTEM_JOBS.pdfEditorSessionSweep]: {
    schedule: { type: "interval", value: 15, unit: "minute" },
    checkinMargin: 10,
    maxRuntime: 10,
  },
};

function cronMonitorsEnabled(): boolean {
  const v = process.env.SENTRY_CRON_MONITORS;
  return (v === "1" || v === "true") && analyticsEnabled();
}

async function withCronMonitor(name: string, fn: () => Promise<unknown>): Promise<unknown> {
  const cfg = MONITOR_CONFIG[name];
  if (!cfg || !cronMonitorsEnabled()) return fn();

  let jobStarted = false;
  try {
    const Sentry = await import("@sentry/node");
    // Monitor slugs cannot contain ":".
    return await Sentry.withMonitor(
      name.replace(/:/g, "-"),
      () => {
        jobStarted = true;
        return fn();
      },
      cfg as Parameters<typeof Sentry.withMonitor>[2],
    );
  } catch (err) {
    if (jobStarted) throw err;
    // Monitoring must never break the actual job.
    logger.error(
      { err, jobName: name },
      "Failed to import Sentry for cron monitoring; falling back to unmonitored execution",
    );
    return fn();
  }
}

// -- Dispatcher ---------------------------------------------------------------

export async function runSystemJob(job: Job): Promise<unknown> {
  return withCronMonitor(job.name, () => dispatchSystemJob(job));
}

async function dispatchSystemJob(job: Job): Promise<unknown> {
  switch (job.name) {
    case SYSTEM_JOBS.storageTtl:
      return storageTtlSweep();
    case SYSTEM_JOBS.sessionPurge:
      return db.execute(sql`DELETE FROM sessions WHERE expires_at < now()`);
    case SYSTEM_JOBS.retention:
      return retentionSweep();
    case SYSTEM_JOBS.siemForward:
      return runSiemForward();
    case SYSTEM_JOBS.auditArchive:
      return runAuditArchive();
    case SYSTEM_JOBS.libraryTrashPurge: {
      const { libraryTrashPurgeJob } = await import("./library-trash-purge.js");
      return libraryTrashPurgeJob();
    }
    case SYSTEM_JOBS.storageReconciliation: {
      const { storageReconciliationJob } = await import("./storage-reconciliation.js");
      return storageReconciliationJob();
    }
    case SYSTEM_JOBS.libraryOrphanSweep: {
      const { libraryOrphanSweepJob } = await import("./library-orphan-sweep.js");
      return libraryOrphanSweepJob();
    }
    case SYSTEM_JOBS.pdfEditorSessionSweep: {
      const { pdfEditorSessionSweepJob } = await import("./pdf-editor-session-sweep.js");
      return pdfEditorSessionSweepJob();
    }
    case SYSTEM_JOBS.jobReconciliation: {
      const { reconcileStrandedJobs } = await import("./job-reconciliation.js");
      const { outcomes, ...counts } = await reconcileStrandedJobs();
      // Inline batch routes (pdf-to-image, svg-to-raster) and SSE progress
      // placeholders reserve rows with no tool_id, so reconcileStrandedJobs
      // leaves them alone. Settle any that are still non-terminal after an hour
      // so a lost terminal write cannot hold a user's concurrency slot until
      // the next restart (#1726), while skipping single-file clientJobId alias
      // rows whose target artifact or pipeline flow row is still non-terminal
      // (#2807) and featureInstall stream rows that are still active or queued
      // in feature-install-queue.ts (#2819).
      const liveFeatureInstalls = JSON.stringify(getActiveAndQueuedInstalls());
      const orphanResult = await db.execute(
        sql`UPDATE jobs
          SET status = 'failed',
              error = '{"message":"Orphaned job reconciled"}'::jsonb,
              completed_at = now()
          WHERE status IN ('processing', 'queued')
            AND (tool_id IS NULL OR tool_id = '')
            AND created_at < now() - interval '1 hour'
            AND NOT (
              type = 'single'
              AND (
                EXISTS (
                  SELECT 1
                  FROM jobs AS target
                  WHERE target.id IN (
                    jobs.settings->>'artifactJobId',
                    jobs.settings->>'pipelineFlowId'
                  )
                    AND target.status IN ('processing', 'queued')
                    AND target.tool_id IS NOT NULL
                    AND target.tool_id <> ''
                )
                OR EXISTS (
                  SELECT 1
                  FROM jsonb_to_recordset(${liveFeatureInstalls}::jsonb)
                    AS active_install("jobId" text, "bundleId" text)
                  WHERE active_install."jobId" = jobs.id
                    AND active_install."bundleId" = jobs.settings->>'featureInstall'
                )
              )
            )`,
      );
      const orphaned = (orphanResult as { rowCount?: number }).rowCount ?? 0;
      if (orphaned > 0) {
        logger.info({ count: orphaned }, "Reconciled orphaned job rows");
      }
      return { ...counts, orphaned };
    }
    case SYSTEM_JOBS.gdprExport: {
      const { gdprExportJob } = await import("./gdpr-export.js");
      const exportData = job.data as unknown as { userId: string; jobId: string };
      // Move the row to processing before the work, mirroring processToolJob, so
      // the status route and job history show a start time instead of "queued,
      // 0%" for the whole run (#1499). Guarded on queued so a cancel or purge
      // that already settled the row is not reopened; gdprExportJob checks the
      // row itself and returns null for a row that is no longer live.
      await db
        .update(schema.jobs)
        .set({ status: "processing", startedAt: new Date() })
        .where(and(eq(schema.jobs.id, exportData.jobId), eq(schema.jobs.status, "queued")));
      const { outputRef } = await gdprExportJob(exportData.userId, exportData.jobId);
      if (!outputRef) {
        await db
          .update(schema.jobs)
          .set({
            status: "canceled",
            completedAt: new Date(),
          })
          .where(
            and(
              eq(schema.jobs.id, exportData.jobId),
              inArray(schema.jobs.status, ["queued", "processing"]),
            ),
          );
        return { outputRef: null };
      }
      // Update the job row with the output reference, guarded on the row still
      // being non-terminal (#1496). If a purge or cancel landed between
      // gdprExportJob's post-write check and this update, or if the update
      // faults, remove the archive so it cannot outlive a deleted row.
      let completed: Array<{ id: string }>;
      try {
        completed = await db
          .update(schema.jobs)
          .set({
            status: "completed",
            completedAt: new Date(),
            outputRefs: [outputRef],
          })
          .where(
            and(
              eq(schema.jobs.id, exportData.jobId),
              inArray(schema.jobs.status, ["queued", "processing"]),
            ),
          )
          .returning({ id: schema.jobs.id });
      } catch (err) {
        await deletePrefix(`outputs/${exportData.jobId}/`).catch((cleanupErr) => {
          logger.error(
            { err: cleanupErr, jobId: exportData.jobId },
            "Failed to clean up gdprExport outputs after DB update error",
          );
        });
        throw err;
      }
      if (completed.length === 0) {
        await deletePrefix(`outputs/${exportData.jobId}/`);
        return { outputRef: null };
      }
      return { outputRef };
    }
    case SYSTEM_JOBS.alertEvaluator: {
      const { evaluateAlerts } = await import("./alert-evaluator.js");
      return evaluateAlerts();
    }
    case SYSTEM_JOBS.scheduledPipeline: {
      const { runScheduledPipeline } = await import("./scheduled-pipeline-run.js");
      const data = job.data as unknown as { scheduleId?: unknown; manual?: unknown };
      if (typeof data?.scheduleId !== "string")
        throw new Error("Scheduled pipeline job without a scheduleId");
      return runScheduledPipeline(data.scheduleId, { manual: data.manual === true });
    }
    default:
      if (isForeignSchedulerTick(job)) return skipForeignSchedulerTick(job.name);
      // batch-finalize runs on the system pool too but is routed by the
      // worker before calling runSystemJob. Anything else is a bug.
      throw new Error(`Unknown system job: ${job.name}`);
  }
}

const warnedForeignSchedulers = new Set<string>();

/**
 * A job scheduler outlives the process that registered it, so after a rollback
 * (or with two versions on one Redis) this worker gets ticks for a system job
 * it doesn't know. That is the deployment's state, not a bug, and failing every
 * tick floods Sentry (NODE-AX, #4655). The scheduler is left alone: in a
 * rolling update the newer instance still owns it, though any tick this worker
 * picks up during the overlap is skipped rather than run.
 */
function isForeignSchedulerTick(job: Job): boolean {
  return (
    typeof job.repeatJobKey === "string" &&
    job.name.startsWith("system:") &&
    // A name of ours that reached the default branch is a missing case: a bug.
    !(Object.values(SYSTEM_JOBS) as string[]).includes(job.name)
  );
}

function skipForeignSchedulerTick(name: string): { skipped: "unknown-system-job" } {
  if (!warnedForeignSchedulers.has(name)) {
    warnedForeignSchedulers.add(name);
    logger.warn(
      { jobName: name },
      "Skipping a scheduled system job this version doesn't know. A newer version probably registered it and is still in Redis (rollback, or two versions sharing one Redis). Ticks are skipped until that version runs again or the scheduler is removed.",
    );
  }
  return { skipped: "unknown-system-job" };
}

// -- Storage TTL sweep --------------------------------------------------------

export type DirExpiryDecision = "expired" | "keep" | "skip";

/**
 * Pure decision function for whether a storage dir should be expired.
 *
 * Three branches:
 *  - mtimeMs > 0 (local backend): expire when mtimeMs < cutoffMs
 *  - mtimeMs === 0 with a jobs row: use completedAt ?? createdAt as age basis
 *  - mtimeMs === 0 without a row: skip (data-safe)
 */
export function decideExpiry(
  dir: ObjectInfo,
  cutoffMs: number,
  rowsById: Map<string, { createdAt: Date; completedAt: Date | null }>,
): DirExpiryDecision {
  if (dir.mtimeMs > 0) {
    return dir.mtimeMs < cutoffMs ? "expired" : "keep";
  }
  // mtimeMs === 0: S3 backend cannot provide directory mtimes.
  const jobId = dir.key.split("/")[1];
  const row = rowsById.get(jobId);
  if (!row) {
    // Rowless S3 orphan: may be an in-flight upload whose jobs row has
    // not been inserted yet. Accepted as a known leak until a dedicated
    // orphan-reaper task is added.
    return "skip";
  }
  const ageMs = (row.completedAt ?? row.createdAt).getTime();
  return ageMs < cutoffMs ? "expired" : "keep";
}

/**
 * The job rows whose liveness keeps a storage dir: the dir's own job, plus the
 * pipeline or batch it belongs to. Pipeline steps are `<pipelineId>-s<i>` and
 * the next step reads a finished step's output, so the pipeline row is what
 * says it is still needed. Batch children and per-file pipeline flows are
 * `<parentId>-f<i>`, per-file steps `<parentId>-f<i>-s<j>`.
 */
export function owningJobIds(dirJobId: string): string[] {
  const ids = new Set([
    dirJobId,
    dirJobId.replace(/-s\d+$/, ""),
    dirJobId.replace(/-f\d+(?:-s\d+)?$/, ""),
  ]);
  return [...ids];
}

function isPdfEditorSessionDir(dir: ObjectInfo): boolean {
  return dir.key.split("/")[1]?.startsWith("pe-") === true;
}

const FINISHED_STATUSES = ["completed", "failed", "canceled"] as const;
const SWEEP_ERRORS_LOGGED = 20;

/** A store-wide fault fails every dir, every sweep, so list only the first few. */
function listSweepErrors(errors: string[]): string {
  const shown = errors.slice(0, SWEEP_ERRORS_LOGGED);
  const more = errors.length - shown.length;
  return `${shown.join("\n")}${more > 0 ? `\n...and ${more} more` : ""}`;
}

/**
 * Fill in a finished job's missing team retention deadline, so its files don't
 * fall back to the global TTL (#4938). The usual cause is a failed
 * fire-and-forget computeDeleteAfter in enqueue.ts (#1522), but a job from
 * before the feature was licensed, before its team set an override, or by a
 * user who has since moved to such a team is NULL too and gets filled the same
 * way. The deadline matches what enqueue writes, counted from created_at
 * rather than enqueue time, with the team's current retention_hours. Teams
 * without an override are left to the global sweep. Returns the ids filled in.
 * A filled row is no longer NULL, so each job is logged and reported once.
 */
async function backfillTeamRetentionDeadlines(): Promise<Set<string>> {
  if (!(await isEnterpriseFeatureEnabled("team_retention_overrides", "cron"))) return new Set();

  const rows = await db
    .update(schema.jobs)
    .set({
      deleteAfter: sql`${schema.jobs.createdAt} + make_interval(hours => ${schema.teams.retentionHours})`,
    })
    .from(schema.users)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.users.team))
    .where(
      and(
        eq(schema.jobs.userId, schema.users.id),
        isNull(schema.jobs.deleteAfter),
        isNotNull(schema.teams.retentionHours),
        inArray(schema.jobs.status, [...FINISHED_STATUSES]),
      ),
    )
    .returning({ id: schema.jobs.id, deleteAfter: schema.jobs.deleteAfter });

  for (const row of rows) {
    logger.warn(
      { jobId: row.id, deleteAfter: row.deleteAfter },
      "Storage TTL: backfilled a missing team retention deadline",
    );
    void reportError(
      new SafeError("Filled in a missing team retention deadline", {
        code: "RETENTION_DEADLINE_BACKFILLED",
      }),
      {
        source: "cron",
        subsystem: "retention",
        jobId: row.id,
        periodic: true,
        job: SYSTEM_JOBS.storageTtl,
      },
    );
  }
  return new Set(rows.map((r) => r.id));
}

/**
 * Clear a job's deadline when no team override backs it, so its files follow
 * the global tempFileMaxAgeHours setting (#5121). Before #5100, enqueue wrote
 * a FILE_MAX_AGE_HOURS deadline for a team without an override or a team row
 * that no longer exists. A team that later clears its override, or a user who
 * moves to such a team, keeps the old deadline the same way. A cleared
 * override can't be told apart from one never set, so both lose the deadline.
 * Returns how many rows were cleared.
 */
async function clearUnbackedTeamRetentionDeadlines(): Promise<number> {
  if (!(await isEnterpriseFeatureEnabled("team_retention_overrides", "cron"))) return 0;

  const rows = await db
    .update(schema.jobs)
    .set({ deleteAfter: null })
    .from(schema.users)
    .leftJoin(schema.teams, eq(schema.teams.id, schema.users.team))
    .where(
      and(
        eq(schema.jobs.userId, schema.users.id),
        isNotNull(schema.jobs.deleteAfter),
        isNull(schema.teams.retentionHours),
      ),
    )
    .returning({ id: schema.jobs.id });
  return rows.length;
}

async function storageTtlSweep(): Promise<{ removed: number; failed: number }> {
  // Build set of user IDs under legal hold (direct or via team) once per sweep
  const heldUserRows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.legalHold, true));
  const heldUserIds = new Set(heldUserRows.map((r) => r.id));

  const heldTeamRows = await db
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(eq(schema.teams.legalHold, true));
  if (heldTeamRows.length > 0) {
    const teamUsers = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        inArray(
          schema.users.team,
          heldTeamRows.map((r) => r.id),
        ),
      );
    for (const u of teamUsers) heldUserIds.add(u.id);
  }

  // --- Per-job deleteAfter sweep (team retention overrides) ---
  // Runs regardless of the global TTL; deleteAfter is an absolute deadline,
  // but only for a finished job: one still queued or running needs its input
  // (#1412), and the next sweep after it finishes honors the deadline.
  let deleteAfterCleaned = 0;
  // A backfilled deadline can already be in the past. Its job waits for the
  // next sweep, so the logged and reported backfill comes before the delete.
  let backfilled = new Set<string>();
  try {
    backfilled = await backfillTeamRetentionDeadlines();
  } catch (err) {
    logger.error({ err }, "Storage TTL: team retention deadline backfill failed");
  }
  // Before the deadline select, so a cleared job goes to the global sweep
  // this pass instead of being deleted on its stale deadline.
  try {
    const cleared = await clearUnbackedTeamRetentionDeadlines();
    if (cleared > 0) {
      logger.info(
        `Storage TTL: cleared ${cleared} team retention deadlines with no team override behind them`,
      );
    }
  } catch (err) {
    logger.error({ err }, "Storage TTL: clearing team retention deadlines with no override failed");
  }
  // A failed deadline deletion is a retention promise not kept, so it is
  // counted and logged like the global sweep's failures, never dropped (#1442).
  const deleteAfterErrors: string[] = [];
  try {
    const expiredJobs = await db
      .select({ id: schema.jobs.id, userId: schema.jobs.userId })
      .from(schema.jobs)
      .where(
        and(
          isNotNull(schema.jobs.deleteAfter),
          lt(schema.jobs.deleteAfter, new Date()),
          inArray(schema.jobs.status, [...FINISHED_STATUSES]),
          // A purged row already had its files deleted (#1526). Keeping it in
          // the candidate set re-listed and re-deleted both prefixes every
          // sweep and recounted it in the log until retention pruned the row.
          isNull(schema.jobs.purgedAt),
        ),
      );

    for (const job of expiredJobs) {
      // Skip jobs belonging to users under legal hold
      if (job.userId && heldUserIds.has(job.userId)) continue;
      if (backfilled.has(job.id)) continue;
      // deletePrefix already tolerates a missing dir, so anything thrown here
      // is a real fault. Each prefix is tried on its own, so a failed uploads/
      // delete doesn't also leave outputs/ behind.
      let cleaned = true;
      for (const prefix of [`uploads/${job.id}`, `outputs/${job.id}`]) {
        try {
          await deletePrefix(prefix);
        } catch (err) {
          cleaned = false;
          const message = err instanceof Error ? err.message : String(err);
          deleteAfterErrors.push(`${prefix}: ${message}`);
        }
      }
      if (!cleaned) continue;
      // Mark the row only after every prefix went, so a partial failure stays
      // selectable and is retried next sweep. The marker is not delete_after:
      // the backfill (#4938) refills a NULL deadline for team-override jobs,
      // which would put the row back in the candidate set.
      try {
        await db
          .update(schema.jobs)
          .set({ purgedAt: new Date() })
          .where(eq(schema.jobs.id, job.id));
        deleteAfterCleaned++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deleteAfterErrors.push(`${job.id}: failed to record purge: ${message}`);
      }
    }

    if (deleteAfterCleaned > 0) {
      logger.info(`Storage TTL: cleaned up ${deleteAfterCleaned} jobs by deleteAfter`);
    }
  } catch (err) {
    // Best-effort: the global sweep below still runs, but say why the
    // deadline sweep didn't. The whole error goes to the log, not its message:
    // drizzle's DrizzleQueryError message is only the SQL, and the reason (a
    // dropped connection, a missing column) is on its cause.
    logger.error({ err }, "Storage TTL: deleteAfter sweep failed");
  }
  if (deleteAfterErrors.length > 0) {
    logger.error(
      `Storage TTL: ${deleteAfterErrors.length} deleteAfter cleanup failure(s):\n${listSweepErrors(deleteAfterErrors)}`,
    );
  }

  // --- Global TTL sweep ---
  let maxAgeMs: number;
  try {
    maxAgeMs = await getMaxAgeMs();
  } catch (err) {
    // A failed read must not fall back to FILE_MAX_AGE_HOURS, which would
    // shorten a longer retention the admin configured in Settings (#1525).
    logger.error({ err }, "Storage TTL: tempFileMaxAgeHours read failed; skipping global sweep");
    return { removed: deleteAfterCleaned, failed: deleteAfterErrors.length };
  }
  if (maxAgeMs <= 0) return { removed: deleteAfterCleaned, failed: deleteAfterErrors.length };

  const cutoffMs = Date.now() - maxAgeMs;
  const errors: string[] = [];
  const allDirs: ObjectInfo[] = [];
  for (const prefix of ["uploads", "outputs"] as const) {
    try {
      allDirs.push(...(await listJobDirs(prefix)));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${prefix}: ${message}`);
    }
  }
  if (allDirs.length === 0) {
    if (errors.length > 0) {
      logger.error(
        `Storage TTL: ${errors.length} dir(s) failed to delete:\n${listSweepErrors(errors)}`,
      );
    }
    return { removed: deleteAfterCleaned, failed: errors.length + deleteAfterErrors.length };
  }

  // Batch-lookup job rows for dirs with unknown mtime (S3 backend)
  const unknownIds = [
    ...new Set(allDirs.filter((d) => d.mtimeMs === 0).map((d) => d.key.split("/")[1])),
  ];
  const rowsById = new Map<string, { createdAt: Date; completedAt: Date | null }>();
  if (unknownIds.length > 0) {
    const rows = await db
      .select({
        id: schema.jobs.id,
        createdAt: schema.jobs.createdAt,
        completedAt: schema.jobs.completedAt,
      })
      .from(schema.jobs)
      .where(inArray(schema.jobs.id, unknownIds));
    for (const r of rows) {
      rowsById.set(r.id, { createdAt: r.createdAt, completedAt: r.completedAt });
    }
  }

  // Batch-lookup userId for legal hold check (only if any users are held)
  const jobUserMap = new Map<string, string | null>();
  if (heldUserIds.size > 0 && allDirs.length > 0) {
    const allJobIds = [...new Set(allDirs.map((d) => d.key.split("/")[1]))];
    if (allJobIds.length > 0) {
      const userRows = await db
        .select({ id: schema.jobs.id, userId: schema.jobs.userId })
        .from(schema.jobs)
        .where(inArray(schema.jobs.id, allJobIds));
      for (const r of userRows) jobUserMap.set(r.id, r.userId);
    }
  }

  // PDF editor sessions outlive FILE_MAX_AGE_HOURS when the TTL is longer, and
  // a local dir's mtime stops moving once its files are written, so age here
  // would delete a live session. pdfEditorSessionSweep owns these dirs.
  const expiredDirs = allDirs.filter(
    (dir) => !isPdfEditorSessionDir(dir) && decideExpiry(dir, cutoffMs, rowsById) === "expired",
  );

  // Age alone would delete the input of a job still waiting behind a backed-up
  // queue, so an expired dir survives while any job that owns it is in flight
  // (#1412). Only rows job-reconciliation settles count, through its own
  // predicate: a stranded one goes terminal within a minute, so a stuck row
  // cannot pin a dir forever. Selected by status, not by an id list, so a huge
  // backlog of expired dirs cannot overflow the bind-parameter limit.
  const inFlightIds = new Set<string>();
  if (expiredDirs.length > 0) {
    const rows = await db
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(reconcilableJobRows());
    for (const r of rows) inFlightIds.add(r.id);
  }

  let removed = 0;
  let kept = 0;
  for (const dir of expiredDirs) {
    const jobId = dir.key.split("/")[1];
    if (owningJobIds(jobId).some((id) => inFlightIds.has(id))) {
      kept++;
      continue;
    }
    // Skip deletion if the job's user is under legal hold
    const userId = jobUserMap.get(jobId);
    if (userId && heldUserIds.has(userId)) continue;

    try {
      await deletePrefix(dir.key);
      removed++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${dir.key}: ${message}`);
    }
  }
  if (errors.length > 0) {
    logger.error(
      `Storage TTL: ${errors.length} dir(s) failed to delete:\n${listSweepErrors(errors)}`,
    );
  }
  if (removed > 0) {
    logger.info(`Storage TTL: removed ${removed} expired job dirs`);
  }
  if (kept > 0) {
    logger.info(`Storage TTL: kept ${kept} expired job dirs whose jobs are still in flight`);
  }
  return {
    removed: removed + deleteAfterCleaned,
    failed: errors.length + deleteAfterErrors.length,
  };
}

// -- Retention sweep ----------------------------------------------------------

async function retentionSweep(): Promise<void> {
  // Subquery to find users under legal hold (direct or via team)
  const heldUsersSubquery = sql`(
    SELECT u.id FROM users u
    LEFT JOIN teams t ON u.team = t.id
    WHERE u.legal_hold = true OR t.legal_hold = true
  )`;

  // The Data Retention settings UI writes jobsRetentionDays / auditRetentionDays to
  // the DB. Honor those (the env vars are the fallback default), mirroring how the
  // temp-file sweep reads tempFileMaxAgeHours; otherwise the UI controls are no-ops.
  // A failed read or corrupt row must not fall back to the env default, which
  // would shorten a longer retention the admin configured in Settings (#2718).
  let jobsRetentionDays = 0;
  try {
    const rawJobsRetention = await getSettingStrict("jobsRetentionDays");
    jobsRetentionDays =
      rawJobsRetention === undefined
        ? env.JOBS_RETENTION_DAYS
        : parseNumericSettingValue("jobsRetentionDays", rawJobsRetention, 0);
  } catch (err) {
    logger.error({ err }, "Retention: jobsRetentionDays read failed; skipping jobs sweep");
  }
  if (jobsRetentionDays > 0) {
    try {
      await db.execute(
        sql`DELETE FROM jobs
          WHERE created_at < now() - ${jobsRetentionDays} * interval '1 day'
          AND status IN ('completed', 'failed', 'canceled')
          AND (user_id IS NULL OR user_id NOT IN ${heldUsersSubquery})`,
      );
    } catch (err) {
      logger.error({ err }, "Retention: jobs sweep failed");
    }
  }
  let auditRetentionDays = 0;
  try {
    const rawAuditRetention = await getSettingStrict("auditRetentionDays");
    auditRetentionDays =
      rawAuditRetention === undefined
        ? env.AUDIT_RETENTION_DAYS
        : parseNumericSettingValue("auditRetentionDays", rawAuditRetention, 0);
  } catch (err) {
    logger.error({ err }, "Retention: auditRetentionDays read failed; skipping audit_log sweep");
  }
  if (auditRetentionDays > 0) {
    let isTamperResistant = true;
    try {
      const rawTamper = await getSettingStrict("tamperResistantAudit");
      if (rawTamper !== undefined && rawTamper !== "false" && rawTamper !== "true") {
        logger.warn(
          { key: "tamperResistantAudit", value: rawTamper },
          "invalid boolean setting, treating tamperResistantAudit as enabled",
        );
      }
      isTamperResistant = rawTamper !== undefined && rawTamper !== "false";
    } catch (err) {
      logger.error(
        { err },
        "Retention: tamperResistantAudit read failed; skipping audit_log sweep",
      );
    }

    // Only delete audit logs if tamper-resistant mode is OFF
    if (!isTamperResistant) {
      try {
        await db.execute(
          sql`DELETE FROM audit_log
            WHERE created_at < now() - ${auditRetentionDays} * interval '1 day'
            AND (actor_id IS NULL OR actor_id NOT IN ${heldUsersSubquery})`,
        );
      } catch (err) {
        logger.error({ err }, "Retention: audit_log sweep failed");
      }
    }
  }

  // Dead share links carry no bytes but still name a job and an owner. Remove
  // them a week after they expire or are revoked; job-row deletion cascades the
  // rest. This never shortens a live link's own expiry.
  try {
    await db
      .delete(schema.resultShares)
      .where(
        or(
          lt(schema.resultShares.expiresAt, sql`now() - interval '7 days'`),
          lt(schema.resultShares.revokedAt, sql`now() - interval '7 days'`),
        ),
      );
  } catch (err) {
    logger.error({ err }, "Retention: result_shares sweep failed");
  }
}
