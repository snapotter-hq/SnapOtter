import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { logger } from "../lib/logger.js";
import { deletePrefix } from "../lib/object-storage.js";

const DELETE_CONCURRENCY = 8;

/**
 * True when the user, or the team they belong to, is under legal hold. Any
 * lookup failure answers true: a deletion that cannot prove the hold is clear
 * does not run, and the TTL sweep still reclaims the space later.
 */
async function isUnderLegalHold(userId: string): Promise<boolean> {
  try {
    const [user] = await db
      .select({ legalHold: schema.users.legalHold, team: schema.users.team })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    if (!user) return false;
    if (user.legalHold) return true;
    if (!user.team) return false;
    const [team] = await db
      .select({ legalHold: schema.teams.legalHold })
      .from(schema.teams)
      .where(eq(schema.teams.id, user.team));
    return team?.legalHold === true;
  } catch (err) {
    logger.warn({ err, userId }, "legal hold lookup failed; keeping batch storage");
    return true;
  }
}

/**
 * Delete prefixes for one batch, bounded and in parallel, so a large pipeline
 * batch is not a long serial walk (#4184). Legal hold is checked once per call.
 * Best effort: a failed delete is logged and the sweep still takes the
 * directory at its TTL.
 */
async function deleteBatchPrefixes(args: {
  parentId: string;
  userId: string | null;
  prefixes: string[];
}): Promise<void> {
  if (args.prefixes.length === 0) return;
  if (args.userId && (await isUnderLegalHold(args.userId))) return;
  let next = 0;
  const lane = async () => {
    while (next < args.prefixes.length) {
      const prefix = args.prefixes[next++] as string;
      try {
        await deletePrefix(prefix);
      } catch (err) {
        logger.warn(
          { err, jobId: args.parentId, prefix },
          "batch child storage cleanup failed; the storage sweep will take it at its TTL",
        );
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(DELETE_CONCURRENCY, args.prefixes.length) }, lane),
  );
}

/**
 * Directory names a batch's children occupy under uploads/ and outputs/:
 * `<parent>-f<i>` for every flow child, `<parent>-f<i>-s<j>` for each step of
 * a pipeline batch, and any other child-owned directory the given keys name.
 */
export function batchChildDirs(
  parentId: string,
  flowChildCount: number,
  stepCount: number | undefined,
  keys: Iterable<string | undefined>,
): string[] {
  const dirs = new Set<string>();
  for (let i = 0; i < flowChildCount; i++) {
    dirs.add(`${parentId}-f${i}`);
    for (let j = 0; j < (stepCount ?? 0); j++) dirs.add(`${parentId}-f${i}-s${j}`);
  }
  const owned = new RegExp(`^${parentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-f\\d+(?:-s\\d+)?$`);
  for (const key of keys) {
    const dir = key?.split("/")[1];
    if (dir && owned.test(dir)) dirs.add(dir);
  }
  return [...dirs];
}

/**
 * Free a batch's per-child inputs and outputs once the batch is terminal. The
 * ZIP is the artifact the download route serves, and nothing links a child
 * job, so after finalize these directories only hold the workspace cap hostage
 * until the TTL sweep (#1241). Best effort: a failed delete is logged and the
 * sweep still takes the directory at its TTL. Skipped under legal hold.
 */
export async function reclaimBatchChildStorage(args: {
  parentId: string;
  userId: string | null;
  dirs: string[];
}): Promise<void> {
  await deleteBatchPrefixes({
    parentId: args.parentId,
    userId: args.userId,
    prefixes: args.dirs.flatMap((dir) => [`uploads/${dir}`, `outputs/${dir}`]),
  });
}

/**
 * The storage a finished batch child no longer needs: its own uploaded input,
 * and for a pipeline child every step's upload and intermediate output
 * (`uploads/<child>-s<j>`, `outputs/<child>-s<j>`). A tool batch child's own
 * output stays under `outputs/<child>` because batch-finalize packages it into
 * the ZIP; a pipeline child's last step output is copied there before this
 * runs.
 */
export function batchChildInputPrefixes(childId: string, stepCount = 0): string[] {
  if (stepCount <= 0) return [`uploads/${childId}`];
  const prefixes: string[] = [];
  for (let j = 0; j < stepCount; j++) {
    prefixes.push(`uploads/${childId}-s${j}`, `outputs/${childId}-s${j}`);
  }
  return prefixes;
}

/**
 * Free a batch child's input as soon as its row is terminal (#4179). By then
 * nothing reads it again: the ZIP is built from `outputs/<child>`, and
 * batch-finalize takes a failed file's name from its DB row. A child that
 * BullMQ retries still needs its input, so callers run this only after the
 * terminal write landed. Skipped under legal hold, like the batch-terminal
 * reclaim.
 */
export async function reclaimBatchChildInputs(args: {
  parentId: string;
  userId: string | null;
  childId: string;
  stepCount?: number;
}): Promise<void> {
  await deleteBatchPrefixes({
    parentId: args.parentId,
    userId: args.userId,
    prefixes: batchChildInputPrefixes(args.childId, args.stepCount),
  });
}

/**
 * Fire-and-forget wrapper for the worker paths: a sync client or the worker's
 * slot should not wait on a delete once the child's outcome is recorded. A
 * miss is logged and left to the batch-terminal reclaim and the sweep.
 */
export function reclaimFinishedBatchChildInput(args: {
  parentId: string | undefined;
  userId: string | null;
  childId: string;
  stepCount?: number;
}): void {
  if (!args.parentId) return;
  void reclaimBatchChildInputs({
    parentId: args.parentId,
    userId: args.userId,
    childId: args.childId,
    stepCount: args.stepCount,
  }).catch((err) => {
    logger.warn(
      { err, jobId: args.childId, parentId: args.parentId },
      "batch child input cleanup failed",
    );
  });
}
