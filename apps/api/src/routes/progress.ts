/**
 * SSE endpoint for real-time job progress tracking.
 *
 * GET /api/v1/jobs/:jobId/progress
 *
 * Sends Server-Sent Events with progress data until the job finishes.
 *
 * Progress events are published to Redis pub/sub for cross-process
 * delivery and also persisted to the `jobs` table for durability.
 * Terminal events are cached in a Redis key (10-min TTL) so that
 * SSE reconnects can replay the final frame without polling the DB.
 */
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db, schema } from "../db/index.js";
import { batchAliasTarget } from "../jobs/batch-alias.js";
import { createRedisSubscriberConnection, sharedRedis } from "../jobs/connection.js";
import { queuePositionFor } from "../jobs/queues.js";
import { bullPrefix, isPool, type Pool } from "../jobs/types.js";
import { getSecurityHeaders } from "../lib/csp.js";
import { logger } from "../lib/logger.js";
import { hasEffectivePermission } from "../permissions.js";
import { type AuthUser, requireAuth } from "../plugins/auth.js";

// ── Exported interfaces (unchanged) ────────────────────────────

export interface JobProgress {
  jobId: string;
  type?: "batch";
  status: "processing" | "completed" | "failed";
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  /** Names of files that failed, with error messages. */
  errors: Array<{ filename: string; error: string }>;
  /**
   * Failed frames only: the shared fault the whole batch failed on, such as
   * ENGINE_UNAVAILABLE, so a client reads the same reason the HTTP reply gives
   * (#2178). Absent when the failure had no single cause.
   */
  code?: string;
  /**
   * Operator hint that goes with `code` ("Check QPDF_PATH ..."). The blank-name
   * `errors` entry already reads "<message>: <hint>", so a client shows that
   * entry or the hint beside the message, not both.
   */
  details?: string;
  /** Current file being processed (if any). */
  currentFile?: string;
  /**
   * Terminal frames only: the durable batch result (downloadUrl, fileResults,
   * ...) so a client that lost its HTTP response can settle from SSE alone
   * (#750). Absent on nonterminal frames.
   */
  result?: Record<string, unknown>;
}

export interface PersistedJobProgress {
  percent: number;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  result?: Record<string, unknown>;
}

export interface SingleFileProgress {
  jobId: string;
  type: "single";
  phase: "processing" | "complete" | "failed";
  stage?: string;
  percent: number;
  /**
   * Bytes transferred so far, with the expected total, on a download frame.
   * A client estimates the time left from their rate; both are absent on
   * frames whose percent is a stage marker (#1050).
   */
  bytes?: number;
  total?: number;
  error?: string;
  /** Machine-readable reason for a failed frame, such as ENGINE_UNAVAILABLE. */
  code?: string;
  /** Operator hint that goes with `code` ("Check QPDF_PATH ..."). */
  details?: string;
  /** HTTP status for rejected input, which a route waiting on the job answers (#1742). */
  httpStatus?: number;
  /**
   * True while the job is still waiting for a worker slot. The replay carries
   * it so a client shows a queued state instead of a stalled 0% (#4470).
   */
  queued?: boolean;
  /**
   * 1-based place in the pool's waiting list, when the queue could place the
   * job. Absent when it is queued but the position is unknown.
   */
  queuePosition?: number;
  result?: Record<string, unknown>;
}

export interface PersistedSingleFileProgress {
  percent: number;
  stage?: string;
  result?: Record<string, unknown>;
}

interface SingleFileReplayRow {
  jobId: string;
  status: string;
  progress: unknown;
  error: unknown;
}

type BatchReplayRow = SingleFileReplayRow;

const MISSING_DURABLE_RESULT_ERROR = "Completed result is no longer available. Run the job again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function buildPersistedSingleFileProgress(
  progress: Omit<SingleFileProgress, "type">,
): PersistedSingleFileProgress {
  return {
    percent: progress.percent,
    ...(progress.stage ? { stage: progress.stage } : {}),
    ...(progress.result ? { result: progress.result } : {}),
  };
}

/** Reconstruct the terminal frame after Redis's short-lived replay key expires. */
export function buildSingleFileReplayEvent(row: SingleFileReplayRow): SingleFileProgress {
  const progress = isRecord(row.progress) ? row.progress : {};
  const storedPercent = progress.percent;
  const percent =
    typeof storedPercent === "number" && Number.isFinite(storedPercent) ? storedPercent : 0;

  if (row.status === "completed") {
    const result = isRecord(progress.result) ? progress.result : undefined;
    if (!result) {
      return {
        jobId: row.jobId,
        type: "single",
        phase: "failed",
        percent: 100,
        error: MISSING_DURABLE_RESULT_ERROR,
      };
    }
    const stage = typeof progress.stage === "string" ? progress.stage : undefined;
    return {
      jobId: row.jobId,
      type: "single",
      phase: "complete",
      percent: 100,
      ...(stage ? { stage } : {}),
      result,
    };
  }

  const storedMessage =
    isRecord(row.error) && typeof row.error.message === "string" && row.error.message.trim()
      ? row.error.message
      : "";
  const error = storedMessage || (row.status === "canceled" ? "Canceled" : "");
  const storedCode =
    isRecord(row.error) && typeof row.error.code === "string" ? row.error.code : "";
  const code = storedCode || (row.status === "canceled" ? "CANCELED" : "");
  const details =
    isRecord(row.error) && typeof row.error.details === "string" ? row.error.details : "";
  return {
    jobId: row.jobId,
    type: "single",
    phase: "failed",
    percent,
    ...(error && { error }),
    ...(code && { code }),
    ...(details && { details }),
  };
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Compute the durable jsonb for a batch parent row. Counts (not just a
 * percent) persist so a reconnecting client can be shown real batch progress,
 * and terminal frames keep their result for replay after the Redis terminal
 * key expires (#750). */
export function buildPersistedJobProgress(progress: JobProgress): PersistedJobProgress {
  return {
    percent:
      progress.totalFiles > 0
        ? Math.round((progress.completedFiles / progress.totalFiles) * 100)
        : 0,
    totalFiles: progress.totalFiles,
    completedFiles: progress.completedFiles,
    failedFiles: progress.failedFiles,
    ...(progress.result ? { result: progress.result } : {}),
  };
}

function storedBatchErrors(error: unknown): Array<{ filename: string; error: string }> {
  if (!isRecord(error) || !Array.isArray(error.details)) return [];
  const out: Array<{ filename: string; error: string }> = [];
  for (const entry of error.details) {
    if (isRecord(entry) && typeof entry.filename === "string" && typeof entry.error === "string") {
      out.push({ filename: entry.filename, error: entry.error });
    }
  }
  return out;
}

/** Reconstruct a batch frame from the parent jobs row: nonterminal for live
 * rows (proof the batch exists, mirroring the single-file replay of #722),
 * terminal with the durable result otherwise. */
export function buildBatchReplayEvent(row: BatchReplayRow): JobProgress & { type: "batch" } {
  const progress = isRecord(row.progress) ? row.progress : {};
  const counts = {
    totalFiles: asCount(progress.totalFiles),
    completedFiles: asCount(progress.completedFiles),
    failedFiles: asCount(progress.failedFiles),
  };
  const base = { jobId: row.jobId, type: "batch" as const, ...counts };

  if (row.status === "queued" || row.status === "processing") {
    return { ...base, status: "processing", errors: [] };
  }

  const result = isRecord(progress.result) ? progress.result : undefined;
  // Contract (#767, #4395): a canceled batch that packaged its finished files
  // before stopping replays as completed-with-result so the partial ZIP stays
  // reachable after the Redis terminal key expires. GET /api/v1/jobs/:jobId
  // reports the same row as "canceled"; the stream keeps "completed" so
  // existing clients settle on the partial download. Do not align the two
  // without a client migration: this disagreement is deliberate, and
  // tests/integration/platform/progress-transport.test.ts pins both surfaces.
  // A resultless canceled row is a full cancellation and takes the failed
  // shape below; only a resultless completed row is a lost result.
  if (result && (row.status === "completed" || row.status === "canceled")) {
    return { ...base, status: "completed", errors: storedBatchErrors(row.error), result };
  }
  if (row.status === "completed") {
    return {
      ...base,
      status: "failed",
      errors: [{ filename: "", error: MISSING_DURABLE_RESULT_ERROR }],
    };
  }

  const errors = storedBatchErrors(row.error);
  if (errors.length === 0) {
    const message =
      isRecord(row.error) && typeof row.error.message === "string" && row.error.message.trim()
        ? row.error.message
        : row.status === "canceled"
          ? "Canceled"
          : "";
    if (message) {
      errors.push({ filename: "", error: message });
    }
  }
  // A shared fault's reason and hint (#2178), as the live frame carried them.
  const code = isRecord(row.error) && typeof row.error.code === "string" ? row.error.code : "";
  const hint = isRecord(row.error) && typeof row.error.hint === "string" ? row.error.hint : "";
  return {
    ...base,
    status: "failed",
    errors,
    ...(code && { code }),
    ...(hint && { details: hint }),
  };
}

// ── Redis channels / keys ──────────────────────────────────────

const progressChannel = () => `${bullPrefix()}:progress`;
const terminalKey = (jobId: string) => `${bullPrefix()}:terminal:${jobId}`;
const TERMINAL_TTL_S = 600;

// ── DB persistence helpers ─────────────────────────────────────

/**
 * Per-job serialization queues. Fire-and-forget persist calls for the same
 * jobId must run sequentially so that the final "completed" write is never
 * overwritten by a late-arriving "processing" write.
 */
const persistQueues = new Map<string, Promise<void>>();

function enqueuePersist(jobId: string, fn: () => Promise<void>): Promise<void> {
  const prev = persistQueues.get(jobId) ?? Promise.resolve();
  const next = prev.then(fn, fn); // run even if prior rejected
  persistQueues.set(jobId, next);
  // Clean up the map entry once the queue drains
  const cleanup = () => {
    if (persistQueues.get(jobId) === next) persistQueues.delete(jobId);
  };
  void next.then(cleanup, cleanup);
  return next;
}

async function persistJobProgress(progress: JobProgress): Promise<void> {
  const progressJsonb = buildPersistedJobProgress(progress);
  const isTerminalFrame = progress.status === "completed" || progress.status === "failed";
  const [existing] = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, progress.jobId));

  if (existing) {
    await db
      .update(schema.jobs)
      .set({
        status: progress.status,
        progress: progressJsonb,
        error:
          progress.errors.length > 0
            ? { message: `${progress.errors.length} file(s) failed`, details: progress.errors }
            : null,
        completedAt: isTerminalFrame ? new Date() : null,
      })
      // Same resurrect guard as the single-file persist: child outcomes are
      // published fire and forget, so a late nonterminal frame must not
      // overwrite the terminal state the finalize already committed.
      .where(
        isTerminalFrame
          ? eq(schema.jobs.id, progress.jobId)
          : and(
              eq(schema.jobs.id, progress.jobId),
              notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
            ),
      );
  } else {
    await db.insert(schema.jobs).values({
      id: progress.jobId,
      type: "batch",
      status: progress.status,
      progress: progressJsonb,
      inputRefs: [],
      error:
        progress.errors.length > 0
          ? { message: `${progress.errors.length} file(s) failed`, details: progress.errors }
          : null,
    });
  }
}

/**
 * The persisted form of a failed frame's error. The terminal frame is written
 * after the worker's own failure write, so it has to carry the code and
 * details too or it overwrites them with a bare message (#1403).
 */
function singleFileErrorRow(progress: Omit<SingleFileProgress, "type">): {
  message: string;
  code?: string;
  details?: string;
  httpStatus?: number;
} {
  return {
    message: progress.error ?? "",
    ...(progress.code && { code: progress.code }),
    ...(progress.details && { details: progress.details }),
    ...(progress.httpStatus !== undefined && { httpStatus: progress.httpStatus }),
  };
}

export type SingleFileProgressInput = Omit<SingleFileProgress, "type"> & {
  /**
   * When set, the durable write requires the row's settings.artifactJobId to
   * still equal this job id (#3408). If a newer single-tool run re-pointed the
   * clientJobId alias row in the meantime, the stale run's write and
   * announcement are skipped so the live run's channel is left untouched.
   */
  expectedArtifactJobId?: string;
  /**
   * When set, the durable write requires the row's settings.pipelineFlowId to
   * still equal this flow id (#2741). If a newer pipeline run re-pointed the
   * clientJobId alias row in the meantime, the stale run's write and
   * announcement are skipped so the live run's channel is left untouched.
   */
  expectedPipelineFlowId?: string;
};

async function persistSingleFileProgress(
  progress: SingleFileProgressInput,
  executor: Pick<typeof db, "select" | "insert" | "update"> = db,
): Promise<boolean> {
  const status =
    progress.phase === "complete"
      ? "completed"
      : progress.phase === "failed"
        ? "failed"
        : "processing";
  const progressJsonb = buildPersistedSingleFileProgress(progress);
  const hasExpectedPointer = Boolean(
    progress.expectedArtifactJobId || progress.expectedPipelineFlowId,
  );
  const [existing] = await executor
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, progress.jobId));

  if (existing) {
    const isTerminalFrame = status === "completed" || status === "failed";
    const res = await executor
      .update(schema.jobs)
      .set({
        status,
        progress: progressJsonb,
        error: progress.error ? singleFileErrorRow(progress) : null,
        completedAt: isTerminalFrame ? new Date() : null,
      })
      // Progress is published fire and forget, so a nonterminal frame can still
      // be in flight when the job finishes, is cancelled or fails. Without this
      // guard a late frame resurrects the row: status back to processing,
      // completedAt and error wiped, and nothing ever revisits it. The worker's
      // cancel and failure writes go straight to the DB instead of through the
      // per-job persist queue, so they cannot rely on ordering the way the
      // completion path does.
      .where(
        and(
          eq(schema.jobs.id, progress.jobId),
          isTerminalFrame
            ? undefined
            : notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
          progress.expectedArtifactJobId
            ? sql`${schema.jobs.settings}->>'artifactJobId' = ${progress.expectedArtifactJobId}`
            : undefined,
          progress.expectedPipelineFlowId
            ? sql`${schema.jobs.settings}->>'pipelineFlowId' = ${progress.expectedPipelineFlowId}`
            : undefined,
        ),
      );
    return hasExpectedPointer
      ? ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0
      : true;
  }
  if (hasExpectedPointer) {
    return false;
  }
  await executor.insert(schema.jobs).values({
    id: progress.jobId,
    type: "single",
    status,
    progress: progressJsonb,
    inputRefs: [],
    error: progress.error ? singleFileErrorRow(progress) : null,
  });
  return true;
}

async function persistDurable(
  payload:
    | (JobProgress & { type: "batch" })
    | (SingleFileProgress & {
        expectedArtifactJobId?: string;
        expectedPipelineFlowId?: string;
      }),
): Promise<boolean> {
  if (payload.type === "single") {
    const { type: _, ...rest } = payload;
    return persistSingleFileProgress(rest);
  }
  await persistJobProgress(payload);
  return true;
}

// ── Publish (Redis pub/sub + terminal cache + durable persist) ──

function isTerminalPayload(
  payload: (JobProgress & { type: "batch" }) | SingleFileProgress,
): boolean {
  return payload.type === "single"
    ? payload.phase === "complete" || payload.phase === "failed"
    : payload.status === "completed" || payload.status === "failed";
}

/** Delete cached terminal replay frames so SSE reconnects consult the durable DB row. */
export async function clearTerminalReplayKey(...jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;
  await sharedRedis().del(...jobIds.map(terminalKey));
}

function announce(payload: (JobProgress & { type: "batch" }) | SingleFileProgress): void {
  const json = JSON.stringify(payload);
  const isTerminal = isTerminalPayload(payload);

  // Terminal events write the replay cache BEFORE publishing, so a client
  // connecting right after the live event always finds the terminal key.
  // A dropped TERMINAL announcement is the one failure a waiting client may
  // never recover from on its own, so it must at least reach the logs;
  // nonterminal drops stay quiet (they would spam every frame of an outage).
  const publishPromise = isTerminal
    ? sharedRedis()
        .setex(terminalKey(payload.jobId), TERMINAL_TTL_S, json)
        .catch((err) => {
          logger.error({ err, jobId: payload.jobId }, "terminal replay key write failed");
        })
        .then(() => sharedRedis().publish(progressChannel(), json))
    : sharedRedis().publish(progressChannel(), json);
  void Promise.resolve(publishPromise).catch((err) => {
    if (isTerminal) logger.error({ err, jobId: payload.jobId }, "terminal progress publish failed");
  });
}

function publish(
  payload:
    | (JobProgress & { type: "batch" })
    | (SingleFileProgress & {
        expectedArtifactJobId?: string;
        expectedPipelineFlowId?: string;
      }),
): Promise<void> {
  const isTerminal = isTerminalPayload(payload);
  const wirePayload: (JobProgress & { type: "batch" }) | SingleFileProgress =
    payload.type === "single"
      ? (({ expectedArtifactJobId: _a, expectedPipelineFlowId: _p, ...rest }) => rest)(payload)
      : payload;
  const guardBeforeAnnounce =
    isTerminal ||
    Boolean(
      payload.type === "single" &&
        (payload.expectedArtifactJobId || payload.expectedPipelineFlowId),
    );
  if (!guardBeforeAnnounce) {
    announce(wirePayload);
  }

  let applied = false;
  const persisted = enqueuePersist(payload.jobId, async () => {
    applied = await persistDurable(payload);
  });
  const durable = guardBeforeAnnounce
    ? persisted.then(() => {
        if (applied) announce(wirePayload);
      })
    : persisted;
  // Nonterminal producers intentionally ignore best-effort persistence. Attach
  // a rejection observer so those calls never become unhandled; terminal
  // producers can still await the original promise and fail closed.
  void durable.catch(() => {});
  return durable;
}

// ── Public API (unchanged signatures) ──────────────────────────

/**
 * Create or update progress for a batch job. Resolves after the durable DB
 * write settles and rejects if it failed, so a route that owns the row can
 * await its terminal frame (#1688); nonterminal callers can ignore it.
 */
export function updateJobProgress(progress: JobProgress): Promise<void> {
  const event = { ...progress, type: "batch" } as JobProgress & { type: "batch" };
  return publish(event);
}

/** Publish progress and resolve after its best-effort durable DB write settles. */
export function updateSingleFileProgress(progress: SingleFileProgressInput): Promise<void> {
  const event = { ...progress, type: "single" as const };
  return publish(event);
}

type ProgressTransaction = Pick<typeof db, "select" | "insert" | "update">;

/**
 * Atomically commit an authoritative job mutation and its client-facing replay
 * row before announcing terminal success. The per-job queue also waits for all
 * earlier nonterminal writes, so late progress cannot overwrite completion.
 */
export async function updateSingleFileProgressAtomically(
  progress: SingleFileProgressInput,
  mutateAuthoritative: (tx: ProgressTransaction) => Promise<void>,
): Promise<void> {
  const { expectedArtifactJobId, expectedPipelineFlowId, ...frameFields } = progress;
  const event: SingleFileProgress = { ...frameFields, type: "single" };
  let applied = false;
  await enqueuePersist(progress.jobId, () =>
    db.transaction(async (tx) => {
      const executor = tx as unknown as ProgressTransaction;
      await mutateAuthoritative(executor);
      applied = await persistSingleFileProgress(
        {
          ...frameFields,
          ...(expectedArtifactJobId && { expectedArtifactJobId }),
          ...(expectedPipelineFlowId && { expectedPipelineFlowId }),
        },
        executor,
      );
    }),
  );
  if (applied) announce(event);
}

export interface CompleteBatchJobArgs {
  jobId: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  errors: Array<{ filename: string; error: string }>;
  outputRefs: string[];
  bytesOut: number;
  result: Record<string, unknown>;
}

/**
 * Commit the authoritative batch completion (row status, outputRefs, durable
 * progress with the result) and only then announce the terminal frame, so a
 * replay can never observe the frame without the durable state behind it.
 * Runs through the per-job persist queue: earlier fire-and-forget child
 * frames land first and cannot overwrite this write afterwards.
 *
 * Guarded since #767: with real batch cancel, cancelBatchJob commits
 * "canceled" from the same finalize, so nothing may overwrite an existing
 * terminal state (the remaining writer conflict is a stall-evicted zombie
 * finalize double-writing). A call that lost the transition announces
 * nothing, so a duplicate frame can never contradict the committed outcome.
 */
export async function completeBatchJob(args: CompleteBatchJobArgs): Promise<void> {
  const frame: JobProgress & { type: "batch" } = {
    jobId: args.jobId,
    type: "batch",
    status: "completed",
    totalFiles: args.totalFiles,
    completedFiles: args.completedFiles,
    failedFiles: args.failedFiles,
    errors: args.errors,
    result: args.result,
  };
  let applied = false;
  await enqueuePersist(args.jobId, async () => {
    const res = await db
      .update(schema.jobs)
      .set({
        status: "completed",
        completedAt: new Date(),
        outputRefs: args.outputRefs,
        bytesOut: args.bytesOut,
        progress: buildPersistedJobProgress(frame),
        error:
          args.errors.length > 0
            ? { message: `${args.errors.length} file(s) failed`, details: args.errors }
            : null,
      })
      .where(
        and(
          eq(schema.jobs.id, args.jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
        ),
      );
    applied = ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0;
  });
  if (applied) announce(frame);
}

export interface CancelBatchJobArgs {
  jobId: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  errors: Array<{ filename: string; error: string }>;
  outputRefs?: string[];
  bytesOut?: number;
  result?: Record<string, unknown>;
}

/**
 * Terminal batch cancellation (#767). The authoritative row becomes
 * "canceled" either way; the announced frame reuses the existing wire
 * vocabulary so clients need no new terminal type: completed-with-result
 * when finished files were packaged (the client settles on the partial ZIP),
 * failed with a leading blank-name "Canceled" entry when nothing survived.
 * The completed frame beside the canceled row is the #4395 contract: the jobs
 * endpoint reports "canceled" while this stream reports "completed".
 * Guarded like failBatchJob: never downgrades a committed terminal state and
 * announces only a transition it owned.
 */
export async function cancelBatchJob(args: CancelBatchJobArgs): Promise<void> {
  const base = {
    jobId: args.jobId,
    type: "batch" as const,
    totalFiles: args.totalFiles,
    completedFiles: args.completedFiles,
    failedFiles: args.failedFiles,
    errors: args.errors,
  };
  const frame: JobProgress & { type: "batch" } = args.result
    ? { ...base, status: "completed", result: args.result }
    : { ...base, status: "failed" };
  let applied = false;
  await enqueuePersist(args.jobId, async () => {
    const res = await db
      .update(schema.jobs)
      .set({
        status: "canceled",
        completedAt: new Date(),
        ...(args.outputRefs ? { outputRefs: args.outputRefs } : {}),
        ...(args.bytesOut !== undefined ? { bytesOut: args.bytesOut } : {}),
        progress: buildPersistedJobProgress(frame),
        error: { message: "Canceled", details: args.errors },
      })
      .where(
        and(
          eq(schema.jobs.id, args.jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
        ),
      );
    applied = ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0;
  });
  if (applied) announce(frame);
}

export interface FailBatchJobArgs {
  jobId: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  errors: Array<{ filename: string; error: string }>;
  message: string;
  /** The failing SafeError's code, when there was one, so the batch route
   * can answer a capacity failure with the same 503 and code its own
   * ingress checks use (#1161). */
  code?: string;
  /** The operator hint that goes with `code` ("Check QPDF_PATH ..."). It rides
   * on the terminal frame and its replay beside `code` (#2178). */
  details?: string;
}

/**
 * Terminal batch failure. Guarded so a late safety-net call (the worker's
 * failed handler) can never downgrade an already-committed completion; the
 * frame is only announced when this call actually owned the transition.
 * Returns whether the guarded update matched a live row (#1555).
 */
export async function failBatchJob(args: FailBatchJobArgs): Promise<boolean> {
  const frame: JobProgress & { type: "batch" } = {
    jobId: args.jobId,
    type: "batch",
    status: "failed",
    totalFiles: args.totalFiles,
    completedFiles: args.completedFiles,
    failedFiles: args.failedFiles,
    errors: args.errors,
    ...(args.code && { code: args.code }),
    ...(args.details && { details: args.details }),
  };
  let applied = false;
  await enqueuePersist(args.jobId, async () => {
    const res = await db
      .update(schema.jobs)
      .set({
        status: "failed",
        completedAt: new Date(),
        progress: buildPersistedJobProgress(frame),
        error: {
          message: args.message,
          ...(args.code ? { code: args.code } : {}),
          // `details` on this column is the per-file errors, so the hint has its own key.
          ...(args.details ? { hint: args.details } : {}),
          ...(args.errors.length > 0 ? { details: args.errors } : {}),
        },
      })
      .where(
        and(
          eq(schema.jobs.id, args.jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
        ),
      );
    applied = ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0;
  });
  if (applied) announce(frame);
  return applied;
}

export interface FailSingleJobArgs {
  jobId: string;
  message: string;
  code?: string;
  details?: string;
  httpStatus?: number;
  expectedArtifactJobId?: string;
  expectedPipelineFlowId?: string;
}

/**
 * Terminal single-run failure with failBatchJob's guarantees (#766): the
 * guarded write never downgrades a committed completion, and the frame is
 * announced only when this call owned the transition. Used by the worker's
 * pipeline-finalize safety net, where the SSE channel id (clientJobId) and
 * the authoritative flow row can differ; call it per row id.
 */
export async function failSingleJobGuarded(args: FailSingleJobArgs): Promise<void> {
  const frame: SingleFileProgress = {
    jobId: args.jobId,
    type: "single",
    phase: "failed",
    percent: 0,
    error: args.message,
    ...(args.code && { code: args.code }),
    ...(args.details && { details: args.details }),
    ...(args.httpStatus !== undefined && { httpStatus: args.httpStatus }),
  };
  let applied = false;
  await enqueuePersist(args.jobId, async () => {
    const res = await db
      .update(schema.jobs)
      .set({
        status: "failed",
        completedAt: new Date(),
        progress: { percent: 0 },
        error: singleFileErrorRow(frame),
      })
      .where(
        and(
          eq(schema.jobs.id, args.jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
          args.expectedArtifactJobId
            ? sql`${schema.jobs.settings}->>'artifactJobId' = ${args.expectedArtifactJobId}`
            : undefined,
          args.expectedPipelineFlowId
            ? sql`${schema.jobs.settings}->>'pipelineFlowId' = ${args.expectedPipelineFlowId}`
            : undefined,
        ),
      );
    applied = ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0;
  });
  if (applied) announce(frame);
}

export interface CancelSingleJobArgs {
  jobId: string;
  /**
   * When set, the guarded write additionally requires the row's
   * settings.artifactJobId to still equal this id. A single-tool cancel
   * resolves the pointer before it settles; if a new run re-pointed the
   * channel in between, the row belongs to a run the user never canceled
   * and must be left alone (#886).
   */
  expectedArtifactJobId?: string;
  /**
   * When set, the guarded write additionally requires the row's
   * settings.pipelineFlowId to still equal this id (#2741).
   */
  expectedPipelineFlowId?: string;
}

/**
 * Terminal single-run cancellation (#771), failSingleJobGuarded's sibling.
 * The authoritative row becomes "canceled"; the announced frame reuses the
 * failed-with-"Canceled" wire vocabulary the worker's single-run cancel path
 * already speaks, so clients need no new terminal type. Used by the pipeline
 * finalize, where the SSE channel id (clientJobId) and the authoritative
 * flow row can differ; call it per row id.
 */
export async function cancelSingleJobGuarded(args: CancelSingleJobArgs): Promise<void> {
  const frame: SingleFileProgress = {
    jobId: args.jobId,
    type: "single",
    phase: "failed",
    percent: 0,
    error: "Canceled",
    code: "CANCELED",
  };
  let applied = false;
  await enqueuePersist(args.jobId, async () => {
    const res = await db
      .update(schema.jobs)
      .set({
        status: "canceled",
        completedAt: new Date(),
        progress: { percent: 0 },
        error: { message: "Canceled" },
      })
      .where(
        and(
          eq(schema.jobs.id, args.jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
          args.expectedArtifactJobId
            ? sql`${schema.jobs.settings}->>'artifactJobId' = ${args.expectedArtifactJobId}`
            : undefined,
          args.expectedPipelineFlowId
            ? sql`${schema.jobs.settings}->>'pipelineFlowId' = ${args.expectedPipelineFlowId}`
            : undefined,
        ),
      );
    applied = ((res as { rowCount?: number | null } | undefined)?.rowCount ?? 0) > 0;
  });
  if (applied) announce(frame);
}

/**
 * Publish a progress event to Redis pub/sub and set the terminal replay
 * key, but do NOT persist to the durable DB row. Used by the worker's
 * cancel path so that live SSE clients receive a terminal frame while
 * the authoritative DB row stays "canceled" (not overwritten to "failed").
 */
export function publishEphemeral(
  payload: (JobProgress & { type: "batch" }) | SingleFileProgress,
): void {
  const json = JSON.stringify(payload);
  const isTerminal = isTerminalPayload(payload);

  const announce = isTerminal
    ? sharedRedis()
        .setex(terminalKey(payload.jobId), TERMINAL_TTL_S, json)
        .catch((err) => {
          logger.error({ err, jobId: payload.jobId }, "terminal replay key write failed");
        })
        .then(() => sharedRedis().publish(progressChannel(), json))
    : sharedRedis().publish(progressChannel(), json);
  void Promise.resolve(announce).catch((err) => {
    if (isTerminal) logger.error({ err, jobId: payload.jobId }, "terminal progress publish failed");
  });
}

// ── SSE subscriber (module-level, shared across all connections) ─

type FrameCallback = (json: string) => void;
const sseListeners = new Map<string, Set<FrameCallback>>();
let sseSubscriber: ReturnType<typeof createRedisSubscriberConnection> | null = null;

function ensureSubscriber(): void {
  if (sseSubscriber) return;
  // ioredis auto-resubscribes after reconnects. Connection errors are logged
  // by the listener createRedisSubscriberConnection attaches; another one here
  // would write every reconnect attempt to the log twice.
  sseSubscriber = createRedisSubscriberConnection("sse-progress");
  void sseSubscriber.subscribe(progressChannel()).catch((err) => {
    logger.error({ err }, "SSE progress subscribe failed");
  });
  sseSubscriber.on("message", (_channel: string, message: string) => {
    try {
      const parsed = JSON.parse(message) as { jobId?: string };
      if (!parsed.jobId) return;
      const subs = sseListeners.get(parsed.jobId);
      if (subs) {
        for (const cb of subs) {
          cb(message);
        }
      }
    } catch {
      // Malformed message; ignore
    }
  });
}

// ── SSE access ─────────────────────────────────────────────────

type StreamAccess = "allowed" | "denied" | "missing";

/**
 * Who may watch a job: its owner, or a user with files:all, the same rule
 * the cancel route applies. The last frame carries the result's download
 * link, so an ownerless row is files:all only too. "missing" means the row
 * doesn't exist yet: the web client opens the stream before its upload lands.
 */
async function streamAccess(
  row: { userId: string | null; settings: unknown },
  user: AuthUser,
): Promise<Exclude<StreamAccess, "missing">> {
  if (row.userId && row.userId === user.id) return "allowed";
  if (await hasEffectivePermission(user, "files:all")) return "allowed";
  // Installs are shared: a second admin who clicks install joins the running
  // job, so anyone allowed to manage features may watch it.
  if (isFeatureInstallRow(row.settings) && (await hasEffectivePermission(user, "features:manage")))
    return "allowed";
  return "denied";
}

/** Shared by the SSE stream and GET /api/v1/jobs/:jobId so both answer the same question. */
export async function canReadJob(
  row: { userId: string | null; settings: unknown },
  user: AuthUser,
): Promise<boolean> {
  return (await streamAccess(row, user)) === "allowed";
}

async function jobStreamAccess(
  jobId: string,
  user: AuthUser,
): Promise<{ access: StreamAccess; hasRow: boolean; aliasTarget?: string }> {
  const [row] = await db
    .select({
      userId: schema.jobs.userId,
      type: schema.jobs.type,
      settings: schema.jobs.settings,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId));
  const aliasTarget = row ? batchAliasTarget(row) : null;
  if (aliasTarget && aliasTarget !== jobId) {
    return { ...(await jobStreamAccess(aliasTarget, user)), aliasTarget };
  }
  if (!row) {
    // files:all may watch any job, so there's no owner to wait for. Some
    // frames never get a row at all (publishEphemeral doesn't persist).
    return {
      access: (await hasEffectivePermission(user, "files:all")) ? "allowed" : "missing",
      hasRow: false,
    };
  }
  return { access: await streamAccess(row, user), hasRow: true };
}

function isFeatureInstallRow(settings: unknown): boolean {
  return isRecord(settings) && typeof settings.featureInstall === "string";
}

/**
 * Write the jobs row for a feature install before its first progress frame,
 * so the stream can tell who may watch it. Without it the row only appears
 * once the first frame is persisted, with no owner and no marker.
 */
export async function reserveFeatureInstallStream(args: {
  jobId: string;
  bundleId: string;
  userId: string | null;
}): Promise<void> {
  await db
    .insert(schema.jobs)
    .values({
      id: args.jobId,
      userId: args.userId,
      type: "single",
      status: "queued",
      inputRefs: [],
      settings: { featureInstall: args.bundleId },
    })
    .onConflictDoNothing();
}

/** Drop a reserved install row that the install queue didn't use. */
export async function releaseFeatureInstallStream(jobId: string): Promise<void> {
  await db
    .delete(schema.jobs)
    .where(
      and(
        eq(schema.jobs.id, jobId),
        eq(schema.jobs.status, "queued"),
        sql`${schema.jobs.settings}->>'featureInstall' IS NOT NULL`,
      ),
    );
}

/**
 * Reset `created_at` on a reserved install row when the queue starts executing
 * it after waiting behind earlier installs (#2819). Routed through the per-job
 * persist queue so it stays ordered ahead of the installer's progress and
 * terminal writes.
 */
export function refreshFeatureInstallStream(jobId: string): Promise<void> {
  const refreshed = enqueuePersist(jobId, async () => {
    await db
      .update(schema.jobs)
      .set({ createdAt: sql`now()` })
      .where(
        and(
          eq(schema.jobs.id, jobId),
          notInArray(schema.jobs.status, ["completed", "failed", "canceled"]),
          sql`${schema.jobs.settings}->>'featureInstall' IS NOT NULL`,
        ),
      );
  });
  void refreshed.catch(() => {});
  return refreshed;
}

/** Frames held for a stream whose job row hasn't appeared yet. */
const MAX_HELD_FRAMES = 200;
/**
 * A few publishers announce a frame a moment before the row it belongs to is
 * written, so a held frame gets re-checked on this timer as well as on the
 * next frame.
 */
const HELD_RECHECK_MS = 500;
const HELD_RECHECK_LIMIT = 20;

// ── SSE endpoint ───────────────────────────────────────────────

export async function registerProgressRoutes(app: FastifyInstance): Promise<void> {
  // Ensure the Redis subscriber is running when routes are registered
  ensureSubscriber();

  // No route-level limit: it would replace the global RATE_LIMIT_PER_MIN
  // limiter and pin 300/min regardless of the operator setting (#5418).
  app.get(
    "/api/v1/jobs/:jobId/progress",
    async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
      // /api/v1/jobs/ is a public prefix, so this route checks for itself.
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const requestedJobId = request.params.jobId;
      // The stream's id. A batch started with a clientJobId runs and
      // publishes under a server id, so its alias row redirects the stream.
      let jobId = requestedJobId;

      const initialAccess = await jobStreamAccess(jobId, user);
      if (initialAccess.aliasTarget) jobId = initialAccess.aliasTarget;
      let access = initialAccess.access;
      let hasJobRow = initialAccess.hasRow;
      if (access === "denied") {
        return reply.status(404).send({ error: "Job not found" });
      }
      // The client may have left during that lookup. Its close event has
      // already fired, so nothing below would ever clean up after it.
      if (request.raw.destroyed || reply.raw.destroyed) return;

      // Take over the response from Fastify for SSE streaming
      reply.hijack();

      // Disable socket timeout -- feature installs can take 30+ minutes
      // for large model downloads. Without this, Node's requestTimeout
      // kills the SSE connection mid-install.
      request.raw.socket?.setTimeout?.(0);

      // Send SSE headers via the raw Node response
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...getSecurityHeaders(),
      });

      // Helper to send an SSE frame
      const sendFrame = (json: string) => {
        reply.raw.write(`data: ${json}\n\n`);
      };

      const sendHeartbeat = () => sendFrame(JSON.stringify({ type: "heartbeat" }));

      let ended = false;
      let deliveredFrame = false;

      // A queued job this stream is waiting on, once its replay placed it in a
      // pool. Keepalives refresh its position so a long wait does not keep an
      // old spot on screen (#4470).
      let queuedStream: { pool: Pool; jobId: string } | null = null;
      let refreshingQueued = false;

      // Send a data heartbeat rather than an SSE comment. EventSource does not
      // expose comments to clients, so queued jobs would otherwise look idle
      // and trip the browser's five-minute no-progress timeout.
      const keepaliveInterval = setInterval(() => {
        // sendKeepalive yields while it asks Redis, so its failures surface
        // as a rejected promise rather than a synchronous throw.
        sendKeepalive().catch(() => clearInterval(keepaliveInterval));
      }, 20_000);

      /** A queued frame with the current position, or a plain heartbeat. */
      async function sendKeepalive(): Promise<void> {
        const queued = queuedStream;
        if (!queued || refreshingQueued || ended) {
          sendHeartbeat();
          return;
        }
        refreshingQueued = true;
        try {
          const position = await queuePositionFor(queued.pool, queued.jobId);
          // A live frame may have ended the queued phase while Redis was
          // answering. Its newer state wins.
          if (ended || queuedStream !== queued) return;
          if (position === null) {
            sendHeartbeat();
            return;
          }
          const frame: SingleFileProgress = {
            jobId: queued.jobId,
            type: "single",
            phase: "processing",
            percent: 0,
            queued: true,
            queuePosition: position,
          };
          sendFrame(JSON.stringify(frame));
        } finally {
          refreshingQueued = false;
        }
      }

      // Subscribe before replaying Redis/DB state. Otherwise a terminal event
      // published after the cache read but before listener registration can be
      // missed forever even though both transport layers behaved correctly.
      const endStream = () => {
        ended = true;
        clearInterval(keepaliveInterval);
        if (heldRecheckTimer) clearTimeout(heldRecheckTimer);
        removeListener();
        reply.raw.end();
      };

      // Frames that arrive before the job row exists wait here until the row
      // shows whose job it is. Heartbeats keep the connection alive meanwhile.
      const held: string[] = [];
      let heldReceived = 0;
      let checking = false;
      let heldRechecks = 0;
      let heldRecheckTimer: ReturnType<typeof setTimeout> | null = null;

      const settleAccess = (verdict: StreamAccess) => {
        if (ended || access !== "missing") return;
        access = verdict;
        if (verdict === "allowed") {
          for (const json of held.splice(0)) {
            deliver(json);
            if (ended) return;
          }
        } else if (verdict === "denied") {
          held.length = 0;
          endStream();
        }
      };

      const replayRow = async (row: typeof schema.jobs.$inferSelect) => {
        // A live (queued/processing) single-file row replays a nonterminal
        // frame: a reconnecting client must be able to tell "the job exists
        // and is working" apart from "no such job", and heartbeats carry no
        // evidence. Queued jobs publish nothing until the worker picks them
        // up, so without this replay a busy pool looks identical to a job
        // that never existed, and a client that degraded a dead upload
        // socket to the async path gives up on it (#722).
        if (
          !deliveredFrame &&
          row.type !== "batch" &&
          (row.status === "queued" || row.status === "processing")
        ) {
          const progress: Record<string, unknown> = isRecord(row.progress) ? row.progress : {};
          const storedPercent = progress.percent;
          const queued = row.status === "queued";
          const queuePool = queued && isPool(row.pool) ? row.pool : null;
          const queuePosition = queuePool ? await queuePositionFor(queuePool, jobId) : null;
          // The lookup yields, so a live frame may have landed meanwhile. A
          // stale queued frame must not overwrite it.
          if (ended || deliveredFrame) return;
          const synthetic: SingleFileProgress = {
            jobId,
            type: "single",
            phase: "processing",
            percent:
              typeof storedPercent === "number" && Number.isFinite(storedPercent)
                ? storedPercent
                : 0,
            ...(typeof progress.stage === "string" ? { stage: progress.stage } : {}),
            ...(queued ? { queued: true } : {}),
            ...(queuePosition !== null ? { queuePosition } : {}),
          };
          deliveredFrame = true;
          sendFrame(JSON.stringify(synthetic));
          if (queuePool) queuedStream = { pool: queuePool, jobId };
        }
        // Live batch parents replay a nonterminal frame for the same reason
        // the single path does (#722): a client that degraded a dead batch
        // POST needs proof the batch exists, and heartbeats carry none. The
        // finalize can also take a while after the last child (ZIP packaging),
        // where this replay is the only evidence available (#750).
        if (
          !deliveredFrame &&
          row.type === "batch" &&
          (row.status === "queued" || row.status === "processing")
        ) {
          deliveredFrame = true;
          sendFrame(
            JSON.stringify(
              buildBatchReplayEvent({
                jobId,
                status: row.status,
                progress: row.progress,
                error: row.error,
              }),
            ),
          );
        }
        if (row.status === "completed" || row.status === "failed" || row.status === "canceled") {
          const replayEvent =
            row.type !== "batch"
              ? buildSingleFileReplayEvent({
                  jobId,
                  status: row.status,
                  progress: row.progress,
                  error: row.error,
                })
              : buildBatchReplayEvent({
                  jobId,
                  status: row.status,
                  progress: row.progress,
                  error: row.error,
                });
          callback(JSON.stringify(replayEvent));
        }
      };

      // Reads the stream's row. An alias row that only appeared after connect
      // (the client opens the stream before its upload lands) moves the
      // stream onto the batch it points at, replaying that batch's cache.
      const readStreamRow = async () => {
        const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
        const target = row && jobId === requestedJobId ? batchAliasTarget(row) : null;
        if (!target || target === jobId || ended) return row;
        removeListener();
        jobId = target;
        addListener();
        try {
          const cached = await sharedRedis().get(terminalKey(jobId));
          if (ended) return undefined;
          if (cached) callback(cached);
        } catch {
          // Redis may be unavailable; the row read below still replays.
        }
        if (ended) return undefined;
        const [targetRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
        return targetRow;
      };

      const scheduleRecheck = () => {
        if (
          ended ||
          checking ||
          heldRecheckTimer ||
          hasJobRow ||
          (access === "allowed" && deliveredFrame)
        ) {
          return;
        }
        heldRechecks++;
        heldRecheckTimer = setTimeout(() => {
          heldRecheckTimer = null;
          void recheckHeld();
        }, HELD_RECHECK_MS);
      };

      const recheckHeld = async () => {
        if (checking || ended || hasJobRow || (access === "allowed" && deliveredFrame)) return;
        if (heldRecheckTimer) {
          clearTimeout(heldRecheckTimer);
          heldRecheckTimer = null;
        }
        checking = true;
        const receivedBefore = heldReceived;
        try {
          const row = await readStreamRow();
          if (ended) return;
          if (row) {
            if (access === "missing") {
              settleAccess(await streamAccess(row, user));
              if (ended) return;
            }
            hasJobRow = true;
            if (access === "allowed") {
              await replayRow(row);
              if (ended) return;
            }
          }
        } catch (err) {
          // DB unavailable: keep holding and try again below.
          request.log.warn({ err, jobId }, "progress stream: access check failed");
        } finally {
          checking = false;
        }
        if (ended || hasJobRow || (access === "allowed" && deliveredFrame)) return;
        if (heldReceived > receivedBefore) {
          void recheckHeld();
        } else if (heldRechecks >= HELD_RECHECK_LIMIT) {
          // Still no row to say whose job this is (or whether it exists at all).
          // End the stream rather than hold the connection behind heartbeats
          // forever; a live client reconnects and the connect-time replay picks
          // up whatever has landed by then.
          request.log.warn(
            { jobId, heldFrames: held.length },
            "progress stream: no job row appeared for held frames",
          );
          endStream();
        } else {
          scheduleRecheck();
        }
      };

      const callback: FrameCallback = (json: string) => {
        if (ended) return;
        if (access === "allowed") {
          deliver(json);
          return;
        }
        if (heldReceived === 0) heldRechecks = 0;
        if (held.length >= MAX_HELD_FRAMES) held.shift();
        held.push(json);
        heldReceived++;
        void recheckHeld();
      };

      const deliver = (json: string) => {
        if (ended) return;
        deliveredFrame = true;
        if (access === "allowed" && heldRecheckTimer) {
          clearTimeout(heldRecheckTimer);
          heldRecheckTimer = null;
        }
        sendFrame(json);

        // End the stream on terminal events, and leave the queued phase once
        // any live frame proves the job started.
        try {
          const parsed = JSON.parse(json) as {
            type?: string;
            status?: string;
            phase?: string;
          };
          if (parsed.type !== "heartbeat") queuedStream = null;
          const isTerminal =
            (parsed.type === "single" &&
              (parsed.phase === "complete" || parsed.phase === "failed")) ||
            (parsed.type === "batch" &&
              (parsed.status === "completed" || parsed.status === "failed"));
          if (isTerminal) endStream();
        } catch {
          // Parse failure; keep streaming
        }
      };

      function removeListener() {
        const subs = sseListeners.get(jobId);
        if (subs) {
          subs.delete(callback);
          if (subs.size === 0) sseListeners.delete(jobId);
        }
      }

      function addListener() {
        if (!sseListeners.has(jobId)) {
          sseListeners.set(jobId, new Set());
        }
        sseListeners.get(jobId)?.add(callback);
      }

      addListener();

      // Clean up on client disconnect
      request.raw.on("close", () => {
        ended = true;
        clearInterval(keepaliveInterval);
        if (heldRecheckTimer) clearTimeout(heldRecheckTimer);
        removeListener();
      });

      // ── Replay on connect ────────────────────────────────────
      // 1. Check the terminal cache in Redis. A concurrent live event may
      // settle the response while this await is in flight, so re-check ended.
      try {
        const cached = await sharedRedis().get(terminalKey(jobId));
        if (ended) return;
        if (cached) {
          callback(cached);
          if (ended) return;
        }
      } catch {
        // Redis may be unavailable; fall through to DB/live updates.
      }

      // 2. Check the durable DB row for terminal state. The listener remains
      // active throughout, closing both replay/live race windows.
      try {
        const row = await readStreamRow();
        if (ended) return;
        if (row) {
          // The row may have appeared since the connect-time check. Its owner
          // decides whether this stream sees anything, replay included.
          if (access === "missing") {
            settleAccess(await streamAccess(row, user));
            if (ended) return;
          }
          hasJobRow = true;
          if (access === "allowed") {
            await replayRow(row);
            if (ended) return;
          }
        }
      } catch {
        // DB unavailable; the listener continues with live updates.
      }
      if (!ended && !hasJobRow && (access === "missing" || !deliveredFrame)) {
        scheduleRecheck();
      }
    },
  );
}
