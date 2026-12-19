/**
 * Self-heal for stale-deploy chunk failures (Sentry WEB-8/WEB-5/WEB-S/WEB-1).
 *
 * Every page component is lazy()-loaded with hashed filenames. When the
 * container updates under an open tab, the tab's next route navigation
 * requests a chunk that no longer exists, the dynamic import rejects, and
 * the ErrorBoundary shows a crash screen until the user reloads by hand.
 * Vite surfaces exactly this case as a window "vite:preloadError" event.
 *
 * The handler reloads the page once. The guard (persisted in sessionStorage
 * so it survives the reload it triggers) makes a second failure inside the
 * window fall through to the error boundary instead of looping: chunks that
 * are still missing after a fresh load mean the server is broken, not
 * updated.
 *
 * Firefox and Safari also abort in-flight imports when the page starts
 * navigating away, which raises the same event. Reloading then reloads the
 * page being left and cancels the navigation (#912), so failures that follow
 * a beforeunload are left alone. Vite needs the answer synchronously, and
 * beforeunload is the first step of every cross-document navigation. The
 * listener costs Firefox's back/forward cache for these pages; in-app
 * navigation is pushState, so only cross-document history pays for it.
 * iOS Safari skips beforeunload, so a cross-document `navigate` event from
 * the Navigation API starts the same window there (#1479). It does not fire
 * `navigate` for navigations begun in Safari's own UI (the address bar), and
 * `pagehide` only arrives after the destination commits, which a slow page can
 * delay. Tapping that UI blurs the page first, so blur starts the same window
 * and focus ends it if the user returns without leaving (#1710).
 *
 * A reload is only worth its cost for route and tool chunks, where the
 * alternative is a crash screen. An import started from an event handler
 * (a download button that loads a zip library) has the user's work on the
 * page, and a reload would throw it away. Those go through quietImport(): the
 * handler leaves the failure alone and the caller's own catch reports it.
 */

export const CHUNK_RELOAD_GUARD_KEY = "snapotter-chunk-reload-at";
export const CHUNK_RELOAD_GUARD_MS = 30_000;
// How long after beforeunload (or a cross-document `navigate`) a chunk
// failure is blamed on the navigation.
// There is no event for a cancelled leave, so this is what ends it.
export const LEAVING_WINDOW_MS = 10_000;

function readLastReloadAt(): number {
  try {
    return Number(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) ?? 0);
  } catch {
    return 0; // storage blocked (private mode): reload without a guard record
  }
}

function markReloadedNow(): void {
  try {
    sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // storage blocked: the reload still happens, only loop protection is lost
  }
}

// The exact errors left alone while the page was being left. Vite rethrows
// the same object, so the boundary can tell them apart from real crashes
// without matching engine-specific messages.
const abortedByLeaving = new WeakSet<object>();

/**
 * True for a chunk error this handler left unhandled because the page was
 * being left. Usually the browser aborted the import and nothing crashed:
 * released builds sent these to Sentry with Firefox's and Safari's wording,
 * never Chrome's (Chrome doesn't abort), in bursts as several imports died
 * at once (#1480). It can't prove an abort, though, so reportRenderError
 * delays the report rather than dropping it.
 */
export function isAbortedByLeaving(error: unknown): boolean {
  return typeof error === "object" && error !== null && abortedByLeaving.has(error);
}

// Errors the handler is reloading the page for. Vite rethrows the payload
// into the import, so the error boundary still catches it a moment before the
// reload lands; reportRenderError leaves these out. Calling preventDefault()
// instead made Vite resolve the import with undefined, and React's lazy()
// then crashed on "reading 'default'" and reported that (WEB-2P, #4668).
const reloadingFor = new WeakSet<object>();

/** True for a chunk error the page is already reloading to recover from. */
export function isReloadingFor(error: unknown): boolean {
  return typeof error === "object" && error !== null && reloadingFor.has(error);
}

// Each engine's wording for "the chunk never arrived", plus Vite's own for a
// stylesheet. A module that arrived and then threw while evaluating (WEB-2Q)
// has its own message and stays a crash worth reporting.
const LOAD_FAILURE_MESSAGE =
  /^(Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS)/;
const loadFailures = new WeakSet<object>();

/**
 * True for a chunk that could not be fetched: the server was unreachable or
 * restarting, or the tab outlived an upgrade and the reload guard was spent
 * (WEB-2R, WEB-8, WEB-1). The error screen still shows; it just isn't a bug
 * in our code to send to Sentry (#4668).
 */
export function isChunkLoadFailure(error: unknown): boolean {
  return typeof error === "object" && error !== null && loadFailures.has(error);
}

// Vite fires vite:preloadError before the importer's catch runs and gives the
// event no way to name the failing import, so quietImport counts the imports
// in flight instead. A route chunk failing during one is left to the error
// boundary rather than reloaded; the window is a few hundred milliseconds.
let quietImportsInFlight = 0;

/**
 * Runs a dynamic import whose failure the caller handles itself. A stale-deploy
 * 404 rejects the returned promise without reloading the page, so the caller
 * can say so and keep the user's files.
 */
export async function quietImport<T>(load: () => Promise<T>): Promise<T> {
  quietImportsInFlight++;
  try {
    return await load();
  } finally {
    quietImportsInFlight--;
  }
}

/** Returns an uninstall function (used by tests; the app installs once for its lifetime). */
export function installChunkReloadHandler(
  reload: () => void = () => window.location.reload(),
): () => void {
  let leavingAt = Number.NEGATIVE_INFINITY;
  let leftByBlur = false;
  const startLeaving = () => {
    leftByBlur = false;
    leavingAt = Date.now();
  };
  const onBeforeUnload = startLeaving;
  // iOS Safari's address-bar navigation gives the page no navigation event
  // first; focus moving to Safari's UI is the only earlier signal (#1710).
  const onBlur = () => {
    leftByBlur = true;
    leavingAt = Date.now();
  };
  const onFocus = () => {
    if (!leftByBlur) return;
    leftByBlur = false;
    leavingAt = Number.NEGATIVE_INFINITY;
  };
  // iOS Safari never fires beforeunload (#1479), but it does fire the
  // Navigation API's `navigate` before aborting the import. Only a
  // cross-document destination leaves the page: router pushState is
  // same-document, and a download keeps the page where it is.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  const onNavigate = (event: Event) => {
    const { destination, downloadRequest } = event as Event & {
      destination?: { sameDocument?: boolean; url?: string };
      downloadRequest?: string | null;
    };
    if (destination?.sameDocument !== false) return;
    // downloadRequest is null for a real navigation; a bare <a download> gives "".
    if (downloadRequest != null) return;
    // mailto: and other external schemes hand off to another app and the page
    // stays; Chromium still fires a cross-document navigate for them.
    if (!/^https?:/i.test(destination.url ?? "")) return;
    startLeaving();
  };
  // A page restored from the back/forward cache is no longer being left.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      leavingAt = Number.NEGATIVE_INFINITY;
      leftByBlur = false;
    }
  };
  const onPreloadError = (event: Event) => {
    // Never preventDefault'd: Vite then resolves the import with undefined
    // instead of rejecting it, and every caller crashes on the missing module.
    const { payload } = event as Event & { payload?: unknown };
    const error = payload instanceof Error ? payload : null;
    if (error && LOAD_FAILURE_MESSAGE.test(error.message)) loadFailures.add(error);
    if (quietImportsInFlight > 0) return;
    if (Date.now() - leavingAt < LEAVING_WINDOW_MS) {
      if (typeof payload === "object" && payload !== null) abortedByLeaving.add(payload);
      return;
    }
    if (Date.now() - readLastReloadAt() < CHUNK_RELOAD_GUARD_MS) return;
    markReloadedNow();
    if (typeof payload === "object" && payload !== null) reloadingFor.add(payload);
    reload();
  };
  window.addEventListener("beforeunload", onBeforeUnload);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("vite:preloadError", onPreloadError);
  navigation?.addEventListener("navigate", onNavigate);
  return () => {
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("vite:preloadError", onPreloadError);
    navigation?.removeEventListener("navigate", onNavigate);
  };
}
