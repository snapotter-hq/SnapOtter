/**
 * Library orphan sweep.
 *
 * Nothing else removes a library blob whose `user_files` row never landed: a
 * failed upload's staged file, a write that fails after the blob is in place,
 * or the process dying between `saveFile()` and the row insert (#1626). The
 * storage TTL sweep only walks the job workspace (`uploads/`, `outputs/`), and
 * quota/reconciliation both read `user_files`, so a rowless blob counts against
 * the disk forever.
 *
 * This job lists the library store (local `FILES_STORAGE_PATH`, or S3's
 * `files/` prefix), reads every `user_files.stored_name`, and deletes a blob
 * with no matching row once it is older than `LIBRARY_ORPHAN_SWEEP_GRACE_HOURS`
 * (default 24, 0 disables). The grace period is what makes it safe against an
 * in-flight upload, which exists as a blob before its row is inserted. The
 * thumbnail is deleted with its blob. A thumbnail's own staging file (the
 * `.tmp` a write renames into place) has no row by design, so an aged one goes
 * too (#6054).
 *
 * Safety rules:
 *   - a referenced stored_name is never deleted, thumbnail included
 *   - a listing or row-read fault aborts the run before any delete
 *   - an object with an unknown mtime is never expired
 *   - `LIBRARY_ORPHAN_SWEEP_DRY_RUN=true` logs candidates and deletes nothing
 *
 * It never touches `uploads/` or `outputs/`; those belong to the storage TTL
 * sweep. Runs once daily from scheduleSystemJobs().
 */
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import {
  deleteStoredFile,
  deleteThumbnail,
  deleteThumbnailStaging,
  listStoredFiles,
  listStoredThumbnailStaging,
  listStoredThumbnails,
} from "../lib/file-storage.js";
import { logger } from "../lib/logger.js";

export interface LibraryOrphanSweepResult {
  /** Objects inspected: blobs, thumbnails, and thumbnail staging files. */
  scanned: number;
  /** Blobs whose stored_name a user_files row still points at. */
  referenced: number;
  /** Unreferenced objects past the grace period (deleted, or candidates on a dry run). */
  orphaned: number;
  /** Objects actually removed. Always 0 on a dry run or an aborted run. */
  deleted: number;
  /** Delete attempts that failed; the next run retries them. */
  failed: number;
  dryRun: boolean;
  skipped: "disabled" | "list-failed" | null;
}

export interface LibraryOrphanSweepOptions {
  /** Override the configured grace period, in hours. 0 disables the sweep. */
  graceHours?: number;
  /** Log candidates without deleting. Defaults to the configured env flag. */
  dryRun?: boolean;
  /** Clock override for deterministic tests. */
  now?: number;
}

const HOUR_MS = 60 * 60 * 1000;
const SWEEP_ERRORS_LOGGED = 20;

/**
 * List, compare, and (unless dry-running) delete rowless library objects.
 * `skipped` is `"list-failed"` for both a storage listing fault and a
 * `user_files` read fault, since either leaves the run unable to prove an
 * object is unreferenced.
 */
export async function sweepLibraryOrphans(
  opts: LibraryOrphanSweepOptions = {},
): Promise<LibraryOrphanSweepResult> {
  const graceHours = opts.graceHours ?? env.LIBRARY_ORPHAN_SWEEP_GRACE_HOURS;
  const dryRun = opts.dryRun ?? env.LIBRARY_ORPHAN_SWEEP_DRY_RUN;
  const empty: LibraryOrphanSweepResult = {
    scanned: 0,
    referenced: 0,
    orphaned: 0,
    deleted: 0,
    failed: 0,
    dryRun,
    skipped: null,
  };

  if (!(graceHours > 0)) {
    logger.info("Library orphan sweep: disabled (LIBRARY_ORPHAN_SWEEP_GRACE_HOURS is 0 or less)");
    return { ...empty, skipped: "disabled" };
  }

  // Read every reference before touching the store. A per-object lookup could
  // race a row insert; one snapshot plus the grace period is the safe shape.
  let referenced: Set<string>;
  let files: Awaited<ReturnType<typeof listStoredFiles>>;
  let thumbnails: Awaited<ReturnType<typeof listStoredThumbnails>>;
  let staging: Awaited<ReturnType<typeof listStoredThumbnailStaging>>;
  try {
    const rows = await db
      .select({ storedName: schema.userFiles.storedName })
      .from(schema.userFiles);
    referenced = new Set(rows.map((row) => row.storedName));
    // Every listing up front: a fault on any must abort before the first
    // object is deleted.
    [files, thumbnails, staging] = await Promise.all([
      listStoredFiles(),
      listStoredThumbnails(),
      listStoredThumbnailStaging(),
    ]);
  } catch (err) {
    logger.error(
      { err },
      "Library orphan sweep: could not read references or list library storage; skipping the run without deleting anything",
    );
    return { ...empty, skipped: "list-failed" };
  }

  const cutoffMs = (opts.now ?? Date.now()) - graceHours * HOUR_MS;
  const fileNames = new Set(files.map((file) => file.storedName));
  const orphanBlobs = new Set<string>();
  let referencedBlobs = 0;
  for (const file of files) {
    if (referenced.has(file.storedName)) {
      referencedBlobs++;
      continue;
    }
    // Unknown age is not proof of orphanhood; keep it and let a later run with
    // a real mtime decide.
    if (file.mtimeMs > 0 && file.mtimeMs < cutoffMs) {
      orphanBlobs.add(file.storedName);
    }
  }

  const orphanThumbnails = new Set<string>();
  for (const thumb of thumbnails) {
    if (referenced.has(thumb.storedName)) continue;
    if (thumb.mtimeMs <= 0 || thumb.mtimeMs >= cutoffMs) continue;
    // A blob inside the grace period may be an in-flight upload; its thumbnail
    // is not an orphan yet even if it was written earlier.
    if (fileNames.has(thumb.storedName) && !orphanBlobs.has(thumb.storedName)) continue;
    orphanThumbnails.add(thumb.storedName);
  }

  // A staging file's name is never written to a row, so there is nothing to
  // match; only its age decides.
  const orphanStaging = new Set<string>();
  for (const staged of staging) {
    if (staged.mtimeMs <= 0 || staged.mtimeMs >= cutoffMs) continue;
    orphanStaging.add(staged.fileName);
  }

  const scanned = files.length + thumbnails.length + staging.length;
  const orphaned = orphanBlobs.size + orphanThumbnails.size + orphanStaging.size;
  const result: LibraryOrphanSweepResult = {
    scanned,
    referenced: referencedBlobs,
    orphaned,
    deleted: 0,
    failed: 0,
    dryRun,
    skipped: null,
  };

  if (dryRun) {
    logger.info({ ...result }, "Library orphan sweep: dry run, no objects deleted");
    return result;
  }

  const errors: string[] = [];
  for (const storedName of orphanBlobs) {
    try {
      await deleteStoredFile(storedName);
      result.deleted++;
    } catch (err) {
      errors.push(`${storedName}: ${err instanceof Error ? err.message : String(err)}`);
      result.failed++;
    }
  }
  // Every orphan thumbnail is deleted once, whether or not its blob was also
  // listed. A thumbnail younger than the grace period stays and is retried
  // after it ages, which keeps the age rule true for both object kinds.
  for (const storedName of orphanThumbnails) {
    try {
      await deleteThumbnail(storedName);
      result.deleted++;
    } catch (err) {
      errors.push(`${storedName} (thumbnail): ${err instanceof Error ? err.message : String(err)}`);
      result.failed++;
    }
  }
  for (const fileName of orphanStaging) {
    try {
      await deleteThumbnailStaging(fileName);
      result.deleted++;
    } catch (err) {
      errors.push(
        `${fileName} (thumbnail staging): ${err instanceof Error ? err.message : String(err)}`,
      );
      result.failed++;
    }
  }

  if (errors.length > 0) {
    const shown = errors.slice(0, SWEEP_ERRORS_LOGGED);
    const more = errors.length - shown.length;
    logger.error(
      `Library orphan sweep: ${errors.length} delete failure(s):\n${shown.join("\n")}${
        more > 0 ? `\n...and ${more} more` : ""
      }`,
    );
  }
  logger.info({ ...result }, "Library orphan sweep complete");
  return result;
}

/** BullMQ entry point for `system:library-orphan-sweep`. */
export async function libraryOrphanSweepJob(): Promise<LibraryOrphanSweepResult> {
  return sweepLibraryOrphans();
}
