/**
 * BullMQ wiring for scheduled pipelines (#180).
 *
 * Each enabled schedule owns one job scheduler on the scheduled-runs queue, keyed
 * `scheduled-pipeline:<id>`, whose ticks carry `{ scheduleId }` to the
 * `system:scheduled-pipeline` dispatcher case. The database row is the source
 * of truth: boot re-syncs every scheduler from the table, and every write in
 * routes/schedules.ts upserts or removes the one it touched.
 *
 * Overlap is refused at the row, not the queue: a run claims the row by moving
 * it to `running`, and a heartbeat keeps `updated_at` fresh while it works. A
 * second tick (or a Run now, or another replica) finds the lease live and
 * skips. A run whose process died stops heartbeating, so its lease lapses and
 * the next tick takes over.
 */
import { and, eq, lt, ne, or } from "drizzle-orm";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { computeNextCronRun } from "../lib/cron.js";
import { logger } from "../lib/logger.js";
import { getQueue, getScheduledRunsQueue } from "./queues.js";
import { SYSTEM_JOBS } from "./system-jobs.js";

export type ScheduledPipelineRow = typeof schema.scheduledPipelines.$inferSelect;

export const SCHEDULER_ID_PREFIX = "scheduled-pipeline:";

/** A run that hasn't heartbeated for this long is treated as dead. */
export const SCHEDULE_RUN_LEASE_MS = 5 * 60_000;

/** How often a live run refreshes its lease. Well inside the lease. */
export const SCHEDULE_RUN_HEARTBEAT_MS = 60_000;

export interface ScheduledPipelineJobData {
  scheduleId: string;
  manual?: boolean;
}

export function schedulerIdFor(scheduleId: string): string {
  return `${SCHEDULER_ID_PREFIX}${scheduleId}`;
}

/** Watch-folder schedules run only when the operator has set a root. */
export function watchFoldersEnabled(): boolean {
  return env.WATCH_FOLDERS_ROOT.trim() !== "";
}

/**
 * Whether a row's `running` status still belongs to a live run. A run
 * heartbeats `updated_at`, so a stale timestamp means the process that
 * claimed it is gone and the row can be claimed again.
 */
export function isRunLeaseActive(
  row: Pick<ScheduledPipelineRow, "lastRunStatus" | "updatedAt">,
  now: number = Date.now(),
): boolean {
  return row.lastRunStatus === "running" && now - row.updatedAt.getTime() < SCHEDULE_RUN_LEASE_MS;
}

/** Recorded on a row whose run died before it could record an outcome. */
export const INTERRUPTED_RUN_ERROR = "The previous run was interrupted before it finished";

/**
 * The status to show for a row: a `running` row whose lease has lapsed belongs
 * to a run that died, so it reads as failed rather than running forever.
 */
export function effectiveRunStatus(
  row: Pick<ScheduledPipelineRow, "lastRunStatus" | "updatedAt" | "lastRunError">,
  now: number = Date.now(),
): { status: ScheduledPipelineRow["lastRunStatus"]; error: string | null } {
  if (row.lastRunStatus === "running" && !isRunLeaseActive(row, now)) {
    return { status: "failed", error: INTERRUPTED_RUN_ERROR };
  }
  return { status: row.lastRunStatus, error: row.lastRunError };
}

/** The next fire time for a row, or null when it won't fire (disabled or no root). */
export function nextRunFor(
  row: Pick<ScheduledPipelineRow, "enabled" | "cronExpression" | "timezone">,
  after: Date = new Date(),
): Date | null {
  if (!row.enabled || !watchFoldersEnabled()) return null;
  try {
    return computeNextCronRun(row.cronExpression, row.timezone, after);
  } catch {
    return null;
  }
}

/**
 * Register, replace, or remove one schedule's BullMQ job scheduler so it
 * matches the row. Disabled rows, and every row while WATCH_FOLDERS_ROOT is
 * unset, have no scheduler.
 */
export async function syncScheduleJob(
  row: Pick<ScheduledPipelineRow, "id" | "enabled" | "cronExpression" | "timezone">,
): Promise<void> {
  const q = getScheduledRunsQueue();
  const id = schedulerIdFor(row.id);
  if (!row.enabled || !watchFoldersEnabled()) {
    await q.removeJobScheduler(id);
    return;
  }
  const data: ScheduledPipelineJobData = { scheduleId: row.id };
  await q.upsertJobScheduler(
    id,
    { pattern: row.cronExpression, tz: row.timezone },
    {
      name: SYSTEM_JOBS.scheduledPipeline,
      data,
      // The runner records its own outcome on the row and never throws for a
      // per-file fault; a retry would only re-run the folder scan.
      opts: { attempts: 1 },
    },
  );
}

export async function removeScheduleJob(scheduleId: string): Promise<void> {
  await getScheduledRunsQueue().removeJobScheduler(schedulerIdFor(scheduleId));
  // A scheduler registered on the system queue before runs moved off it.
  await getQueue("system").removeJobScheduler(schedulerIdFor(scheduleId));
}

/**
 * Bring Redis in line with the table at boot: one scheduler per enabled row,
 * and none left behind for rows that were deleted or disabled while this
 * process was down, or for every row when the root has been unset.
 */
export async function syncAllScheduledPipelines(): Promise<void> {
  const q = getScheduledRunsQueue();
  // A process that died mid-run left its row `running`; a disabled schedule
  // would never get a tick to reclaim it, so settle those rows now.
  await db
    .update(schema.scheduledPipelines)
    .set({ lastRunStatus: "failed", lastRunError: INTERRUPTED_RUN_ERROR })
    .where(
      and(
        eq(schema.scheduledPipelines.lastRunStatus, "running"),
        lt(schema.scheduledPipelines.updatedAt, new Date(Date.now() - SCHEDULE_RUN_LEASE_MS)),
      ),
    );
  const rows = await db.select().from(schema.scheduledPipelines);
  const wanted = new Set<string>();
  for (const row of rows) {
    try {
      await syncScheduleJob(row);
      if (row.enabled && watchFoldersEnabled()) wanted.add(schedulerIdFor(row.id));
      await db
        .update(schema.scheduledPipelines)
        .set({ nextRunAt: nextRunFor(row) })
        .where(eq(schema.scheduledPipelines.id, row.id));
    } catch (err) {
      logger.warn({ err, scheduleId: row.id }, "Failed to sync a scheduled pipeline");
    }
  }

  // The system queue held these before runs moved to their own queue, so it
  // is swept for every key: none of its schedulers is wanted there any more.
  for (const [queue, keep] of [
    [q, wanted],
    [getQueue("system"), new Set<string>()],
  ] as const) {
    const existing = await queue.getJobSchedulers(0, -1);
    for (const scheduler of existing) {
      const key = scheduler.key;
      if (!key.startsWith(SCHEDULER_ID_PREFIX)) continue;
      if (keep.has(key)) continue;
      await queue.removeJobScheduler(key).catch((err) => {
        logger.warn({ err, scheduler: key }, "Failed to remove an orphaned schedule from Redis");
      });
    }
  }
}

/** Queue a one-off run of a schedule on the scheduled-runs queue. */
export async function enqueueScheduledRunNow(scheduleId: string): Promise<void> {
  const data: ScheduledPipelineJobData = { scheduleId, manual: true };
  await getScheduledRunsQueue().add(SYSTEM_JOBS.scheduledPipeline, data, { attempts: 1 });
}

/**
 * Claim a schedule for a run. Returns the row when this caller now owns the
 * run, or null when the row is gone, disabled (for a scheduled tick), or
 * another run's lease is still live.
 */
export async function claimScheduledRun(
  scheduleId: string,
  manual: boolean,
): Promise<ScheduledPipelineRow | null> {
  const t = schema.scheduledPipelines;
  const now = new Date();
  const staleBefore = new Date(now.getTime() - SCHEDULE_RUN_LEASE_MS);
  const [row] = await db
    .update(t)
    .set({ lastRunStatus: "running", lastRunAt: now, lastRunError: null, updatedAt: now })
    .where(
      and(
        eq(t.id, scheduleId),
        manual ? undefined : eq(t.enabled, true),
        or(ne(t.lastRunStatus, "running"), lt(t.updatedAt, staleBefore)),
      ),
    )
    .returning();
  return row ?? null;
}

/** Refresh a claimed run's lease until the returned stop function is called. */
export function startRunHeartbeat(scheduleId: string): () => void {
  const t = schema.scheduledPipelines;
  const timer = setInterval(() => {
    void db
      .update(t)
      .set({ updatedAt: new Date() })
      .where(and(eq(t.id, scheduleId), eq(t.lastRunStatus, "running")))
      .catch((err) => {
        logger.warn({ err, scheduleId }, "Scheduled pipeline heartbeat failed");
      });
  }, SCHEDULE_RUN_HEARTBEAT_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
