#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSourceText } from "./i18n/lib/docs-md-text.mjs";
import { restampLocalizedDocsPage } from "./i18n/lib/docs-restamp.mjs";
import { hash } from "./i18n/lib/hash.mjs";

const SEMVER =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

// Version segment of a release-pinned Compose link. Shared with the release
// policy test so the guard and the rewrite agree on which links count.
export const COMPOSE_LINK_VERSION =
  /(?<=SnapOtter\/(?:blob\/)?v)[0-9][^/]*(?=\/docker\/docker-compose(?:-gpu)?\.yml)/g;

export function updateReleaseReferences(source, version) {
  return source
    .replace(COMPOSE_LINK_VERSION, version)
    .replace(
      /(snapotter-v)[0-9][0-9A-Za-z.+-]*?(?=-(?:release-subjects|image-linux-amd64-sbom))/g,
      `$1${version}`,
    )
    .replace(/(snapotter\/snapotter:)[0-9][0-9A-Za-z.+-]*/g, `$1${version}`);
}

// English pages and the localized copies that mirror them, with the English
// source each localized page is translated from.
function releasePageEntries(root) {
  const docsRoot = path.join(root, "apps/docs");
  const rels = ["guide/getting-started.md", "guide/security.md"];
  const entries = rels.map((rel) => ({
    page: path.join(docsRoot, rel),
    source: path.join(docsRoot, rel),
    rel,
    localized: false,
  }));
  if (!existsSync(docsRoot)) return entries.filter((entry) => existsSync(entry.page));
  for (const entry of readdirSync(docsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "guide") continue;
    for (const rel of rels) {
      entries.push({
        page: path.join(docsRoot, entry.name, rel),
        source: path.join(docsRoot, rel),
        rel,
        localized: true,
      });
    }
  }
  return entries.filter((entry) => existsSync(entry.page));
}

export function syncPublishedDocsVersion(root, version) {
  if (!SEMVER.test(version)) throw new Error(`Invalid semantic version: ${version}`);
  const entries = releasePageEntries(root);

  // Source hashes before the rewrite, so a localized page is only re-stamped
  // when it was in sync with the previous English source. A page that was
  // already stale for a prose reason keeps its old hash, so the release rewrite
  // never hides unreviewed drift.
  const previousSourceHashes = new Map();
  for (const entry of entries) {
    if (entry.localized) continue;
    previousSourceHashes.set(entry.rel, hash(buildSourceText(readFileSync(entry.page, "utf8"))));
  }

  const previousText = new Map();
  let updated = 0;
  for (const entry of entries) {
    const source = readFileSync(entry.page, "utf8");
    previousText.set(entry.page, source);
    const next = updateReleaseReferences(source, version);
    if (next !== source) {
      writeFileSync(entry.page, next);
      updated++;
    }
  }

  // English is final now. Advance each localized page's source and output
  // hashes to match, preserving its provenance so human translations stay human
  // (the rewrite only touches masked URLs and inline code).
  for (const entry of entries) {
    if (!entry.localized) continue;
    restampLocalizedDocsPage(entry.page, entry.source, {
      previousSourceHash: previousSourceHashes.get(entry.rel),
      previousText: previousText.get(entry.page),
    });
  }

  return updated;
}

function main() {
  const version = process.argv[2];
  const rootFlag = process.argv.indexOf("--root");
  const root =
    rootFlag === -1
      ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
      : path.resolve(process.argv[rootFlag + 1] ?? "");
  if (!version) throw new Error("Usage: sync-published-docs-version.mjs <version> [--root path]");
  const updated = syncPublishedDocsVersion(root, version);
  console.log(`Updated ${updated} published documentation version file(s) -> ${version}`);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
)
  main();
