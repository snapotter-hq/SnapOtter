// scripts/i18n/check-release-changelog.mjs
// Release guard: `manage-release-notes sync-docs` inserts a new English section
// into apps/docs/changelog.md and nothing else. Every localized changelog then
// has an i18n_source_hash that no longer matches, so `pnpm i18n:check
// --surface=docs` goes red until the section is translated. This scoped check
// lets scripts/sync-version.sh stop at that point with the exact handoff
// commands instead of leaving the tree stale for the next docs PR (#5548).
//
// It is deliberately changelog-only: an unrelated stale docs page is a separate
// problem and must not block a release behind this guard.
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDocsAdapter } from "./adapters/docs-md.mjs";
import { checkAdapter } from "./check-parity.mjs";
import { localeCodes } from "./lib/shared-i18n.mjs";

/**
 * Check apps/docs/changelog.md against every non-en locale.
 * @param {{ root?: string, locales?: string[] }} [opts]
 * @returns {Promise<{ ok: boolean, problems: string[] }>}
 */
export async function checkReleaseChangelog({ root, locales } = {}) {
  const adapter = createDocsAdapter(root ? { root } : undefined);
  const changelog = (await adapter.extract()).filter((unit) => unit.id === "changelog.md");
  if (changelog.length === 0) {
    return { ok: false, problems: ["apps/docs/changelog.md is missing"] };
  }
  // checkAdapter() re-extracts, so hand it a view scoped to the changelog and
  // leave the rest of the docs surface alone.
  const scoped = { ...adapter, extract: async () => changelog };
  return checkAdapter(scoped, locales ?? localeCodes().filter((code) => code !== "en"));
}

// Only run the CLI body when invoked directly, not when imported by tests.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const rootFlag = process.argv.indexOf("--root");
  const root = rootFlag === -1 ? undefined : path.resolve(process.argv[rootFlag + 1] ?? "");
  checkReleaseChangelog({ root })
    .then((report) => {
      if (!report.ok) {
        process.stderr.write("\nLocalized changelogs are stale after the release notes sync:\n");
        for (const problem of report.problems) process.stderr.write(`  - ${problem}\n`);
        process.exit(1);
      }
      process.stdout.write("Release changelog translations are in sync.\n");
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
