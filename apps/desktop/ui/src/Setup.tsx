import { useEffect, useState } from "react";
import emblem from "../../../web/public/logo-512.png";
import type { DesktopStrings } from "./i18n.js";
import type { ShellState } from "./tauri.js";
import {
  estimate,
  fill,
  formatEta,
  formatPercent,
  formatSize,
  setupAnalytics,
  unpackPercent,
} from "./text.js";

type Step = "check" | "download" | "unpack" | "start";
const STEPS: Step[] = ["check", "download", "unpack", "start"];
const FEATURE_ROTATE_MS = 6000;

function stepOf(state: ShellState): Step {
  switch (state.phase) {
    case "downloading":
    case "verifying":
      return "download";
    case "unpacking":
      return "unpack";
    case "starting":
      return "start";
    default:
      return "check";
  }
}

function stepState(i: number, current: number): "done" | "current" | "todo" {
  if (i < current) return "done";
  return i === current ? "current" : "todo";
}

function Progress({ state, t, locale }: { state: ShellState; t: DesktopStrings; locale: string }) {
  const current = STEPS.indexOf(stepOf(state));
  let fraction: number | null = null;
  let label: string = t.progress.checking;
  let detail = "";
  let unpacked: number | null = null;
  if (state.phase === "downloading") {
    fraction = state.total > 0 ? state.done / state.total : 0;
    label = fill(t.progress.downloaded, {
      done: formatSize(state.done, t.units, locale),
      total: formatSize(state.total, t.units, locale),
    });
    const speed = fill(t.progress.speed, {
      speed: formatSize(state.bytes_per_sec, t.units, locale),
    });
    const eta =
      state.bytes_per_sec > 0
        ? formatEta((state.total - state.done) / state.bytes_per_sec, t.time)
        : "";
    detail = eta ? `${speed} · ${fill(t.progress.remaining, { time: eta })}` : speed;
  } else if (state.phase === "verifying") {
    label = t.progress.verifying;
  } else if (state.phase === "unpacking") {
    fraction = state.total > 0 ? state.done / state.total : null;
    unpacked = unpackPercent(state.done, state.total);
    label = t.progress.unpacking;
  } else if (state.phase === "starting") {
    label = t.progress.starting;
    detail = state.cold ? t.progress.firstStart : "";
  }
  const percent = unpacked ?? (fraction === null ? undefined : Math.round(fraction * 100));
  return (
    <div data-testid="setup-progress">
      <ol className="steps">
        {STEPS.map((s, i) => (
          <li key={s} data-testid={`setup-step-${s}`} data-state={stepState(i, current)}>
            {t.steps[s]}
          </li>
        ))}
      </ol>
      <div
        className="bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div
          className={fraction === null ? "fill indeterminate" : "fill"}
          style={fraction === null ? undefined : { transform: `scaleX(${fraction})` }}
        />
      </div>
      <p className="mono">
        {label}
        {unpacked !== null && (
          // The card is a live region, so a screen reader would read out every
          // step. The bar's aria-valuenow has the same number on request.
          <span aria-hidden="true" data-testid="unpack-percent">
            {` · ${formatPercent(unpacked, locale)}`}
          </span>
        )}
      </p>
      {detail && <p className="mono muted">{detail}</p>}
    </div>
  );
}

function Features({ t }: { t: DesktopStrings }) {
  const cards: [string, string][] = [
    [t.features.privateTitle, t.features.privateBody],
    [t.features.toolsTitle, t.features.toolsBody],
    [t.features.batchTitle, t.features.batchBody],
    [t.features.aiTitle, t.features.aiBody],
  ];
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => (n + 1) % cards.length), FEATURE_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [cards.length]);
  const [title, body] = cards[i];
  // The key remounts the card so its fade-in runs on every change.
  return (
    <aside className="feature" key={i}>
      <h2>{title}</h2>
      <p>{body}</p>
    </aside>
  );
}

export function Setup({
  state,
  t,
  locale,
  analytics,
  onAnalytics,
  onStart,
}: {
  state: ShellState;
  t: DesktopStrings;
  locale: string;
  /** The box as the user left it, or null while it is untouched. */
  analytics: boolean | null;
  onAnalytics: (share: boolean) => void;
  onStart: (analytics: boolean) => void;
}) {
  const saved = setupAnalytics(state.phase === "needs_setup" ? state.analytics_saved : null);
  const share = saved.locked ? saved.checked : (analytics ?? saved.checked);
  const notes = t.notes as Record<string, string>;
  return (
    <main className="screen">
      <section className="card" aria-live="polite">
        <img className="emblem-small" src={emblem} alt="" />
        {state.phase === "needs_setup" ? (
          <>
            <h1>{state.is_upgrade ? t.setup.upgradeHeading : t.setup.heading}</h1>
            <p>
              {fill(state.is_upgrade ? t.setup.upgradeIntro : t.setup.intro, {
                download: estimate(state.download_bytes, t.units, locale),
                disk: estimate(state.disk_bytes, t.units, locale),
              })}
            </p>
            {state.ram_short && <p className="note">{t.setup.ramShort}</p>}
            {state.notes.map((key) =>
              notes[key] ? (
                <p key={key} className="note">
                  {notes[key]}
                </p>
              ) : null,
            )}
            {!state.is_upgrade && (
              <label className="check">
                <input
                  type="checkbox"
                  data-testid="setup-analytics-checkbox"
                  checked={share}
                  disabled={saved.locked}
                  onChange={(e) => onAnalytics(e.target.checked)}
                />
                <span>
                  {t.setup.analytics}
                  <small>{t.setup.analyticsHint}</small>
                </span>
              </label>
            )}
            <button
              type="button"
              className="primary"
              data-testid="setup-start"
              onClick={() => onStart(share)}
            >
              {t.setup.start}
            </button>
          </>
        ) : (
          <>
            <h1>{t.setup.heading}</h1>
            <Progress state={state} t={t} locale={locale} />
          </>
        )}
      </section>
      {state.phase !== "needs_setup" && <Features t={t} />}
    </main>
  );
}
