/**
 * BullMQ queue instances, one per processing pool.
 *
 * Queues are created lazily on first access and share the pool's
 * default job options (retry policy, TTL-based cleanup).
 */
import { Queue } from "bullmq";
import type Redis from "ioredis";
import { logger } from "../lib/logger.js";
import { createRedisConnection } from "./connection.js";
import {
  POOLS,
  type Pool,
  queueName,
  scheduledRunsQueueName,
  type ToolJobData,
  type ToolJobResult,
} from "./types.js";

const queues = new Map<Pool, Queue<ToolJobData, ToolJobResult>>();
let queueConnection: Redis | null = null;

function getQueueConnection(): Redis {
  if (!queueConnection) {
    queueConnection = createRedisConnection("queues");
  }
  return queueConnection;
}

/** Get (or lazily create) the BullMQ Queue for a pool. */
export function getQueue(pool: Pool): Queue<ToolJobData, ToolJobResult> {
  let q = queues.get(pool);
  if (!q) {
    // BullMQ Queue only runs non-blocking commands, so all pools share one
    // ioredis connection instead of opening five idle sockets (#2707).
    q = new Queue<ToolJobData, ToolJobResult>(queueName(pool), {
      connection: getQueueConnection(),
      defaultJobOptions: {
        attempts: pool === "ai" ? 1 : 2,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: { age: 3600, count: 5000 },
        removeOnFail: { age: 24 * 3600, count: 5000 },
      },
    });
    q.on("error", (err) => {
      logger.error({ err }, `[queue] ${queueName(pool)} error`);
    });
    queues.set(pool, q);
  }
  return q;
}

let scheduledRunsQueue: Queue | null = null;

/** Get (or lazily create) the queue that carries scheduled pipeline runs. */
export function getScheduledRunsQueue(): Queue {
  if (!scheduledRunsQueue) {
    scheduledRunsQueue = new Queue(scheduledRunsQueueName(), {
      connection: getQueueConnection(),
      // The runner records its own outcome on the schedule row, so a retry
      // would only re-scan the folder.
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 24 * 3600, count: 1000 },
      },
    });
    scheduledRunsQueue.on("error", (err) => {
      logger.error({ err }, `[queue] ${scheduledRunsQueueName()} error`);
    });
  }
  return scheduledRunsQueue;
}

/** Close all queue connections. */
export async function closeQueues(): Promise<void> {
  const entries: Queue[] = [...queues.values()];
  queues.clear();
  if (scheduledRunsQueue) {
    entries.push(scheduledRunsQueue);
    scheduledRunsQueue = null;
  }
  await Promise.all(entries.map((q) => q.close()));
  if (queueConnection) {
    const conn = queueConnection;
    queueConnection = null;
    await conn.quit().catch(() => {});
    conn.disconnect?.();
    if (conn.status !== "end" && typeof conn.once === "function") {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        timer.unref?.();
        conn.once("end", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

/**
 * Delayed jobs that stand for pending work, such as a backoff retry. A job
 * scheduler (system-jobs.ts) keeps its next run in the delayed set for as long
 * as it exists, so counting those would report an idle server as busy forever.
 */
async function pendingDelayed(q: Queue<ToolJobData, ToolJobResult>, delayed: number) {
  if (delayed === 0) return 0;
  const jobs = await q.getDelayed();
  return jobs.filter((job) => !job.repeatJobKey).length;
}

/** Aggregate counts across all pools. `delayed` leaves out job-scheduler runs. */
export async function queueCounts(): Promise<{
  active: number;
  waiting: number;
  delayed: number;
}> {
  let active = 0;
  let waiting = 0;
  let delayed = 0;
  for (const pool of POOLS) {
    const q = queues.get(pool);
    if (!q) continue;
    const counts = await q.getJobCounts("active", "waiting", "delayed");
    active += counts.active ?? 0;
    waiting += counts.waiting ?? 0;
    delayed += await pendingDelayed(q, counts.delayed ?? 0);
  }
  return { active, waiting, delayed };
}

/** Per-pool job counts (for Prometheus metrics). */
export async function perPoolCounts(): Promise<Record<Pool, { active: number; waiting: number }>> {
  const result: Record<string, { active: number; waiting: number }> = {};
  for (const pool of POOLS) {
    const q = queues.get(pool);
    if (!q) {
      result[pool] = { active: 0, waiting: 0 };
      continue;
    }
    const counts = await q.getJobCounts("active", "waiting");
    result[pool] = { active: counts.active ?? 0, waiting: counts.waiting ?? 0 };
  }
  return result;
}

/** Per-pool health details (for admin health endpoint). */
export async function perPoolHealth(): Promise<
  Record<Pool, { active: number; waiting: number; failed: number; oldestWaitingMs: number | null }>
> {
  const result: Record<
    string,
    { active: number; waiting: number; failed: number; oldestWaitingMs: number | null }
  > = {};
  for (const pool of POOLS) {
    const q = queues.get(pool);
    if (!q) {
      result[pool] = { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null };
      continue;
    }
    const counts = await q.getJobCounts("active", "waiting", "failed");
    let oldestWaitingMs: number | null = null;
    if ((counts.waiting ?? 0) > 0) {
      const jobs = await q.getJobs(["waiting"], 0, 0, true);
      if (jobs.length > 0 && jobs[0]) {
        oldestWaitingMs = Date.now() - jobs[0].timestamp;
      }
    }
    result[pool] = {
      active: counts.active ?? 0,
      waiting: counts.waiting ?? 0,
      failed: counts.failed ?? 0,
      oldestWaitingMs,
    };
  }
  return result as Record<
    Pool,
    { active: number; waiting: number; failed: number; oldestWaitingMs: number | null }
  >;
}

/**
 * How many waiting jobs a position lookup scans. A deeper backlog only needs
 * the fact that the job is queued, not an exact spot in it.
 */
const QUEUE_POSITION_SCAN_LIMIT = 1000;

/** 1-based place in a waiting list, or null when the job isn't in this page. */
export function positionInWaiting(
  waitingIds: ReadonlyArray<string | undefined>,
  jobId: string,
): number | null {
  const index = waitingIds.indexOf(jobId);
  return index === -1 ? null : index + 1;
}

/**
 * Our queue connections retry forever (maxRetriesPerRequest: null), so a
 * progress replay must not wait on Redis indefinitely just to place a job.
 */
const QUEUE_POSITION_TIMEOUT_MS = 2_000;

/**
 * Position of a still-waiting job in its pool's queue, 1 meaning next. Null
 * when the job isn't waiting (it is active, finished, or past the scan limit)
 * or the lookup failed or timed out; the caller still knows it is queued from
 * its row.
 */
export async function queuePositionFor(pool: Pool, jobId: string): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), QUEUE_POSITION_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      getQueue(pool)
        .getWaiting(0, QUEUE_POSITION_SCAN_LIMIT - 1)
        .then((waiting) =>
          positionInWaiting(
            waiting.map((job) => job.id),
            jobId,
          ),
        ),
      timeout,
    ]);
  } catch (err) {
    logger.warn({ err, pool, jobId }, "[queue] position lookup failed");
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
