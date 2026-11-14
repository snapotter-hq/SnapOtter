import { useEffect, useState } from "react";
import emblem from "../../../web/public/logo-512.png";
import { useStrings } from "./i18n.js";
import { CLOSED, nextOverlay, type Overlay } from "./overlay.js";
import { Diagnostics, Problem } from "./Problems.js";
import { Setup } from "./Setup.js";
import { type ShellState, shell } from "./tauri.js";
import { diskUnitFields } from "./text.js";

function useShellState(): ShellState | null {
  const [state, setState] = useState<ShellState | null>(null);
  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | undefined;
    shell
      .onState((s) => {
        if (live) setState(s);
      })
      .then((u) => {
        if (live) unlisten = u;
        else u();
      });
    // An event can arrive before this answers; keep whichever came first.
    shell.getState().then((s) => {
      if (live) setState((current) => current ?? s);
    });
    return () => {
      live = false;
      unlisten?.();
    };
  }, []);
  return state;
}

function useHashView(): string {
  const [view, setView] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    const onHash = () => setView(window.location.hash.slice(1));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return view;
}

function Splash({ label }: { label?: string }) {
  return (
    <main className="splash" aria-busy="true">
      <img src={emblem} alt="SnapOtter" />
      {label && <p className="muted">{label}</p>}
    </main>
  );
}

export function App() {
  const { t, locale, dir } = useStrings();
  const state = useShellState();
  const view = useHashView();
  const [started, setStarted] = useState(false);
  const [shown, setShown] = useState<Overlay>(CLOSED);
  const overlay = nextOverlay(shown, view, state?.phase ?? null);
  useEffect(() => {
    if (overlay !== shown) setShown(overlay);
    if (overlay.kind === "dismissed") window.location.hash = "";
  }, [overlay, shown]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  useEffect(() => {
    shell
      .setNativeStrings({
        quit: t.menu.quit,
        diagnostics: t.menu.diagnostics,
        diskWarnTitle: t.disk.warnTitle,
        diskWarnBody: t.disk.warnBody,
        ...diskUnitFields(t.units, locale),
      })
      .catch(() => undefined);
  }, [t, locale]);

  const backToApp = () => {
    window.location.hash = "";
    shell.openApp();
  };

  if (!state) return <Splash />;
  if (overlay.kind === "open") {
    return (
      <main className="screen">
        <section className="card">
          <Diagnostics t={t} onBack={state.phase === "ready" ? backToApp : undefined} />
        </section>
      </main>
    );
  }
  const start = (analytics: boolean) => {
    setStarted(true);
    shell.startSetup(analytics);
  };
  switch (state.phase) {
    case "checking":
      // A warm launch shows only the emblem until the window moves to the app.
      return started ? <Setup state={state} t={t} locale={locale} onStart={start} /> : <Splash />;
    case "needs_setup":
    case "downloading":
    case "verifying":
    case "unpacking":
      return <Setup state={state} t={t} locale={locale} onStart={start} />;
    case "starting":
      return state.cold || started ? (
        <Setup state={state} t={t} locale={locale} onStart={start} />
      ) : (
        <Splash label={t.progress.starting} />
      );
    case "stopping":
      return <Splash label={t.progress.stopping} />;
    case "ready":
      // Only seen when the window came back here while the app is running.
      return (
        <main className="screen">
          <button type="button" className="primary" data-testid="app-back" onClick={backToApp}>
            {t.diagnostics.back}
          </button>
        </main>
      );
    default:
      return <Problem state={state} t={t} locale={locale} />;
  }
}
