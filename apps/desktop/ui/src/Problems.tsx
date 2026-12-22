import { type ReactNode, useEffect, useState } from "react";
import type { DesktopStrings } from "./i18n.js";
import { type ShellState, shell } from "./tauri.js";
import { estimate, failureCopy, fill, formatSize, isWslSetupFailure } from "./text.js";
import { windowsPrereqView } from "./windows/prereq-view.js";
import { WindowsPrereqCard } from "./windows/WindowsPrereqCard.js";

export function Diagnostics({ t, onBack }: { t: DesktopStrings; onBack?: () => void }) {
  const [tail, setTail] = useState("");
  const [report, setReport] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    shell.diagnostics(true).then(setTail, () => setTail(""));
    // Fetched ahead so Copy writes inside the click: a clipboard write that
    // waits on IPC first can lose the click's user activation.
    shell.diagnostics().then(setReport, () => setReport(""));
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report || (await shell.diagnostics()));
      setCopied(true);
    } catch {
      // The drawer's lines stay on screen to select by hand.
      setCopied(false);
    }
  };
  return (
    <details className="drawer" open>
      <summary>{t.diagnostics.title}</summary>
      <h3>{t.diagnostics.log}</h3>
      {/* Log lines read left to right in every locale; RTL reorders them. */}
      <pre className="log" dir="ltr">
        {tail || t.diagnostics.empty}
      </pre>
      <div className="row">
        <button type="button" className="secondary" data-testid="diagnostics-copy" onClick={copy}>
          {copied ? t.diagnostics.copied : t.diagnostics.copy}
        </button>
        <button
          type="button"
          className="secondary"
          data-testid="diagnostics-repair"
          onClick={() => shell.repair()}
        >
          {t.diagnostics.repair}
        </button>
        {onBack && (
          <button type="button" className="primary" data-testid="diagnostics-back" onClick={onBack}>
            {t.diagnostics.back}
          </button>
        )}
      </div>
      <p className="muted">{t.diagnostics.repairHint}</p>
    </details>
  );
}

function Card({
  title,
  children,
  error = false,
}: {
  title: string;
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <main className="screen">
      <section className="card" data-testid={error ? "setup-error" : undefined} aria-live="polite">
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}

const Retry = ({ t, className = "primary" }: { t: DesktopStrings; className?: string }) => (
  <button type="button" className={className} data-testid="retry" onClick={() => shell.retry()}>
    {t.failure.retry}
  </button>
);

export function Problem({
  state,
  t,
  locale,
}: {
  state: ShellState;
  t: DesktopStrings;
  locale: string;
}) {
  switch (state.phase) {
    case "needs_prereq":
    case "prereq_running": {
      const p = state.prereq;
      const windows = windowsPrereqView(
        p,
        state.phase === "needs_prereq" && state.declined ? "declined" : undefined,
      );
      if (windows) {
        return (
          <WindowsPrereqCard
            view={windows}
            t={t}
            locale={locale}
            busy={state.phase === "prereq_running"}
          />
        );
      }
      if (p.kind === "apparmor_policy") {
        const waiting = state.phase === "prereq_running";
        return (
          <Card title={t.prereq.sandboxTitle}>
            <p>{t.prereq.sandboxBody}</p>
            {state.phase === "needs_prereq" && state.declined && (
              <p className="note">{t.prereq.sandboxDeclined}</p>
            )}
            <button
              type="button"
              className="primary"
              data-testid="prereq-action"
              disabled={waiting}
              onClick={() => shell.runPrereq()}
            >
              {waiting ? t.prereq.sandboxWaiting : t.prereq.sandboxAction}
            </button>
          </Card>
        );
      }
      if (p.kind === "blocked" && p.code === "sandbox_policy_missing") {
        return (
          <Card title={t.prereq.policyMissingTitle}>
            <p>{t.prereq.policyMissingBody}</p>
            <p>
              <code dir="ltr">
                {`sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`}
              </code>
            </p>
            <Retry t={t} />
          </Card>
        );
      }
      if (p.kind === "blocked" && p.code === "unsupported_arch") {
        return (
          <Card title={t.prereq.unsupportedArchTitle}>
            <p>{t.prereq.unsupportedArchBody}</p>
          </Card>
        );
      }
      // A prerequisite this UI has no card for yet (a newer backend's).
      return (
        <Card title={t.failure.title} error>
          <p className="mono">
            {fill(t.failure.code, { code: p.kind === "blocked" ? p.code : p.kind })}
          </p>
          <Retry t={t} />
        </Card>
      );
    }
    case "paused":
      // The runtime stopped to free memory while the window was away. The
      // window coming back starts it too; the button is for when it doesn't.
      return (
        <Card title={t.paused.title}>
          <p>{t.paused.body}</p>
          <button
            type="button"
            className="primary"
            data-testid="paused-resume"
            onClick={() => shell.retry()}
          >
            {t.paused.resume}
          </button>
        </Card>
      );
    case "reboot_required":
      return (
        <Card title={t.prereq.rebootTitle}>
          <p>{t.prereq.rebootBody}</p>
        </Card>
      );
    case "port_busy":
      return (
        <Card title={fill(t.port.busyTitle, { port: state.port })}>
          <p>{t.port.busyBody}</p>
          <div className="row">
            <Retry t={t} />
            <button
              type="button"
              className="secondary"
              data-testid="port-use-new"
              onClick={() => shell.switchPort()}
            >
              {t.port.useNew}
            </button>
          </div>
          <p className="note">{t.port.useNewWarning}</p>
        </Card>
      );
    case "disk_low":
      // stopped: false is the preflight, or a download the disk filled up;
      // the supervisor keeps the partial file, so Retry resumes it.
      return (
        <Card title={t.disk.lowTitle} error>
          <p>
            {state.stopped
              ? fill(t.disk.stoppedBody, { free: formatSize(state.free_bytes, t.units, locale) })
              : fill(t.disk.lowBody, {
                  needed: estimate(state.needed_bytes, t.units, locale),
                  free: formatSize(state.free_bytes, t.units, locale),
                })}
          </p>
          <Retry t={t} />
        </Card>
      );
    case "failed": {
      if (isWslSetupFailure(state.stage, state.code, state.relaunch)) {
        return (
          <Card title={t.windows.failedTitle} error>
            <p>{t.windows.failedBody}</p>
            <p className="mono muted">{fill(t.failure.code, { code: state.code })}</p>
            <Retry t={t} />
            <Diagnostics t={t} />
          </Card>
        );
      }
      if (state.code === "reset_stop_failed") {
        return (
          <Card title={t.reset.failedTitle} error>
            <p>{t.reset.failedBody}</p>
            <p className="mono muted">{fill(t.failure.code, { code: state.code })}</p>
            <Retry t={t} />
            <Diagnostics t={t} />
          </Card>
        );
      }
      const copy = failureCopy(state.stage, state.code, state.relaunch);
      if (state.relaunch) {
        // The supervisor never started, so Retry and Repair have no one to
        // talk to; only a fresh launch gets past this.
        return (
          <Card title={t.failure[copy.title]} error>
            <p>{t.failure[copy.body]}</p>
            <p className="mono muted">{fill(t.failure.code, { code: state.code })}</p>
            <button
              type="button"
              className="primary"
              data-testid="quit"
              onClick={() => shell.quit()}
            >
              {t.menu.quit}
            </button>
          </Card>
        );
      }
      return (
        <Card title={t.failure[copy.title]} error>
          <p>{t.failure[copy.body]}</p>
          <p className="mono muted">{fill(t.failure.code, { code: state.code })}</p>
          {state.code === "shell_too_old" ? (
            // Trying again with the same app rarely helps, so the update leads.
            <div className="row">
              <button
                type="button"
                className="primary"
                data-testid="check-updates"
                onClick={() => shell.checkForUpdates()}
              >
                {t.menu.checkUpdates}
              </button>
              <Retry t={t} className="secondary" />
            </div>
          ) : (
            <Retry t={t} />
          )}
          <Diagnostics t={t} />
        </Card>
      );
    }
    default:
      return null;
  }
}
