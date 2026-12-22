/**
 * Per-user limit on jobs in flight (the maxConcurrentJobsPerUser setting,
 * 0 = unlimited). Every route that queues work checks it: the tool factory,
 * batches, pipelines, and the custom routes through enqueueToolJob.
 */
import { and, count, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { getSettingStrict, parseNumericSettingValue } from "./settings-helpers.js";

export const JOB_CONCURRENCY_ERROR =
  "Too many concurrent jobs. Please wait for existing jobs to complete.";

export interface JobConcurrencyBreach {
  activeJobs: number;
  limit: number;
}

/**
 * The limit a new run would exceed, or null when it may start. A settings read
 * that fails throws, so a database fault never lifts the limit (#2545).
 *
 * Type "single" rows are SSE alias bookkeeping, not work (#808), so counting
 * them would charge every run twice.
 */
export async function findJobConcurrencyBreach(
  userId: string | null | undefined,
): Promise<JobConcurrencyBreach | null> {
  const limit = parseNumericSettingValue(
    "maxConcurrentJobsPerUser",
    await getSettingStrict("maxConcurrentJobsPerUser"),
    0,
  );
  if (limit <= 0 || !userId) return null;

  const rows = await db
    .select({ count: count() })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.userId, userId),
        inArray(schema.jobs.status, ["queued", "processing"]),
        ne(schema.jobs.type, "single"),
      ),
    );
  const activeJobs = rows[0]?.count ?? 0;
  return activeJobs >= limit ? { activeJobs, limit } : null;
}

/**
 * The same check for a batch, which may be a resend. A browser that gave up on
 * its first POST sends the batch again under the same clientJobId, and
 * claimBatchAlias attaches it to the run in flight (#2015). That run is often
 * what fills the limit, so refusing the resend would fail a batch that is
 * finishing fine. An id that already has a row can never be claimed for a new
 * run, so letting it through starts no extra work.
 */
export async function findBatchConcurrencyBreach(
  userId: string,
  clientJobId: string | null,
): Promise<JobConcurrencyBreach | null> {
  const breach = await findJobConcurrencyBreach(userId);
  if (!breach || !clientJobId) return breach;
  const [existing] = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, clientJobId))
    .limit(1);
  return existing ? null : breach;
}

/** Throw a 429-tagged error when the user is already at the limit. */
export async function assertJobConcurrency(userId: string | null | undefined): Promise<void> {
  const breach = await findJobConcurrencyBreach(userId);
  if (!breach) return;
  throw Object.assign(new Error(JOB_CONCURRENCY_ERROR), { statusCode: 429 });
}
