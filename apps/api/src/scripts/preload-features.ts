/**
 * Install AI feature bundles without an admin session, an API key, or a running
 * HTTP server (#1048).
 *
 * The same queue the admin install routes use is started here, so checksums,
 * signatures, the OCR runtime handshake, and the venv lock are identical. The
 * command waits for the queue to drain; the installer children are its own, so
 * exiting early would cut them off.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { env } from "../config.js";
import { closeDb } from "../db/index.js";
import { parsePreloadBundleIds } from "../lib/env.js";
import { waitForInstallQueueIdle } from "../lib/feature-install.js";
import { type PreloadResult, preloadBundles } from "../lib/feature-preload.js";
import { getFeatureStates, isFeatureInstalled } from "../lib/feature-status.js";

const USAGE = `snapotter-features: install AI feature bundles unattended

Usage:
  snapotter-features preload [--bundles all|id,id] [--dry-run]

Options:
  --bundles <spec>  Bundles to install. "all" selects every bundle; otherwise a
                    comma-separated list. Defaults to AI_PRELOAD_BUNDLES.
  --dry-run         Print what would be installed, then exit without downloading.
  --help            Show this text.

Bundle ids: background-removal, face-detection, object-eraser-colorize,
inpaint-hq, upscale-enhance, photo-restoration, ocr, transcription

Examples:
  snapotter-features preload --bundles all
  snapotter-features preload --bundles background-removal,face-detection
  snapotter-features preload --dry-run --bundles all
`;

export type PreloadArgs =
  | { ok: true; help: true }
  | { ok: true; help: false; spec: string | null; dryRun: boolean }
  | { ok: false; error: string };

/**
 * Parse the CLI argv (everything after the executable). Pure so the argument
 * contract is testable without a database. An empty `--bundles` is an error:
 * this command must never default to downloading everything.
 */
export function parsePreloadArgs(argv: string[]): PreloadArgs {
  let spec: string | null = null;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") return { ok: true, help: true };
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--bundles") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        return { ok: false, error: "--bundles needs a value, such as all or ocr,transcription" };
      }
      if (spec !== null) return { ok: false, error: "--bundles may be given only once" };
      spec = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--bundles=")) {
      if (spec !== null) return { ok: false, error: "--bundles may be given only once" };
      const value = arg.slice("--bundles=".length);
      if (!value) {
        return { ok: false, error: "--bundles needs a value, such as all or ocr,transcription" };
      }
      spec = value;
      continue;
    }
    return { ok: false, error: `Unknown argument: ${arg}` };
  }
  return { ok: true, help: false, spec, dryRun };
}

function describeResult(result: PreloadResult): string {
  switch (result.outcome) {
    case "already-installed":
      return `${result.bundleId}: already installed, nothing to do`;
    case "skipped":
      return `${result.bundleId}: skipped (${result.detail ?? "unsupported on this host"})`;
    case "would-install":
      return `${result.bundleId}: would install`;
    case "queued":
      return `${result.bundleId}: queued behind another install`;
    case "started":
      return `${result.bundleId}: install started`;
  }
}

/**
 * Failure text for a bundle whose install has finished, or null when it is
 * installed. The queue settles failures in the feature state, so this reads the
 * same source the Settings panel does.
 */
function installFailure(bundleId: string): string | null {
  if (isFeatureInstalled(bundleId, { includeRemote: false })) return null;
  const state = getFeatureStates().find((candidate) => candidate.id === bundleId);
  if (state?.status === "error") return state.error ?? "install failed";
  return state ? `install ended with status ${state.status}` : "install did not report a state";
}

export async function runPreloadCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "help") {
    console.log(USAGE);
    return command === undefined ? 1 : 0;
  }
  if (command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command !== "preload") {
    console.error(`Unknown command: ${command}`);
    console.error(USAGE);
    return 1;
  }

  const parsed = parsePreloadArgs(rest);
  if (!parsed.ok) {
    console.error(parsed.error);
    console.error(USAGE);
    return 1;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }

  let bundleIds: string[];
  try {
    bundleIds = parsed.spec === null ? env.AI_PRELOAD_BUNDLES : parsePreloadBundleIds(parsed.spec);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  if (bundleIds.length === 0) {
    console.error(
      "No bundles requested. Pass --bundles all or a comma-separated list, or set AI_PRELOAD_BUNDLES.",
    );
    return 1;
  }

  const results = await preloadBundles(bundleIds, { dryRun: parsed.dryRun });
  for (const result of results) console.log(describeResult(result));
  if (parsed.dryRun) return 0;

  const queued = results.filter(
    (result) => result.outcome === "started" || result.outcome === "queued",
  );
  if (queued.length > 0) {
    console.log(`Waiting for ${queued.length} install(s) to finish. This can take a while.`);
    await waitForInstallQueueIdle();
  }

  let failed = 0;
  for (const result of queued) {
    const failure = installFailure(result.bundleId);
    if (failure) {
      failed += 1;
      console.error(`${result.bundleId}: FAILED (${failure})`);
    } else {
      console.log(`${result.bundleId}: installed`);
    }
  }
  return failed > 0 ? 1 : 0;
}

/** Run the command and close the DB pool before the process drains. */
export async function runPreloadMain(argv: string[]): Promise<void> {
  try {
    process.exitCode = await runPreloadCli(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await closeDb().catch(() => {});
  }
}

// Run only when executed directly (tsx/node), not when imported by tests
// (same guard as admin-recovery.ts).
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  void runPreloadMain(process.argv.slice(2));
}
