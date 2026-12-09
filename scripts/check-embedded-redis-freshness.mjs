#!/usr/bin/env node
/**
 * Fail when the source-built embedded Redis pin falls behind upstream.
 *
 * #734 moved the embedded Redis off the packages.redis.io deb onto a source
 * build in docker/Dockerfile. That stopped the jemalloc page-size crash, but it
 * also removed the deb's dpkg metadata, so Redis left Trivy's package findings,
 * and Dependabot's docker ecosystem only bumps FROM digests and never sees
 * `ARG REDIS_VERSION` (#961). syft still records the binary through its
 * classifier, and release.yml asserts that component (#5834).
 *
 * This is the staleness signal. It reads the pin out of the Dockerfile, compares
 * it with the newest stable redis/redis release, and fails when upstream has
 * moved ahead. The scheduled "Embedded Redis Freshness" workflow runs it daily;
 * a red run is the alarm. Nothing here writes an issue or touches the repo.
 *
 * Network failures and rate limits are warnings, not failures: they heal on
 * their own and an API outage must not raise a false alarm. An unparseable pin,
 * or a Dockerfile whose pin/checksum shape changed, is a broken contract and
 * fails, because that is exactly how this check would go blind.
 *
 * Usage:
 *   GITHUB_TOKEN=... node scripts/check-embedded-redis-freshness.mjs
 */

import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASES_URL = "https://api.github.com/repos/redis/redis/releases?per_page=100";
const DOCKERFILE = "docker/Dockerfile";

/**
 * The version ARG and the tarball's inline sha256 are deliberately coupled: the
 * ARG reads clearly, while the checksum is a literal so `--build-arg` cannot
 * override the supply-chain pin. A bump has to change both.
 */
export function parseRedisPin(dockerfile) {
  const version = /^ARG REDIS_VERSION=(\S+)\s*$/m.exec(dockerfile)?.[1];
  const sha256 = /echo "([a-f0-9]{64}) \*redis\.tar\.gz"/.exec(dockerfile)?.[1];

  if (!version) {
    throw new Error(
      `${DOCKERFILE} no longer declares "ARG REDIS_VERSION=<version>", so the freshness check cannot see the embedded Redis pin.`,
    );
  }
  if (!sha256) {
    throw new Error(
      `${DOCKERFILE} no longer carries the inline sha256 for redis.tar.gz, so the freshness check cannot prove the version and checksum still move together.`,
    );
  }
  return { version, sha256 };
}

/** Returns [major, minor, patch] for a stable tag, or null for anything else. */
export function parseVersion(tag) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(tag.trim());
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

function stableParts(release) {
  if (release.draft === true || release.prerelease === true) return null;
  return parseVersion(release.tag_name ?? "");
}

/** Newest non-draft, non-prerelease release, compared as numbers. */
export function newestStable(releases) {
  let newest = null;
  for (const release of releases) {
    const parts = stableParts(release);
    if (!parts) continue;
    if (!newest || compareVersions(parts, newest.parts) > 0) {
      newest = { tag: release.tag_name.trim().replace(/^v/, ""), parts };
    }
  }
  return newest;
}

/**
 * Newest stable patch in the pinned major.minor line. Redis keeps shipping
 * security fixes to older series after a new minor exists, so that patch is
 * often the smallest safe move and worth naming separately.
 */
export function newestInSeries(releases, pinnedParts) {
  let newest = null;
  for (const release of releases) {
    const parts = stableParts(release);
    if (!parts || parts[0] !== pinnedParts[0] || parts[1] !== pinnedParts[1]) continue;
    if (!newest || compareVersions(parts, newest.parts) > 0) {
      newest = { tag: release.tag_name.trim().replace(/^v/, ""), parts };
    }
  }
  return newest;
}

export function checkFreshness(pin, releases) {
  const pinnedParts = parseVersion(pin.version);
  if (!pinnedParts) {
    return { status: "unreadable-pin", pinned: pin.version };
  }

  const newest = newestStable(releases);
  if (!newest) {
    return { status: "no-stable-release", pinned: pin.version };
  }

  const series = newestInSeries(releases, pinnedParts);
  return {
    status: compareVersions(pinnedParts, newest.parts) < 0 ? "stale" : "current",
    pinned: pin.version,
    latest: newest.tag,
    sameSeries: series?.tag ?? null,
  };
}

function bumpInstructions(result) {
  return [
    `The embedded Redis pin is behind upstream: docker/Dockerfile pins ${result.pinned}, newest stable redis/redis is ${result.latest}.`,
    result.sameSeries
      ? `Newest patch in the pinned ${result.pinned.split(".").slice(0, 2).join(".")} line: ${result.sameSeries}.`
      : "",
    `Bump ARG REDIS_VERSION and replace the inline sha256 literal in the same commit with the checksum of`,
    `https://github.com/redis/redis/releases/download/<version>/redis-full.tar.gz. They are coupled on purpose:`,
    "the checksum is a literal so --build-arg cannot override the supply-chain pin.",
    "Then rebuild the image, so the LG_PAGE assertion re-checks the jemalloc page size that #734 fixed.",
  ]
    .filter(Boolean)
    .join("\n");
}

async function fetchReleases() {
  const headers = {
    accept: "application/vnd.github+json",
    "user-agent": "snapotter-embedded-redis-freshness (+https://github.com/snapotter-hq/SnapOtter)",
  };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const response = await fetch(RELEASES_URL, { headers });
  if (!response.ok) throw new Error(`GitHub releases API answered ${response.status}`);
  const releases = await response.json();
  if (!Array.isArray(releases)) throw new Error("GitHub releases API did not return an array");
  return releases;
}

function writeSummary(result) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "## Embedded Redis freshness",
      "",
      "| Pinned | Newest stable | Newest in pinned series | Result |",
      "| --- | --- | --- | --- |",
      `| ${result.pinned} | ${result.latest} | ${result.sameSeries ?? "n/a"} | ${result.status} |`,
      "",
    ].join("\n"),
  );
}

async function main() {
  const pin = parseRedisPin(readFileSync(path.resolve(DOCKERFILE), "utf8"));

  let releases;
  try {
    releases = await fetchReleases();
  } catch (error) {
    // Unreachable is a warning, matching the stats-freshness split: the next
    // run heals it, and a red scheduled run should mean real drift.
    console.warn(
      `::warning::Could not read redis/redis releases (${error instanceof Error ? error.message : error}); the embedded Redis pin ${pin.version} could not be compared.`,
    );
    return;
  }

  const result = checkFreshness(pin, releases);

  if (result.status === "unreadable-pin") {
    console.error(
      `::error::Could not parse REDIS_VERSION="${result.pinned}" in ${DOCKERFILE} as major.minor.patch.`,
    );
    process.exitCode = 1;
    return;
  }
  if (result.status === "no-stable-release") {
    console.warn(
      "::warning::redis/redis returned no stable release; the embedded Redis pin could not be compared.",
    );
    return;
  }

  writeSummary(result);

  if (result.status === "stale") {
    console.error(
      `::error::Embedded Redis pin ${result.pinned} is behind the newest stable redis/redis release (${result.latest}); see the notes below.`,
    );
    console.error(bumpInstructions(result));
    process.exitCode = 1;
    return;
  }

  console.log(
    `Embedded Redis ${result.pinned} matches or leads the newest stable redis/redis release (${result.latest}).`,
  );
}

/** Realpath both sides: through a symlink the plain paths differ and main() would silently never run. */
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  });
}
