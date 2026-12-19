// Build-time GitHub star count for the docs navbar. Fetched in Node during the
// VitePress build (never from the browser), so the docs site makes no per-page
// request to api.github.com. Mirrors the landing site's probe in
// apps/landing/src/lib/stats.ts: sends an Authorization header when GITHUB_TOKEN
// is set (CI) to lift the 60 req/hr unauthenticated limit, and degrades to a
// maintained constant so a build never ships an empty count.
//
// The outcome split is the landing guard from #1113. An unreachable or
// rate-limited source is transient: warn and ship the constant, so a docs
// deploy never fails on a bad network day. A source that answers 2xx without
// `stargazers_count` broke the API contract, which no retry fixes, so the load
// throws and the build fails instead of quietly freezing the constant.

const GITHUB_REPO = "snapotter-hq/SnapOtter";

// Fallback used when the upstream fetch fails. Keep in step with STAR_FALLBACK
// in apps/landing/src/lib/stats.ts; the unit test fails when the two drift.
// Live on 2026-12-08: 3,077. The daily Stats Fallback Freshness workflow checks
// the landing copy against the live figure.
export const STAR_FALLBACK = 3_070;

export interface GitHubStarsData {
  /** Compact star count for display, e.g. "1.7k". */
  display: string;
}

/** Compact integer formatting: 1720 -> "1.7k", 2_300_000 -> "2.3M". */
export function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return n.toString();
}

/**
 * What the GitHub API said. A live figure is used as-is. An unreachable source
 * (network error, non-2xx) is transient and heals on the next build. An
 * unreadable one answered 2xx but the figure was gone, which means the response
 * contract broke.
 */
export type StarOutcome =
  | { status: "live"; value: number }
  | { status: "unreachable"; reason: string }
  | { status: "unreadable"; reason: string };

export async function probeStarCount(): Promise<StarOutcome> {
  try {
    const token = process.env.GITHUB_TOKEN;
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "SnapOtter-Docs",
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

/**
 * Resolve the count the navbar renders. A transient failure warns with the same
 * shape as the landing build and ships STAR_FALLBACK; a broken response
 * contract throws so `pnpm docs:build` exits nonzero. Both used to be a silent
 * fallback, which is how this constant went stale unnoticed (#5725).
 */
export async function loadStarCount(): Promise<number> {
  const outcome = await probeStarCount();
  if (outcome.status === "live") return outcome.value;

  if (outcome.status === "unreadable") {
    throw new Error(
      `[docs-stats] GitHub stars answered without its figure (${outcome.reason}); the navbar would ship the hardcoded ${STAR_FALLBACK.toLocaleString()}. ` +
        "This is a broken response contract, not an outage. Fix the probe in apps/docs/.vitepress/theme/github-stars.ts before publishing.",
    );
  }

  console.warn(
    `[docs-stats] GitHub stars unavailable (${outcome.reason}); falling back to the hardcoded ${STAR_FALLBACK.toLocaleString()}. ` +
      "This figure is probably stale; refresh STAR_FALLBACK in apps/docs/.vitepress/theme/github-stars.ts.",
  );
  return STAR_FALLBACK;
}
