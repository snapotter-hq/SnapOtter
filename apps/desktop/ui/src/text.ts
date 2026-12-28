// Pure text helpers for the setup page. No imports, so tests/unit/desktop
// can load them without React or Vite.

export type Units = { mb: string; gb: string };
export type TimeUnits = { seconds: string; minutes: string };

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/gu, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

function number(locale: string, value: number, digits: number): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

/**
 * Setup copy and every "needed" figure: decimal GB rounded up to the next
 * 0.5 (spike A5's rule), so the setup and disk cards quote the same number.
 */
export function estimate(bytes: number, units: Units, locale: string): string {
  return fill(units.gb, { n: number(locale, Math.ceil(bytes / 5e8) * 0.5, 1) });
}

/** Live progress: MB below 1 GB, GB with one decimal (rounded down) above. */
export function formatSize(bytes: number, units: Units, locale: string): string {
  if (bytes >= 1e9) return fill(units.gb, { n: number(locale, Math.floor(bytes / 1e8) / 10, 1) });
  return fill(units.mb, { n: number(locale, Math.round(bytes / 1e6), 0) });
}

/**
 * Whole percent unpacked, rounded down, or null when the size isn't known.
 * It stops at 99: the last byte is followed by a flush or a mount, and the
 * phase changes once those are done.
 */
export function unpackPercent(done: number, total: number): number | null {
  return total > 0 ? Math.min(99, Math.floor((done * 100) / total)) : null;
}

export function formatPercent(percent: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent" }).format(percent / 100);
}

/** The locale's decimal separator, for the native disk warning's free-space figure. */
export function decimalSeparator(locale: string): string {
  const part = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal");
  return part?.value ?? ".";
}

/** What the Rust side needs to render "{n} GB" in the page's locale. */
export function diskUnitFields(units: Units, locale: string) {
  return { diskUnitGb: units.gb, decimalSeparator: decimalSeparator(locale) };
}

/**
 * The setup card's analytics box. Once a Start has saved a choice the
 * supervisor keeps it, so the box shows that choice and can't be changed
 * here (Settings can).
 */
export function setupAnalytics(saved: boolean | null): { checked: boolean; locked: boolean } {
  return saved === null ? { checked: true, locked: false } : { checked: saved, locked: true };
}

export function formatEta(seconds: number, time: TimeUnits): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 90) return fill(time.seconds, { n: Math.ceil(seconds) });
  return fill(time.minutes, { n: Math.ceil(seconds / 60) });
}

export function pickLocale(preferred: readonly string[], supported: readonly string[]): string {
  for (const pref of preferred) {
    const exact = supported.find((s) => s.toLowerCase() === pref.toLowerCase());
    if (exact) return exact;
    const lang = pref.split("-")[0].toLowerCase();
    if (lang === "zh") return /-(tw|hk|mo|hant)/iu.test(pref) ? "zh-TW" : "zh-CN";
    if (lang === "pt" && supported.includes("pt-BR")) return "pt-BR";
    const base = supported.find((s) => s.toLowerCase() === lang);
    if (base) return base;
  }
  return "en";
}

export type FailureTitleKey =
  | "title"
  | "downloadTitle"
  | "verifyTitle"
  | "extractTitle"
  | "healthTitle"
  | "prereqTitle"
  | "crashedTitle"
  | "stopTitle"
  | "shellTooOldTitle"
  | "relaunchTitle"
  | "portalTitle";
export type FailureBodyKey =
  | "body"
  | "stopBody"
  | "shellTooOldBody"
  | "relaunchBody"
  | "portalBody";

const STAGE_TITLES: Record<string, FailureTitleKey> = {
  download: "downloadTitle",
  verify_sig: "verifyTitle",
  extract: "extractTitle",
  health_timeout: "healthTitle",
  prereq: "prereqTitle",
};

/**
 * Which desktop.failure strings a failed state shows. The code wins where it
 * needs its own words (a shell too old for the runtime can't be fixed by
 * trying again; a runtime that was Ready and then died didn't fail to
 * start). A `relaunch` failure happened before the supervisor started, so
 * Retry does nothing and the card asks to quit and reopen.
 * Otherwise the stage picks the title (state.rs FailedStage),
 * and the code is shown below it.
 */
export function failureCopy(
  stage: string,
  code: string,
  relaunch = false,
): { title: FailureTitleKey; body: FailureBodyKey } {
  if (relaunch) return { title: "relaunchTitle", body: "relaunchBody" };
  if (code === "shell_too_old") return { title: "shellTooOldTitle", body: "shellTooOldBody" };
  if (code === "runtime_stop_failed") return { title: "stopTitle", body: "stopBody" };
  if (code === "network_portal") return { title: "portalTitle", body: "portalBody" };
  if (code === "runtime_crashed") return { title: "crashedTitle", body: "body" };
  return { title: STAGE_TITLES[stage] ?? "title", body: "body" };
}

/**
 * A WSL step of Windows setup failed, so the card shows desktop.windows
 * copy instead of failure.prereqTitle, which names Linux's sandbox
 * permission. Every code the Windows backend fails a prerequisite with
 * starts with "wsl" (wsl_error, wsl_install_exit_*, wslconfig_*, ...).
 */
export function isWslSetupFailure(stage: string, code: string, relaunch = false): boolean {
  return !relaunch && stage === "prereq" && code.startsWith("wsl");
}
