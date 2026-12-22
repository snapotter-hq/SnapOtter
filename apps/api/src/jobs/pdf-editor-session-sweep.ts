import { idSchema } from "@snapotter/shared";
import { reportError } from "../lib/error-report.js";
import { logger } from "../lib/logger.js";
import { deletePrefix, listJobDirs } from "../lib/object-storage.js";
import {
  deleteSession,
  expiredSessionIds,
  sessionMetaExists,
  ttlMs,
} from "../lib/pdf-editor/session-store.js";

/**
 * Removes PDF editor sessions past their expiry, with their storage dirs, and
 * reclaims `pe-` dirs that have no session at all (a crash between the upload
 * and createSession, or a lost Redis). An orphan is only removed once its mtime
 * is older than twice the session TTL, so an upload in flight is never hit. S3
 * dirs carry no mtime, so they are never reclaimed this way.
 * The storage TTL sweep deliberately skips `pe-` dirs, so this is the only
 * cleanup for them. One failed session does not stop the rest; it stays in the
 * expiry index and the next run retries it.
 */
export async function pdfEditorSessionSweepJob(
  now = Date.now(),
): Promise<{ removed: number; failed: number }> {
  const ids = await expiredSessionIds(now);
  let removed = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await deleteSession(id);
      removed++;
    } catch (err) {
      failed++;
      logger.error({ err, sessionId: id }, "PDF editor session delete failed; will retry");
      void reportError(err, {
        source: "cron",
        pool: "system",
        subsystem: "pdf-editor-session-sweep",
      });
    }
  }
  const orphans = await reclaimOrphanDirs(now);
  removed += orphans.removed;
  failed += orphans.failed;
  if (removed > 0 || failed > 0) {
    logger.info({ removed, failed }, "PDF editor session sweep finished");
  }
  return { removed, failed };
}

async function reclaimOrphanDirs(now: number): Promise<{ removed: number; failed: number }> {
  let removed = 0;
  let failed = 0;
  const cutoff = now - 2 * ttlMs();
  const dirs = await listJobDirs("uploads");
  for (const dir of dirs) {
    const name = dir.key.split("/")[1] ?? "";
    if (!name.startsWith("pe-") || dir.mtimeMs <= 0 || dir.mtimeMs >= cutoff) continue;
    const id = name.slice(3);
    if (!idSchema.safeParse(id).success) continue;
    try {
      if (await sessionMetaExists(id)) continue;
      await deletePrefix(`uploads/${name}/`);
      removed++;
    } catch (err) {
      failed++;
      logger.error({ err, dir: dir.key }, "PDF editor orphan dir delete failed; will retry");
      void reportError(err, {
        source: "cron",
        pool: "system",
        subsystem: "pdf-editor-session-sweep",
      });
    }
  }
  return { removed, failed };
}
