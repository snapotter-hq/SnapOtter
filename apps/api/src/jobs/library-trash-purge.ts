/**
 * Purge job for soft-deleted library files (#5436): see lib/library-trash.ts.
 * Kept apart from that module because removing blobs pulls in the preview
 * route, which itself reads library-trash.
 */
import { and, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { reportError } from "../lib/error-report.js";
import { deleteLibraryFileStorage } from "../lib/library-cleanup.js";
import { TRASH_GRACE_MS } from "../lib/library-trash.js";
import { logger } from "../lib/logger.js";
import { SYSTEM_JOBS } from "./system-jobs.js";

const PURGE_BATCH = 200;

/**
 * Remove trashed files past the grace period: blobs first, then the rows. A
 * file whose blob can't be removed keeps its row and is retried by the next
 * run, without holding up the files behind it. The counters were released at
 * delete time, so this never touches them.
 */
export async function libraryTrashPurgeJob(
  maxRows = 5_000,
): Promise<{ purged: number; failed: number }> {
  const cutoff = new Date(Date.now() - TRASH_GRACE_MS);
  const failed = new Set<string>();
  let purged = 0;
  while (purged < maxRows) {
    const batch = await db
      .select({ id: schema.userFiles.id, storedName: schema.userFiles.storedName })
      .from(schema.userFiles)
      .where(
        and(
          isNotNull(schema.userFiles.deletedAt),
          lt(schema.userFiles.deletedAt, cutoff),
          failed.size > 0 ? notInArray(schema.userFiles.id, [...failed]) : undefined,
        ),
      )
      .limit(PURGE_BATCH);
    if (batch.length === 0) break;
    const removable: string[] = [];
    for (const file of batch) {
      try {
        await deleteLibraryFileStorage(file);
        removable.push(file.id);
      } catch (err) {
        failed.add(file.id);
        void reportError(err, {
          source: "cron",
          subsystem: "library-trash",
          jobId: file.id,
          periodic: true,
          job: SYSTEM_JOBS.libraryTrashPurge,
        });
      }
    }
    if (removable.length > 0) {
      await db
        .delete(schema.userFiles)
        .where(
          and(
            inArray(schema.userFiles.id, removable),
            isNotNull(schema.userFiles.deletedAt),
            lt(schema.userFiles.deletedAt, cutoff),
          ),
        );
    }
    purged += removable.length;
  }
  if (purged > 0 || failed.size > 0) {
    logger.info(
      { purged, failed: failed.size },
      "Purged trashed library files past the grace period",
    );
  }
  return { purged, failed: failed.size };
}
