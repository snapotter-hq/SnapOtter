/**
 * Cooperative job cancellation via Redis pub/sub.
 *
 * - Workers call registerCancelable(jobId) on start and unregister on finish.
 * - requestCancel(jobId) handles eight states:
 *   1. Batch parent (plain or pipeline-batch): flag the batch canceled and
 *      publish every runnable child id on the cancel channel; batch-finalize
 *      commits terminal state (#767, #771).
 *   2. Pipeline flow row: flag the run under the id its steps carry and
 *      publish the step ids; pipeline-finalize commits terminal state (#771).
 *   3. Pipeline SSE alias: resolve the settings.pipelineFlowId pointer the
 *      route stamped, then cancel the flow the same way (#771).
 *   4. Single-tool SSE alias: resolve the settings.artifactJobId pointer
 *      enqueueToolJob stamped, then run the queue scan under the server id;
 *      a removed queued job also settles the alias row terminally (#808).
 *   5. Waiting/delayed: remove from queue, mark DB row canceled.
 *   6. Active (in a worker): publish the jobId on the cancel channel;
 *      the worker's AbortSignal fires and it cleans up.
 *   7. AI feature bundle install: not a queue job, so it goes to the install
 *      queue in the API process that runs it (#4763).
 *   8. Terminal or absent: no-op, returns false.
 * - startCancelListener() subscribes to the cancel channel and fires
 *   registered AbortControllers.
 */

import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { logger } from "../lib/logger.js";
import { cancelSingleJobGuarded } from "../routes/progress.js";
import { batchAliasTarget } from "./batch-alias.js";
import { markBatchCanceled } from "./batch-progress.js";
import { sharedRedis, subscribeChannel, unsubscribeChannel } from "./connection.js";
import { getQueue } from "./queues.js";
import { bullPrefix, POOLS } from "./types.js";

// ── Per-worker cancel registry ──────────────────────────────────

const cancelables = new Map<string, AbortController>();

// A second controller per job that only a user cancel aborts. The job's own
// signal can't carry this alone: once the worker timeout has aborted that
// controller, a later cancel's abort() is a no-op and the reason stays
// "timeout" (#2092). The worker's streamed uploads after the handler take this
// signal, so a deadline that already fired can't discard a finished result
// while a user cancel still stops the upload (#2144).
const userCancels = new Map<string, AbortController>();

export function registerCancelable(jobId: string): AbortController {
  const ac = new AbortController();
  cancelables.set(jobId, ac);
  userCancels.set(jobId, new AbortController());
  return ac;
}

export function unregisterCancelable(jobId: string): void {
  cancelables.delete(jobId);
  userCancels.delete(jobId);
}

/** True once a user cancel reached this worker for the job, whatever else aborted it. */
export function wasUserCanceled(jobId: string): boolean {
  return userCancels.get(jobId)?.signal.aborted === true;
}

/**
 * The signal only a user cancel fires, for writes that must outlive the job
 * deadline. The job has to be registered: the worker takes this right after
 * registerCancelable, so a miss is a programming error, not a job state.
 */
export function userCancelSignal(jobId: string): AbortSignal {
  const ac = userCancels.get(jobId);
  if (!ac) throw new Error(`Job ${jobId} is not registered for cancellation`);
  return ac.signal;
}

// ── Finalize claim ──────────────────────────────────────────────

// Bounds a finalize key left behind by a worker that died holding it.
const FINALIZE_TTL_MS = 10 * 60_000;

const finalizeKey = (jobId: string) => `${bullPrefix()}:finalize:${jobId}`;

/**
 * Claim the job's finalize key for the worker right before its point of no
 * return (#2349). When a cancel already holds the key, aborts the job's
 * user-cancel controller so the worker's catch classifies the throw as a user
 * cancel even if the pub/sub message has not arrived yet.
 */
export async function claimFinalize(jobId: string): Promise<boolean> {
  const key = finalizeKey(jobId);
  const r = sharedRedis();
  const acquired = await r.set(key, "worker", "PX", FINALIZE_TTL_MS, "NX");
  if (acquired === "OK" || (await r.get(key)) === "worker") {
    return true;
  }
  userCancels.get(jobId)?.abort();
  return false;
}

/**
 * Delete a worker's finalize claim when an attempt fails, so a retry stays
 * cancelable (#2349). Leaves a cancel claim untouched.
 */
export async function releaseFinalize(jobId: string): Promise<void> {
  const key = finalizeKey(jobId);
  const r = sharedRedis();
  if ((await r.get(key)) === "worker") {
    await r.del(key);
  }
}

/**
 * Claim the job's finalize key for a cancel request before publishing on the
 * cancel channel (#2349). Returns false once a worker holds the key.
 */
async function claimCancel(jobId: string): Promise<boolean> {
  const key = finalizeKey(jobId);
  const r = sharedRedis();
  const acquired = await r.set(key, "cancel", "PX", FINALIZE_TTL_MS, "NX");
  return acquired === "OK" || (await r.get(key)) === "cancel";
}

// ── Pub/sub listener ────────────────────────────────────────────

const CANCEL_CHANNEL = () => `${bullPrefix()}:cancel`;

let cancelHandler: ((message: string) => void) | null = null;
let cancelChannelName: string | null = null;

export async function startCancelListener(): Promise<void> {
  if (cancelHandler) return;
  const channel = CANCEL_CHANNEL();
  const handler = (message: string) => {
    const ac = cancelables.get(message);
    if (ac) {
      userCancels.get(message)?.abort();
      ac.abort();
      cancelables.delete(message);
    }
  };
  await subscribeChannel(channel, handler);
  cancelHandler = handler;
  cancelChannelName = channel;
}

export async function stopCancelListener(): Promise<void> {
  if (cancelHandler && cancelChannelName) {
    const handler = cancelHandler;
    const channel = cancelChannelName;
    cancelHandler = null;
    cancelChannelName = null;
    await unsubscribeChannel(channel, handler);
  }
}

// ── Cancel request ──────────────────────────────────────────────

/** Cancel metadata the routes stamp into jobs.settings at enqueue time. */
interface CancelRowSettings {
  featureInstall?: string;
  flowChildCount?: number;
  stepCount?: number;
  clientJobId?: string;
  pipelineFlowId?: string;
  artifactJobId?: string;
}

function isTerminal(status: string): boolean {
  return status === "completed" || status === "failed" || status === "canceled";
}

/** Best-effort abort accelerant for active jobs; the cooperative flag is the
 * durable mechanism, so one failed publish must not 500 a cancel that
 * already committed. */
async function publishCancel(id: string): Promise<void> {
  await sharedRedis()
    .publish(CANCEL_CHANNEL(), id)
    .catch((err) => {
      logger.warn({ err, jobId: id }, "cancel publish failed");
    });
}

/**
 * Attempt to cancel a job.
 *
 * Returns true if the job was removed (waiting/delayed), a cancel signal
 * was published (active), or a cooperative flag was committed (batch and
 * pipeline runs). Returns false if the job is already terminal or not
 * found in any queue.
 */
export async function requestCancel(jobId: string): Promise<boolean> {
  // Batch and pipeline parents never match the single-job states below:
  // they sit in waiting-children while their children run, so a cancel
  // against the parent id used to cancel nothing (#767, #771). Cancel them
  // cooperatively instead: flag the run (steps and children consult the
  // flag before doing any work), abort active jobs over the cancel channel,
  // and let the finalize commit the canceled terminal state. Keyed off the
  // DB row, not the queue job, so a cancel landing between the row insert
  // and the flow enqueue still takes effect.
  const [row] = await db
    .select({
      type: schema.jobs.type,
      toolId: schema.jobs.toolId,
      status: schema.jobs.status,
      settings: schema.jobs.settings,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId));
  if (row && (row.settings as CancelRowSettings | null)?.featureInstall) {
    if (isTerminal(row.status)) return false;
    // Imported on demand: the install queue lives in the API process, and
    // worker-only processes never need it loaded.
    const { cancelFeatureInstall } = await import("../lib/feature-install.js");
    return (await cancelFeatureInstall(jobId)).canceled;
  }
  // A batch started with a clientJobId runs under a server id; the client
  // cancels by its own id, which lands on the alias row.
  const aliasTarget = row ? batchAliasTarget(row) : null;
  if (aliasTarget) return aliasTarget === jobId ? false : requestCancel(aliasTarget);
  if (row?.type === "batch") {
    // Custom batch sub-routes (pdf-to-image, svg-to-raster) process inline
    // and only publish progress frames; their rows are implicit inserts with
    // no settings and nothing reads the flag. Claiming canceled: true for
    // them would be a lie. Real batch parents write settings (with
    // flowChildCount) at insert time, before the enqueue window.
    if (!row.settings) return false;
    if (isTerminal(row.status)) return false;
    await markBatchCanceled(jobId);
    const settings = row.settings as CancelRowSettings;
    const flowChildCount = settings.flowChildCount ?? 0;
    if (row.toolId === "pipeline-batch") {
      // Pipeline-batch children are per-file pipeline finalizes, which never
      // register as cancelables; the abortable jobs are their steps (#771).
      const stepCount = settings.stepCount ?? 0;
      for (let i = 0; i < flowChildCount; i++) {
        for (let j = 0; j < stepCount; j++) {
          await publishCancel(`${jobId}-f${i}-s${j}`);
        }
      }
    } else {
      for (let i = 0; i < flowChildCount; i++) {
        await publishCancel(`${jobId}-f${i}`);
      }
    }
    return true;
  }

  // Single-run pipeline flow row (#771). The cooperative flag must be keyed
  // by the id the steps carry in data.clientJobId (the client-facing id,
  // stamped into settings at enqueue); rows from before the stamp existed
  // can only be no-alias runs, where that id is the flow id itself.
  if (row?.type === "pipeline") {
    if (isTerminal(row.status)) return false;
    const settings = (row.settings ?? {}) as CancelRowSettings;
    await markBatchCanceled(settings.clientJobId ?? jobId);
    const stepCount = settings.stepCount ?? 0;
    for (let j = 0; j < stepCount; j++) {
      await publishCancel(`${jobId}-s${j}`);
    }
    return true;
  }

  // Pipeline SSE alias (#771): the row the client-facing id lands on. The
  // route stamps settings.pipelineFlowId at insert, before the flow rows
  // exist, so a cancel in that window still commits the flag (the alias id
  // is exactly the scope key the steps will consult). Plain single rows
  // have no pointer and fall through to the queue scan unchanged.
  if (row?.type === "single") {
    const settings = (row.settings ?? {}) as CancelRowSettings;
    if (settings.pipelineFlowId) {
      if (isTerminal(row.status)) return false;
      const [flowRow] = await db
        .select({ status: schema.jobs.status, settings: schema.jobs.settings })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, settings.pipelineFlowId));

      // The run is over but the alias never settled: the finalize's dual
      // write can fault (#888), and flag-and-publish would answer true
      // every time while converging nothing. The flow row is
      // authoritative: heal the alias over a canceled flow so replay
      // stops showing a live run; a completed or failed flow refuses,
      // since healing it as canceled would lie about a finished run.
      if (flowRow && isTerminal(flowRow.status)) {
        if (flowRow.status === "canceled") {
          await cancelSingleJobGuarded({
            jobId,
            expectedPipelineFlowId: settings.pipelineFlowId,
          });
          return true;
        }
        return false;
      }

      await markBatchCanceled(jobId);
      const stepCount = ((flowRow?.settings ?? {}) as CancelRowSettings).stepCount ?? 0;
      for (let j = 0; j < stepCount; j++) {
        await publishCancel(`${settings.pipelineFlowId}-s${j}`);
      }
      return true;
    }

    // Single-tool SSE alias (#808): the client-facing id a tool route
    // enqueued under a server-generated uuid. Follow the pointer into the
    // queue scan; the artifact side of the scan refuses terminal runs, so
    // the alias row's own status never gates resolution. A removed queued
    // job never reaches a worker, so nothing else would ever emit a frame
    // for it: the alias row gets the same terminal write and announcement
    // (#766's lesson: a reconnecting client replays from this row, and a
    // nonterminal alias replays a live run that will never finish). An
    // active job's worker settles both rows itself. Every settle carries
    // the pointer it resolved, so one landing after a new run re-pointed
    // the channel no-ops instead of killing that run (#886).
    if (settings.artifactJobId) {
      const expectedArtifactJobId = settings.artifactJobId;
      const outcome = await cancelQueueJob(expectedArtifactJobId);
      if (outcome === "removed") {
        await cancelSingleJobGuarded({ jobId, expectedArtifactJobId });
        return true;
      }
      if (outcome === "signaled") return true;
      if (outcome === "refused") return false;

      // Nothing in any queue. Three live cases, told apart by the
      // artifact row, which is authoritative:
      //   - canceled: a prior cancel removed the job but died before the
      //     alias settled. Heal the alias so retries converge instead of
      //     answering false forever.
      //   - absent or still queued: the run has not reached the queue
      //     (#886): the factory stamped the pointer before validation, or
      //     the enqueue is between its row insert and the queue add.
      //     Settle the alias durably; the worker's gate refuses the run
      //     however it later materializes, with no TTL to outlive. The
      //     publish is a belt for the sliver where a worker picked the
      //     job up between the queue scan and the artifact read.
      //   - anything else (completed, failed, processing): the run is
      //     genuinely over or actively finishing; refuse.
      if (!isTerminal(row.status)) {
        const [artifact] = await db
          .select({ status: schema.jobs.status })
          .from(schema.jobs)
          .where(eq(schema.jobs.id, expectedArtifactJobId));
        if (artifact?.status === "canceled") {
          await cancelSingleJobGuarded({ jobId, expectedArtifactJobId });
          return true;
        }
        if (!artifact || artifact.status === "queued") {
          if (artifact) {
            // Conditional, so a job that went active in this instant is
            // not clobbered; the publish below reaches its worker instead.
            await db
              .update(schema.jobs)
              .set({ status: "canceled", completedAt: new Date() })
              .where(
                and(eq(schema.jobs.id, expectedArtifactJobId), eq(schema.jobs.status, "queued")),
              );
          }
          await cancelSingleJobGuarded({ jobId, expectedArtifactJobId });
          await publishCancel(expectedArtifactJobId);
          return true;
        }
      }
      return false;
    }
  }

  const outcome = await cancelQueueJob(jobId);

  // Reverse alias settle (#885): removing a queued job by its server id
  // leaves any SSE alias pointing at it nonterminal, and nothing else will
  // ever settle it (no worker runs a removed job; active cancels
  // dual-write through the worker instead). Tool artifact rows carry no
  // reverse pointer (their settings are the tool's own, possibly
  // redacted), so resolve by the pointer itself, scoped to type "single"
  // so a pipeline flow row's clientJobId shape can never match. Cancels
  // are rare enough that the jsonb scan needs no index. The settle's own
  // pointer condition keeps a channel a newer run re-pointed untouched,
  // and the alias owner is the artifact owner by construction (the upsert
  // claims only ownerless or same-owner rows), so the route's
  // authorization already covered this row.
  if (outcome === "removed") {
    // Best-effort as a whole, lookup included: the cancel itself already
    // committed (job removed, server row canceled), so a fault anywhere
    // here must not 500 it. A later alias-side cancel converges the row
    // through the heal branch, which reads the canceled artifact this
    // cancel wrote.
    try {
      const aliases = await db
        .select({ id: schema.jobs.id })
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.type, "single"),
            sql`${schema.jobs.settings}->>'artifactJobId' = ${jobId}`,
          ),
        );
      for (const alias of aliases) {
        await cancelSingleJobGuarded({ jobId: alias.id, expectedArtifactJobId: jobId });
      }
    } catch (err) {
      logger.warn({ err, jobId }, "reverse alias settle failed");
    }
  }
  return outcome === "removed" || outcome === "signaled";
}

/**
 * Scan the pools for a queue job under `jobId` and cancel it: remove it
 * when waiting/delayed (marking its DB row canceled), signal the worker
 * when active. Returns "refused" when the job is terminal or already
 * finalizing, or false when it is in no queue.
 */
async function cancelQueueJob(jobId: string): Promise<"removed" | "signaled" | "refused" | false> {
  for (const pool of POOLS) {
    const queue = getQueue(pool);
    const job = await queue.getJob(jobId);
    if (!job) continue;

    const state = await job.getState();

    // Waiting or delayed: remove from queue and mark DB row
    if (state === "waiting" || state === "delayed") {
      try {
        await job.remove();
      } catch (err) {
        // Lost the race (#889): a worker took the lock between getState
        // and remove, so the job is active now; signal its worker instead
        // of letting the throw 500 the cancel. BullMQ has no typed error
        // here, so match its message (bullmq 5.80.9, Job.remove; a unit
        // tripwire pins the wording against upgrades) and let anything
        // else (Redis down) propagate loudly. The worker's abort path
        // owns the terminal write for active jobs, so no row update here.
        const message = err instanceof Error ? err.message : String(err);
        if (!/locked by another worker/.test(message)) throw err;
        if (!(await claimCancel(jobId))) return "refused";
        await sharedRedis().publish(CANCEL_CHANNEL(), jobId);
        return "signaled";
      }
      await db
        .update(schema.jobs)
        .set({ status: "canceled", completedAt: new Date() })
        .where(eq(schema.jobs.id, jobId));
      return "removed";
    }

    // Active: publish cancel signal for the worker
    if (state === "active") {
      if (!(await claimCancel(jobId))) return "refused";
      await sharedRedis().publish(CANCEL_CHANNEL(), jobId);
      return "signaled";
    }

    // Terminal (completed, failed): no-op
    return "refused";
  }

  // Not found in any pool
  return false;
}
