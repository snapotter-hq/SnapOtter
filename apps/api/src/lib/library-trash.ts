/**
 * Soft delete for library files (#5436).
 *
 * DELETE /api/v1/files stamps `user_files.deleted_at` on the whole version
 * chain instead of removing it, POST /api/v1/files/restore clears the stamp,
 * and the trash purge job removes rows and blobs once the grace period has
 * passed. Every library read filters on `liveFile()`.
 *
 * Quota: a trashed file stops counting toward `users.storage_used` the moment
 * it is deleted, so Delete frees quota right away, and restoring re-checks the
 * quota before charging the bytes back. The purge therefore never touches the
 * counter.
 *
 * Hard deletes that must not wait for the grace period (admin user delete,
 * GDPR purge) select by `user_id` without `liveFile()`, so trashed rows go
 * with the rest.
 */
import { and, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { quotaRefusal } from "./quota.js";

/**
 * How long a deleted file stays restorable. The Undo toast lasts seconds; the
 * rest is slack for a slow connection and for an API client that restores late.
 * Restore refuses anything older, which is what lets the purge delete a blob
 * before its row without racing a restore.
 */
export const TRASH_GRACE_MS = 60 * 60_000;

/** The predicate every library read adds so trashed files look gone. */
export function liveFile() {
  return isNull(schema.userFiles.deletedAt);
}

export type ChainRow = {
  id: string;
  stored_name: string;
  size: number | null;
  user_id: string | null;
};

/**
 * Every member of the version chains the seed ids belong to (all ancestors and
 * descendants), live or trashed. An orphaned chain whose root row is already
 * gone still resolves from its oldest surviving ancestor (#2927).
 */
export async function selectChainRows(seedIds: string[]): Promise<ChainRow[]> {
  const seeds = sql.join(
    seedIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const result = await db.execute<ChainRow>(sql`
    WITH RECURSIVE
    ancestors(id, parent_id) AS (
      SELECT id, parent_id FROM user_files
      WHERE id IN (${seeds})
      UNION ALL
      SELECT uf.id, uf.parent_id FROM user_files uf
      INNER JOIN ancestors a ON uf.id = a.parent_id
    ),
    chain(id, stored_name, size, user_id) AS (
      SELECT f.id, f.stored_name, f.size, f.user_id FROM user_files f
      WHERE f.id IN (
        SELECT a.id FROM ancestors a
        WHERE a.parent_id IS NULL
           OR NOT EXISTS (SELECT 1 FROM user_files p WHERE p.id = a.parent_id)
      )
      UNION ALL
      SELECT child.id, child.stored_name, child.size, child.user_id
      FROM user_files child
      INNER JOIN chain c ON child.parent_id = c.id
    )
    SELECT DISTINCT id, stored_name, size, user_id FROM chain
  `);
  return result.rows;
}

interface SizedRow {
  size: number | null;
  userId: string | null;
}

function bytesPerUser(rows: SizedRow[]): Map<string, number> {
  const perUser = new Map<string, number>();
  for (const row of rows) {
    if (row.userId && row.size) perUser.set(row.userId, (perUser.get(row.userId) ?? 0) + row.size);
  }
  return perUser;
}

/**
 * Trash the given file rows and release their bytes from each owner's quota
 * counter, in one transaction. Rows that are already trashed are skipped, so
 * two racing deletes can't release the same bytes twice. Returns the rows this
 * call trashed.
 */
export async function softDeleteFiles(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  return db.transaction(async (tx) => {
    const trashed = await tx
      .update(schema.userFiles)
      .set({ deletedAt: new Date() })
      .where(and(inArray(schema.userFiles.id, ids), liveFile()))
      .returning({ size: schema.userFiles.size, userId: schema.userFiles.userId });
    for (const [userId, bytes] of bytesPerUser(trashed)) {
      await tx
        .update(schema.users)
        .set({ storageUsed: sql`GREATEST(0, ${schema.users.storageUsed} - ${bytes})` })
        .where(eq(schema.users.id, userId));
    }
    return trashed.length;
  });
}

export type RestoreResult = { restored: number } | { overQuota: string };

/**
 * Bring trashed file rows back and charge their bytes to the owners again.
 * Refuses the whole batch when any owner would end up over quota. Rows past
 * the grace period are left for the purge.
 */
export async function restoreFiles(ids: string[]): Promise<RestoreResult> {
  if (ids.length === 0) return { restored: 0 };
  const cutoff = new Date(Date.now() - TRASH_GRACE_MS);
  const restorable = and(
    inArray(schema.userFiles.id, ids),
    isNotNull(schema.userFiles.deletedAt),
    gte(schema.userFiles.deletedAt, cutoff),
  );
  return db.transaction(async (tx) => {
    const pending = await tx
      .select({ size: schema.userFiles.size, userId: schema.userFiles.userId })
      .from(schema.userFiles)
      .where(restorable);
    // Sorted so two concurrent restores lock the owners' rows in the same order.
    const owners = [...bytesPerUser(pending)].sort(([a], [b]) => a.localeCompare(b));
    for (const [userId, bytes] of owners) {
      const overQuota = await quotaRefusal(tx, userId, bytes, true);
      if (overQuota) return { overQuota };
    }
    const restored = await tx
      .update(schema.userFiles)
      .set({ deletedAt: null })
      .where(restorable)
      .returning({ size: schema.userFiles.size, userId: schema.userFiles.userId });
    for (const [userId, bytes] of bytesPerUser(restored)) {
      await tx
        .update(schema.users)
        .set({ storageUsed: sql`${schema.users.storageUsed} + ${bytes}` })
        .where(eq(schema.users.id, userId));
    }
    return { restored: restored.length };
  });
}
