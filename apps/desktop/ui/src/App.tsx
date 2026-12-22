import { useEffect, useRef, useState } from "react";
import emblem from "../../../web/public/logo-512.png";
import { useStrings } from "./i18n.js";
import {
  CLOSED,
  clearView,
  NO_PHASE,
  nextOverlay,
  notePhase,
  type Overlay,
  type Phases,
} from "./overlay.js";
import { Diagnostics, Problem } from "./Problems.js";
import { Setup } from "./Setup.js";
import { type ShellState, shell } from "./tauri.js";
import { diskUnitFields } from "./text.js";

type Seen = { state: ShellState; phases: Phases };

/** The shell state, and how many phase changes have arrived so far. */
function useShellState(): Seen | null {
  const [seen, setSeen] = useState<Seen | null>(null);
  // Counted per event, outside React, so batched events all count.
  const phases = useRef<Phases>(NO_PHASE);
  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | undefined;
    const take = (s: ShellState) => {
      phases.current = notePhase(phases.current, s.phase);
      setSeen({ state: s, phases: phases.current });
    };
    shell
      .onState((s) => {
        if (live) take(s);
      })
      .then((u) => {
        if (live) unlisten = u;
        else u();
      });
    // An event can arrive before this answers; keep whichever came first.
    shell.getState().then((s) => {
      if (live && phases.current.phase === null) take(s);
    });
    return () => {
      live = false;
      unlisten?.();
    };
  }, []);
  return seen;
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
  const seen = useShellState();
  const state = seen?.state ?? null;
  const view = useHashView();
  const [started, setStarted] = useState(false);
  // Kept here because Diagnostics unmounts the setup card, and an opt-out
  // must survive the trip there and back. Null until the box is touched.
  const [analytics, setAnalytics] = useState<boolean | null>(null);
  const [shown, setShown] = useState<Overlay>(CLOSED);
  const overlay = nextOverlay(shown, view, seen ? seen.phases.changes : null);
  useEffect(() => {
    if (overlay !== shown) setShown(overlay);
    if (overlay.kind === "dismissed") clearView(window);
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
        removeData: t.menu.removeData,
        about: t.menu.about,
        hide: t.menu.hide,
        hideOthers: t.menu.hideOthers,
        showAll: t.menu.showAll,
        editMenu: t.menu.edit,
        undo: t.menu.undo,
        redo: t.menu.redo,
        cut: t.menu.cut,
        copy: t.menu.copy,
        paste: t.menu.paste,
        selectAll: t.menu.selectAll,
        windowMenu: t.menu.window,
        close: t.menu.close,
        minimize: t.menu.minimize,
        zoom: t.menu.zoom,
        diskWarnTitle: t.disk.warnTitle,
        diskWarnBody: t.disk.warnBody,
        ...diskUnitFields(t.units, locale),
        lang: locale,
        dir,
        checkUpdates: t.menu.checkUpdates,
        autoUpdates: t.menu.autoUpdates,
        openFailedTitle: t.failure.openFileTitle,
        openFailedBody: t.failure.openFileBody,
        reset: t.reset,
        downloadFailedTitle: t.failure.downloadTitle,
        downloadFailedBody: t.failure.saveBody,
        update: { ...t.update, progress: t.progress.downloaded, retry: t.failure.retry },
      })
      .catch(() => undefined);
  }, [t, locale, dir]);

  const backToApp = () => {
    clearView(window);
    shell.openApp();
  };

  if (!state) return <Splash />;
  if (overlay.kind === "open") {
    return (
      <main className="screen">
        <section className="card">
          {/* The menu opens this in every phase, so every phase needs a way
              back. Only a ready runtime has an app page to go to. */}
          <Diagnostics
            t={t}
            onBack={state.phase === "ready" ? backToApp : () => clearView(window)}
          />
        </section>
      </main>
    );
  }
  const start = (share: boolean) => {
    setStarted(true);
    shell.startSetup(share);
  };
  const setup = (
    <Setup
      state={state}
      t={t}
      locale={locale}
      analytics={analytics}
      onAnalytics={setAnalytics}
      onStart={start}
    />
  );
  switch (state.phase) {
    case "checking":
      // A warm launch shows only the emblem until the window moves to the app.
      return started ? setup : <Splash />;
    case "needs_setup":
    case "downloading":
    case "verifying":
    case "unpacking":
      return setup;
    case "starting":
      return state.cold || started ? setup : <Splash label={t.progress.starting} />;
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
