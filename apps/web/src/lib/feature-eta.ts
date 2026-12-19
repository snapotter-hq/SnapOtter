import type { TranslationKeys } from "@snapotter/shared";
import { format } from "@/lib/format";

/**
 * How much of a bundle install's remaining time can be measured, shared by the
 * Settings panel and the tool-page prompt (#1050). Both used to extrapolate
 * percent over a start clock, which read "less than a minute" after a reload
 * (the clock restarted) and through every post-download stage (the percent is
 * a stage marker there, not a measure of work done).
 */

export function formatTimeRemaining(ms: number, t: TranslationKeys, locale: string): string {
  if (ms < 60000) return t.features.lessThanMinute;
  const mins = Math.round(ms / 60000);

  let rule = "other";
  try {
    rule = new Intl.PluralRules(locale).select(mins);
  } catch (err) {
    // If the locale is invalid or unsupported, fallback to default 'other' behavior
    console.error(`Invalid locale for PluralRules: ${locale}`, err);
  }

  if (rule === "one" && t.features.oneMinuteLeft) return format(t.features.oneMinuteLeft, { mins });
  if (rule === "two" && t.features.minutesLeftTwo)
    return format(t.features.minutesLeftTwo, { mins });
  if (rule === "few" && t.features.minutesLeftFew)
    return format(t.features.minutesLeftFew, { mins });
  return format(t.features.minutesLeft, { mins });
}

/** One observed (time, bytes) point from an install progress frame. */
export interface ByteSample {
  at: number;
  bytes: number;
}

/**
 * Only this much recent transfer feeds the rate. The installer frames every
 * 32 MB or every 5 s while bytes arrive, so a running download always has
 * several samples inside it.
 */
export const ETA_WINDOW_MS = 20_000;

/** A fast link frames every 32 MB; keep the history bounded even then. */
const MAX_BYTE_SAMPLES = 64;

/**
 * Append a download observation, dropping anything outside the window and any
 * update that did not move the byte count. The status poll re-reads the
 * server's current frame every 3 s, and counting those repeats would stretch
 * the window's elapsed time while the bytes stood still, which reads as a
 * slower transfer than it is.
 */
export function pushByteSample(samples: readonly ByteSample[], sample: ByteSample): ByteSample[] {
  const last = samples[samples.length - 1];
  if (last && sample.bytes <= last.bytes) return samples as ByteSample[];
  const next = [...samples, sample].filter((entry) => entry.at >= sample.at - ETA_WINDOW_MS);
  return next.slice(-MAX_BYTE_SAMPLES);
}

/**
 * Milliseconds left at the current byte rate, or null when the frames do not
 * describe a running download: no total, fewer than two samples still inside
 * the window, or no forward movement since the first one.
 */
export function estimateRemainingMs(
  samples: readonly ByteSample[],
  total: number | null | undefined,
  now: number,
): number | null {
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return null;
  const recent = samples.filter((entry) => entry.at >= now - ETA_WINDOW_MS);
  if (recent.length < 2) return null;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const elapsed = last.at - first.at;
  if (elapsed <= 0) return null;
  const rate = (last.bytes - first.bytes) / elapsed;
  if (!(rate > 0)) return null;
  return Math.max(0, (total - last.bytes) / rate);
}
