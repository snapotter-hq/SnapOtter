// scripts/i18n/lib/docs-restamp.mjs
// Re-stamp a localized docs page after scripts/sync-published-docs-version.mjs
// rewrites release version references in place. The rewrite only touches masked
// URLs and inline code, so the translation prose is still valid; the page just
// needs its source hash (and, for machine pages, its output hash) brought
// forward so i18n:check stays clean.
//
// Deliberately plain `node`: importing the docs adapter would pull in the
// TypeScript locale list, which the release prepare step (plain node) cannot
// load.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  buildSourceText,
  stampOf,
  stripI18nFrontmatter,
  upsertFrontmatter,
} from "./docs-md-text.mjs";
import { hash } from "./hash.mjs";

/**
 * Bring a localized page's i18n bookkeeping in line with the rewritten English
 * source. Provenance is preserved: a human translation stays human (its prose
 * was not touched), and a machine page stays machine.
 *
 * The page is only advanced when it was clean before the release rewrite:
 *
 * - `previousSourceHash` is the English source hash from before the rewrite. A
 *   stored hash that does not match it was already stale for a prose reason, so
 *   the rewrite must not erase that drift.
 * - `previousText` is the localized page from before the rewrite. For a machine
 *   page, a pre-release body that no longer matched its output hash had been
 *   edited by hand; re-stamping it would silently mark that edit clean.
 *
 * Pages without i18n bookkeeping are left alone; they were never written by the
 * translation pipeline, so there is no provenance to preserve.
 *
 * @param {string} localizedPath absolute path to the localized page
 * @param {string} sourcePath absolute path to its English source page
 * @param {{ previousSourceHash?: string, previousText?: string }} [opts]
 * @returns {boolean} whether the page was rewritten
 */
export function restampLocalizedDocsPage(
  localizedPath,
  sourcePath,
  { previousSourceHash, previousText } = {},
) {
  if (!existsSync(localizedPath) || !existsSync(sourcePath)) return false;
  const localized = readFileSync(localizedPath, "utf8");
  const storedSourceHash = stampOf(localized, "i18n_source_hash");
  if (storedSourceHash === undefined) return false;
  if (previousSourceHash !== undefined && storedSourceHash !== previousSourceHash) return false;

  const machine = stampOf(localized, "i18n_provenance") !== "human";
  if (
    machine &&
    previousText !== undefined &&
    stampOf(localized, "i18n_hash_version") === "2" &&
    hash(stripI18nFrontmatter(previousText)) !== (stampOf(localized, "i18n_output_hash") ?? "")
  ) {
    return false;
  }

  /** @type {Record<string, string>} */
  const fields = { i18n_source_hash: hash(buildSourceText(readFileSync(sourcePath, "utf8"))) };
  if (machine) {
    // A human page keeps its output hash: it records the last text the pipeline
    // wrote, and a human edit is expected to differ from it.
    fields.i18n_output_hash = hash(stripI18nFrontmatter(localized));
    fields.i18n_hash_version = "2";
  }

  const next = upsertFrontmatter(localized, fields);
  if (next === localized) return false;
  writeFileSync(localizedPath, next);
  return true;
}
