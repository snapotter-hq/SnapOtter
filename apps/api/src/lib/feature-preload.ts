/**
 * Unattended AI bundle preload (#1048).
 *
 * The admin install routes require an `si_` API key and a running server, which
 * makes provisioning a host with nobody at the keyboard a credential dance.
 * This module is the queueing half reused by the boot hook (`AI_PRELOAD_BUNDLES`)
 * and the `features:preload` CLI. It performs the same checks the route does
 * before queueing: the bundle must exist, the host must be able to run it, and
 * OCR's signed runtime preflight must pass. An already-installed bundle is a
 * no-op, so a container that restarts every night does not reinstall anything.
 */

import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { FEATURE_BUNDLES } from "@snapotter/shared";
import { getOcrInstallPreflightError, queueBundleInstallIfNeeded } from "./feature-install.js";
import {
  getAiDir,
  getBundleHostUnsupportedReason,
  getFeatureStates,
  isBundlePendingPublication,
  isFeatureInstalled,
} from "./feature-status.js";
import { logger } from "./logger.js";

export type PreloadOutcome =
  | "started"
  | "queued"
  | "already-installed"
  | "would-install"
  | "skipped";

export interface PreloadResult {
  bundleId: string;
  outcome: PreloadOutcome;
  /** Why the bundle was skipped, or the queue's job id when one was created. */
  detail?: string;
}

export interface PreloadOptions {
  /** Report what would be queued without touching the queue or downloading. */
  dryRun?: boolean;
}

/**
 * Sum the download size the manifest reports for the requested bundles, so the
 * boot log says how much disk this will consume before anything is fetched.
 * Null when the manifest is unavailable or reports no size.
 */
export function projectPreloadDownloadBytes(ids: readonly string[]): number | null {
  try {
    const states = new Map(getFeatureStates().map((state) => [state.id, state]));
    let total = 0;
    let known = 0;
    for (const id of ids) {
      // A bundle that is already installed downloads nothing on this boot.
      if (isFeatureInstalled(id, { includeRemote: false })) continue;
      const bytes = states.get(id)?.downloadBytes;
      if (typeof bytes === "number" && bytes > 0) {
        total += bytes;
        known += 1;
      }
    }
    return known > 0 ? total : null;
  } catch {
    // A missing or unreadable manifest is the installer's problem to report.
    return null;
  }
}

/**
 * Queue every requested bundle in the given order. Never throws for a single
 * bundle: a host-incompatible OCR is skipped with a log line, an installed
 * bundle is a no-op, and the rest are queued. A queueing failure rejects, so the
 * caller (boot hook or CLI) can fail loudly.
 */
export async function preloadBundles(
  ids: readonly string[],
  { dryRun = false }: PreloadOptions = {},
): Promise<PreloadResult[]> {
  const requested = [...new Set(ids)];
  const results: PreloadResult[] = [];
  if (requested.length === 0) return results;

  const projected = projectPreloadDownloadBytes(requested);
  logger.info(
    { bundleIds: requested, projectedDownloadBytes: projected, dryRun },
    "[feature-preload] Preparing AI bundle installs",
  );

  for (const bundleId of requested) {
    if (!FEATURE_BUNDLES[bundleId]) {
      // config/env validation already rejects this; the CLI can still be
      // invoked with an arbitrary list, so report it instead of throwing.
      results.push({ bundleId, outcome: "skipped", detail: "unknown bundle id" });
      continue;
    }

    if (isBundlePendingPublication(bundleId)) {
      logger.warn({ bundleId }, "[feature-preload] Skipping a bundle that is not published yet");
      results.push({ bundleId, outcome: "skipped", detail: "not published yet" });
      continue;
    }

    const unsupported = getBundleHostUnsupportedReason(bundleId);
    if (unsupported) {
      logger.warn(
        { bundleId, reason: unsupported },
        "[feature-preload] Skipping a bundle this host cannot run",
      );
      results.push({ bundleId, outcome: "skipped", detail: unsupported });
      continue;
    }

    if (bundleId === "ocr") {
      const preflight = getOcrInstallPreflightError();
      if (preflight) {
        logger.warn(
          { bundleId, reason: preflight.error },
          "[feature-preload] Skipping OCR: runtime preflight failed",
        );
        results.push({ bundleId, outcome: "skipped", detail: preflight.error });
        continue;
      }
    }

    if (dryRun) {
      results.push({
        bundleId,
        outcome: isFeatureInstalled(bundleId, { includeRemote: false })
          ? "already-installed"
          : "would-install",
      });
      continue;
    }

    const enqueued = await queueBundleInstallIfNeeded(bundleId, null);
    if (!enqueued) {
      results.push({ bundleId, outcome: "already-installed" });
      continue;
    }
    results.push({
      bundleId,
      outcome: enqueued.queued ? "queued" : "started",
      detail: enqueued.jobId,
    });
  }

  return results;
}

const PENDING_REINSTALL_FILE = "pending-reinstall.json";

/**
 * Queue any AI bundles that were installed before a base-venv image upgrade
 * reset `installed.json` (#5798). Removes `pending-reinstall.json` once the
 * bundles have been handed off to the install queue; retains it on queueing
 * failure so the next boot retries.
 */
export async function reinstallPendingBundles(): Promise<PreloadResult[]> {
  const pendingPath = join(getAiDir(), PENDING_REINSTALL_FILE);
  if (!existsSync(pendingPath)) return [];

  let bundleIds: string[] = [];
  try {
    const raw = JSON.parse(readFileSync(pendingPath, "utf-8")) as { bundles?: unknown };
    if (Array.isArray(raw?.bundles)) {
      bundleIds = raw.bundles.filter((id): id is string => typeof id === "string" && id.length > 0);
    }
  } catch (err) {
    logger.warn({ err, pendingPath }, "[feature-preload] Corrupt pending-reinstall.json; clearing");
    try {
      unlinkSync(pendingPath);
    } catch {
      // best-effort
    }
    return [];
  }

  if (bundleIds.length === 0) {
    try {
      unlinkSync(pendingPath);
    } catch {
      // best-effort
    }
    return [];
  }

  const results = await preloadBundles(bundleIds);
  try {
    unlinkSync(pendingPath);
  } catch (err) {
    logger.warn(
      { err, pendingPath },
      "[feature-preload] Failed to remove pending-reinstall.json after queueing",
    );
  }
  return results;
}
