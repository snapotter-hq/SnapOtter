// Shared, build-time stats for the landing page (GitHub stars + image pulls).
// The landing site has no framework runtime, so these are fetched in Astro
// frontmatter at build time and refreshed by a scheduled rebuild. Both
// fetchers degrade to a maintained constant if the upstream API is unreachable
// (or rate-limited), so a build never ships an empty number.
//
// Node-only: this module writes a build-time report under .astro/ and must
// never reach a client bundle. scripts/build.mjs turns that report into a
// failed build, so a fallback that stands in for a live figure cannot ship
// unnoticed. See #1113.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// ghcr.io exposes no pull-count API. The REST packages endpoint does answer
// for this account (under /users, not the /orgs path an earlier comment here
// blamed for the 404: snapotter-hq is a user), but the response carries no
// download field at all. The total exists only on the package page, so it is
// parsed out of that markup at build time by parseGhcrDownloads below.
//
// This was a hand-copied constant until 2026-09-12, and it drifted every time:
// 36,000 against a real number more than twice that, then 122,000 against
// 176,180. A scheduled rebuild cannot refresh a number no build ever reads.
const GHCR_PACKAGE_URL =
  "https://github.com/users/snapotter-hq/packages/container/package/snapotter";

// Fallbacks for when an upstream fetch fails. These are a safety net, not a
// source of truth: a successful build overwrites them with live values, and the
// scheduled rebuild keeps that fresh. Because formatPulls rounds DOWN and adds
// "+", a stale constant understates rather than overstates, so a degraded build
// is never a false claim, just a quieter one.
//
// Refreshed 2026-12-08 against the live APIs, which had drifted about 30% since
// the previous refresh. A build that has to use one of these now says so on the
// Actions run summary, and scripts/check-stats-freshness.mjs fails when a
// fallback drifts past DRIFT_LIMIT, so the constants cannot age out silently
// again. Re-run `pnpm --filter @snapotter/landing check:stats` after editing
// them.
export const GHCR_FALLBACK = 395_000; // live 2026-12-08: 395,795
export const STAR_FALLBACK = 3_070; // live 2026-12-08: 3,077
export const DOCKER_FALLBACK = 1_029_000; // live 2026-12-08: 1,029,677

const GITHUB_REPO = "snapotter-hq/SnapOtter";
const DOCKERHUB_REPO = "snapotter/snapotter";

/**
 * How far a fallback may sit from the live figure before it is stale. A failed
 * fetch ships the fallback, so it has to stay believable on an outage day. The
 * scheduled freshness check fails past this distance.
 */
export const DRIFT_LIMIT = 0.25;

export function fallbackIsStale(live: number, fallback: number, limit = DRIFT_LIMIT): boolean {
  if (!Number.isFinite(live) || live <= 0 || !Number.isFinite(fallback)) return false;
  return Math.abs(live - fallback) / live > limit;
}

export interface StatsProblem {
  source: string;
  reason: string;
  fallback: number;
  /** "error" means the source answered without its figure; "warning" is transient. */
  severity: "warning" | "error";
}

const problems: StatsProblem[] = [];

/**
 * Announce that a build is shipping a hardcoded constant instead of a live
 * figure. The fetches used to swallow every failure, so a rate-limited or down
 * upstream produced a quietly wrong number with nothing in the log to show for
 * it. That is how the fallbacks drifted ~55% out of date unnoticed.
 *
 * Unreachable is a warning: the next scheduled rebuild heals it. Unreadable is
 * an error: the source answered but the figure was gone, so the constant is
 * about to freeze in place. scripts/build.mjs reads the report and fails the
 * build on the error case.
 */
function warnStale(
  source: string,
  reason: string,
  value: number,
  severity: StatsProblem["severity"],
): void {
  problems.push({ source, reason, fallback: value, severity });
  console.warn(
    `[stats] ${source} unavailable (${reason}); falling back to the hardcoded ${value.toLocaleString()}. ` +
      "This figure is probably stale; refresh the constant in apps/landing/src/lib/stats.ts.",
  );
  persistProblems();
}

function persistProblems(): void {
  const path = process.env.STATS_REPORT_PATH;
  if (!path) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ problems }, null, 2)}\n`);
  } catch (err) {
    console.warn(
      `[stats] could not write the stats report to ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Problems recorded so far. Empty outside a build that had to fall back. */
export function getStatsProblems(): readonly StatsProblem[] {
  return problems;
}

/** Compact integer formatting: 1720 -> "1.7k", 2_300_000 -> "2.3M". */
export function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return n.toString();
}

/**
 * Image-pull formatting, rounded DOWN so the figure stays conservative:
 * nearest 10K below 1M (140_801 -> "140K+"), nearest 0.1M at/above 1M
 * (1_250_000 -> "1.2M+").
 */
export function formatPulls(total: number): string {
  if (total >= 1_000_000) return `${Math.floor(total / 100_000) / 10}M+`;
  return `${Math.floor(total / 10_000) * 10}K+`;
}

/**
 * Pull the exact GHCR download total out of the package page.
 *
 * The page renders the rounded figure as text ("176K") and keeps the real
 * number in the heading's title attribute, so the match is anchored on the
 * "Total downloads" label rather than on the markup around it: the Issues
 * counter directly above uses the identical `<h3 title="...">` shape, and a
 * looser pattern reports the issue count as downloads.
 *
 * Returns undefined rather than a guess when the label, the heading, or the
 * title attribute is missing, which is what a GitHub redesign looks like from
 * here. The caller then falls back to the constant and reports an error.
 */
export function parseGhcrDownloads(html: string): number | undefined {
  const match = html.match(/Total downloads<\/span>\s*<h3[^>]*\stitle="(\d+)"/);
  if (!match) return undefined;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : undefined;
}

/**
 * What a stat source said. A live figure is used as-is. An unreachable source
 * (network error, non-2xx) is transient and heals on the next rebuild. An
 * unreadable one answered 2xx but the figure was gone, which means the markup
 * contract broke and no retry fixes it.
 */
export type StatOutcome =
  | { status: "live"; value: number }
  | { status: "unreachable"; reason: string }
  | { status: "unreadable"; reason: string };

export async function probeStarCount(): Promise<StatOutcome> {
  try {
    const token = process.env.GITHUB_TOKEN;
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "SnapOtter-Landing",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) return { status: "unreachable", reason: `HTTP ${res.status}` };
    const data = await res.json().catch(() => undefined);
    if (data === undefined) return { status: "unreadable", reason: "response was not JSON" };
    return typeof data.stargazers_count === "number"
      ? { status: "live", value: data.stargazers_count }
      : { status: "unreadable", reason: "response missing stargazers_count" };
  } catch (err) {
    return { status: "unreachable", reason: err instanceof Error ? err.message : "fetch threw" };
  }
}

export async function probeDockerPulls(): Promise<StatOutcome> {
  try {
    const res = await fetch(`https://hub.docker.com/v2/repositories/${DOCKERHUB_REPO}/`);
    if (!res.ok) return { status: "unreachable", reason: `HTTP ${res.status}` };
    const data = await res.json().catch(() => undefined);
    if (data === undefined) return { status: "unreadable", reason: "response was not JSON" };
    return typeof data.pull_count === "number" && data.pull_count > 0
      ? { status: "live", value: data.pull_count }
      : { status: "unreadable", reason: "response missing pull_count" };
  } catch (err) {
    return { status: "unreachable", reason: err instanceof Error ? err.message : "fetch threw" };
  }
}

export async function probeGhcrPulls(): Promise<StatOutcome> {
  try {
    const res = await fetch(GHCR_PACKAGE_URL, { headers: { "User-Agent": "SnapOtter-Landing" } });
    if (!res.ok) return { status: "unreachable", reason: `HTTP ${res.status}` };
    const total = parseGhcrDownloads(await res.text());
    return total !== undefined
      ? { status: "live", value: total }
      : { status: "unreadable", reason: "response missing the Total downloads figure" };
  } catch (err) {
    return { status: "unreachable", reason: err instanceof Error ? err.message : "fetch threw" };
  }
}

// Both stats are read from Astro frontmatter, and Navbar/TrustSignals render on
// every page, so an un-memoized fetch fires once PER PAGE: ~800 GitHub calls per
// full build. That blows through the unauthenticated 60 req/hr limit almost
// immediately, and GitHub starts returning 403, so early pages got the live
// count while every later page silently baked in the fallback and the site
// shipped two different star numbers. Caching the promise (not the value) means
// concurrent page renders share one in-flight request per build.
let starCountPromise: Promise<number> | undefined;
let imagePullsPromise: Promise<{ total: number; display: string }> | undefined;

/**
 * GitHub star count, fetched once per build. Sends an Authorization header when
 * GITHUB_TOKEN is set (CI), lifting the unauthenticated 60 req/hr limit that
 * otherwise pins the count to the fallback. Returns STAR_FALLBACK on failure.
 */
export function getStarCount(): Promise<number> {
  starCountPromise ??= fetchStarCount();
  return starCountPromise;
}

async function fetchStarCount(): Promise<number> {
  const outcome = await probeStarCount();
  if (outcome.status === "live") return outcome.value;
  warnStale(
    "GitHub stars",
    outcome.reason,
    STAR_FALLBACK,
    outcome.status === "unreadable" ? "error" : "warning",
  );
  return STAR_FALLBACK;
}

/**
 * Total image pulls across both registries, fetched once per build. Each half
 * degrades to its own constant if that upstream is unreachable, so a partial
 * outage costs one registry's freshness rather than the whole figure.
 */
export function getImagePulls(): Promise<{ total: number; display: string }> {
  imagePullsPromise ??= fetchImagePulls();
  return imagePullsPromise;
}

async function fetchImagePulls(): Promise<{ total: number; display: string }> {
  // One registry being down must not cost the other its live number.
  const [dockerPulls, ghcrPulls] = await Promise.all([fetchDockerPulls(), fetchGhcrPulls()]);
  const total = dockerPulls + ghcrPulls;
  return { total, display: formatPulls(total) };
}

async function fetchDockerPulls(): Promise<number> {
  const outcome = await probeDockerPulls();
  if (outcome.status === "live") return outcome.value;
  warnStale(
    "Docker Hub pulls",
    outcome.reason,
    DOCKER_FALLBACK,
    outcome.status === "unreadable" ? "error" : "warning",
  );
  return DOCKER_FALLBACK;
}

async function fetchGhcrPulls(): Promise<number> {
  const outcome = await probeGhcrPulls();
  if (outcome.status === "live") return outcome.value;
  warnStale(
    "GHCR downloads",
    outcome.reason,
    GHCR_FALLBACK,
    outcome.status === "unreadable" ? "error" : "warning",
  );
  return GHCR_FALLBACK;
}
