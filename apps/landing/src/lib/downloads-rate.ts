// An average download rate measured from two real, dated totals, so the hero
// counter can move between the daily rebuilds that refresh the real number.

/**
 * A real total read from the live APIs (Docker Hub 1,029,677 plus GHCR 395,795 on
 * 2026-12-08, the same readings the fallbacks in stats.ts were refreshed from).
 * Pinned to noon UTC because the day was recorded without a time.
 * Refresh both fields together whenever the fallbacks in stats.ts are refreshed.
 */
export const DOWNLOADS_BASELINE = {
  at: Date.UTC(2026, 11, 8, 12),
  total: 1_029_677 + 395_795,
} as const;

const DAY_MS = 86_400_000;
// A rate over less than this is dominated by rounding in the baseline time.
const MIN_WINDOW_MS = 3 * DAY_MS;
// Sanity ceiling, far above anything the real figures produce: a bad total or
// baseline must not turn into a counter that races.
const MAX_RATE_PER_SECOND = 5;

/**
 * Average downloads per second between the baseline and now, or 0 when there is
 * no trustworthy rate (window too short, total not above the baseline).
 */
export function downloadsPerSecond(total: number, now: number): number {
  const windowMs = now - DOWNLOADS_BASELINE.at;
  const gained = total - DOWNLOADS_BASELINE.total;
  if (windowMs < MIN_WINDOW_MS || gained <= 0) return 0;
  return Math.min(gained / (windowMs / 1000), MAX_RATE_PER_SECOND);
}
