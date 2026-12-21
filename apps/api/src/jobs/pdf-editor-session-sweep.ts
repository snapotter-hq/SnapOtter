import { reportError } from "../lib/error-report.js";
import { logger } from "../lib/logger.js";
import { deleteSession, expiredSessionIds } from "../lib/pdf-editor/session-store.js";

/**
 * Removes PDF editor sessions past their expiry, with their storage dirs.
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
  if (removed > 0 || failed > 0) {
    logger.info({ removed, failed }, "PDF editor session sweep finished");
  }
  return { removed, failed };
}
