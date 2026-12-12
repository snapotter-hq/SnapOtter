/**
 * Purge job for soft-deleted library files (#5436): see lib/library-trash.ts.
 * Kept apart from that module because removing blobs pulls in the preview
 * route, which itself reads library-trash.
 */
import { and, inArray, isNotNull, lt } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { deleteLibraryFileStorage } from "../lib/library-cleanup.js";
import { TRASH_GRACE_MS } from "../lib/library-trash.js";
import { logger } from "../lib/logger.js";

const PURGE_BATCH = 200;

/**
 * Remove trashed files past the grace period: blobs first, then the rows. A
 * storage fault stops the run and leaves the rows for the next one. The
 * counters were released at delete time, so this never touches them.
 */
export async function libraryTrashPurgeJob(maxRows = 5_000): Promise<{ purged: number }> {
  const cutoff = new Date(Date.now() - TRASH_GRACE_MS);
  let purged = 0;
  while (purged < maxRows) {
    const batch = await db
      .select({ id: schema.userFiles.id, storedName: schema.userFiles.storedName })
      .from(schema.userFiles)
      .where(and(isNotNull(schema.userFiles.deletedAt), lt(schema.userFiles.deletedAt, cutoff)))
      .limit(PURGE_BATCH);
    if (batch.length === 0) break;
    for (const file of batch) await deleteLibraryFileStorage(file);
    await db.delete(schema.userFiles).where(
      and(
        inArray(
          schema.userFiles.id,
          batch.map((f) => f.id),
        ),
        isNotNull(schema.userFiles.deletedAt),
        lt(schema.userFiles.deletedAt, cutoff),
      ),
    );
    purged += batch.length;
  }
  if (purged > 0) logger.info({ purged }, "Purged trashed library files past the grace period");
  return { purged };
}
