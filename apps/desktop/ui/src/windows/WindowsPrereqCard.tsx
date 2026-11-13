import { useState } from "react";
import type { DesktopStrings } from "../i18n.js";
import { shell } from "../tauri.js";
import { fill } from "../text.js";
import type { WindowsPrereqView } from "./prereq-view.js";

const NUMERIC_VARS = ["available", "needed", "suggested"];

function localVars(vars: Record<string, string>, locale: string): Record<string, string> {
  const out = { ...vars };
  for (const key of NUMERIC_VARS) {
    const raw = vars[key];
    if (raw === undefined) continue;
    const digits = raw.split(".")[1]?.length ?? 0;
    out[key] = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(Number(raw));
  }
  return out;
}

export function WindowsPrereqCard({
  view,
  t,
  locale,
  busy,
}: {
  view: WindowsPrereqView;
  t: DesktopStrings;
  locale: string;
  /** A run_prereq is in flight (the shell is in prereq_running). */
  busy: boolean;
}) {
  const strings = t.windows as Record<string, string>;
  const vars = localVars(view.vars, locale);
  const text = (key: string) => fill(strings[key] ?? key, vars);
  const [consent, setConsent] = useState(false);
  const decline = async () => {
    try {
      await shell.wslMemoryDecline();
    } finally {
      // The check runs again either way; a failed decline shows the card again.
      await shell.retry();
    }
  };
  return (
    <main className="screen">
      <section className="card" data-testid={view.testId} aria-live="polite">
        <h1>{text(view.title)}</h1>
        {view.body.map((key) => (
          <p key={key} className={key === "wslDeclined" ? "note" : undefined}>
            {text(key)}
          </p>
        ))}
        {view.code.length > 0 && (
          <pre dir="ltr">
            <code>{view.code.join("\n")}</code>
          </pre>
        )}
        {view.consent && (
          <label className="check">
            <input
              type="checkbox"
              data-testid="wsl-memory-consent"
              checked={consent}
              disabled={busy}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>{text(view.consent)}</span>
          </label>
        )}
        {busy && <p className="muted">{text("working")}</p>}
        <div className="row">
          {view.action && (
            <button
              type="button"
              className="primary"
              data-testid={view.action.testId}
              disabled={busy || (view.consent !== null && !consent)}
              onClick={() => shell.runPrereq()}
            >
              {text(view.action.label)}
            </button>
          )}
          {view.later && (
            <button
              type="button"
              className="secondary"
              data-testid={view.later.testId}
              disabled={busy}
              onClick={() => shell.quit()}
            >
              {text(view.later.label)}
            </button>
          )}
          {view.decline && (
            <button
              type="button"
              className="secondary"
              data-testid={view.decline.testId}
              disabled={busy}
              onClick={decline}
            >
              {text(view.decline.label)}
            </button>
          )}
          {view.recheck && (
            <button
              type="button"
              className="primary"
              data-testid={view.recheck.testId}
              onClick={() => shell.retry()}
            >
              {text(view.recheck.label)}
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
