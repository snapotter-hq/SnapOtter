// Compares the landing page's hardcoded stat fallbacks with the live figures.
//
// The fallbacks only matter on an outage day, so drift is invisible until the
// upstream is down and the site silently ships a number that is months out of
// date. `pnpm --filter @snapotter/landing check:stats` and the daily Stats
// Fallback Freshness workflow run this so that drift surfaces as a red check
// instead. See #1113.
//
// Failure split matches stats.ts: an unreachable source (network error, non-2xx)
// is a warning and does not fail, because it heals on its own and would
// otherwise fail the check on a bad network day. A source that answers 2xx but
// no longer carries the figure is a broken contract, and a fallback more than
// DRIFT_LIMIT away from a live figure is stale. Both fail.
import { appendFileSync } from "node:fs";
import {
  DOCKER_FALLBACK,
  DRIFT_LIMIT,
  fallbackIsStale,
  GHCR_FALLBACK,
  probeDockerPulls,
  probeGhcrPulls,
  probeStarCount,
  STAR_FALLBACK,
} from "../src/lib/stats.ts";

const sources = [
  { name: "GitHub stars", fallback: STAR_FALLBACK, probe: probeStarCount },
  { name: "Docker Hub pulls", fallback: DOCKER_FALLBACK, probe: probeDockerPulls },
  { name: "GHCR downloads", fallback: GHCR_FALLBACK, probe: probeGhcrPulls },
];

const rows = [];
let failed = false;

for (const source of sources) {
  let outcome;
  try {
    outcome = await source.probe();
  } catch (err) {
    outcome = { status: "unreachable", reason: err instanceof Error ? err.message : "probe threw" };
  }

  if (outcome.status === "unreachable") {
    console.warn(
      `::warning::${source.name} was unreachable (${outcome.reason}); the fallback could not be compared.`,
    );
    rows.push(`| ${source.name} | skipped | ${outcome.reason} |`);
    continue;
  }

  if (outcome.status === "unreadable") {
    failed = true;
    console.error(
      `::error::${source.name} answered without its figure (${outcome.reason}). The markup contract broke; update apps/landing/src/lib/stats.ts.`,
    );
    rows.push(`| ${source.name} | broken contract | ${outcome.reason} |`);
    continue;
  }

  const drift = Math.abs(outcome.value - source.fallback) / outcome.value;
  const percent = `${(drift * 100).toFixed(1)}%`;
  if (fallbackIsStale(outcome.value, source.fallback)) {
    failed = true;
    console.error(
      `::error::${source.name} fallback ${source.fallback.toLocaleString()} is ${percent} from the live ${outcome.value.toLocaleString()} (limit ${DRIFT_LIMIT * 100}%). Refresh the constant in apps/landing/src/lib/stats.ts.`,
    );
    rows.push(
      `| ${source.name} | stale (${percent} off) | live ${outcome.value.toLocaleString()} |`,
    );
  } else {
    console.log(
      `${source.name}: live ${outcome.value.toLocaleString()}, fallback ${source.fallback.toLocaleString()} (${percent} off).`,
    );
    rows.push(
      `| ${source.name} | fresh (${percent} off) | live ${outcome.value.toLocaleString()} |`,
    );
  }
}

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `## Stat fallback freshness (limit ${DRIFT_LIMIT * 100}%)`,
      "",
      "| Source | Result | Detail |",
      "| --- | --- | --- |",
      ...rows,
      "",
    ].join("\n"),
  );
}

if (failed) {
  console.error("Stat fallbacks are stale or a source broke its contract. See the lines above.");
  process.exitCode = 1;
}
