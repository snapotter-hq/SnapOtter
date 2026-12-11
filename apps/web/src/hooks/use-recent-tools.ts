import { useSyncExternalStore } from "react";
import { apiGet, apiPut } from "@/lib/api";
import { parseStringArray } from "@/lib/settings-payload";

const STORAGE_KEY = "snapotter-recent-tools";
const PREFERENCE_KEY = "recentTools";
const MAX_RECENT = 5;
const EMPTY: string[] = [];
// PUT /v1/preferences allows 300 writes a minute, so a burst of tool switches
// coalesces into one write after the user stops opening tools (#5454).
const WRITE_DEBOUNCE_MS = 1_000;

let listeners: Array<() => void> = [];
let cachedRaw: string | null | undefined;
let cachedParsed: string[] = EMPTY;

// Server sync. Off until a caller starts it with the auth mode, so the no-auth
// single-anonymous-admin instance keeps recents per browser (local storage).
let syncActive = false;
let loaded = false;
let loadError = false;
let lastConfirmed: string[] = EMPTY;
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writeQueue: Promise<void> = Promise.resolve();
let inFlight: Promise<void> | null = null;

function getSnapshot(): string[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    cachedRaw = undefined;
    cachedParsed = EMPTY;
    return EMPTY;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    const parsed = parseStringArray(raw ?? undefined);
    cachedParsed = parsed.length > 0 ? parsed : EMPTY;
  }
  return cachedParsed;
}

function getServerSnapshot(): string[] {
  return EMPTY;
}

function subscribe(listener: () => void) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

function sameArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Replace the local list and wake subscribers. Local storage stays the read path. */
function replaceLocal(list: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked or full: the next read falls back to what is stored.
  }
  cachedRaw = undefined;
  for (const l of listeners) l();
}

function enqueueWrite(force = false) {
  writeQueue = writeQueue.then(async () => {
    if (!syncActive) return;
    const snapshot = getSnapshot();
    // A change that a previous write already persisted (or a load that matched
    // the server) must not PUT again: that is how a load becomes a write loop.
    if (!force && sameArray(snapshot, lastConfirmed)) return;
    try {
      await apiPut("/v1/preferences", { [PREFERENCE_KEY]: snapshot });
      lastConfirmed = snapshot;
    } catch {
      // Offline or rate limited: keep the local list so Recent never blanks,
      // and leave lastConfirmed alone so the next change tries again. No retry
      // here, or a failing endpoint turns into a write loop.
    }
  });
}

function scheduleWrite() {
  if (!syncActive) return;
  if (writeTimer !== undefined) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = undefined;
    enqueueWrite();
  }, WRITE_DEBOUNCE_MS);
}

/**
 * Load `recentTools` from the account's preferences, mirroring writes back to
 * local storage. With auth disabled the single anonymous admin is shared, so
 * the list stays in local storage only.
 *
 * Runs once per page for an authenticated session. The first load also
 * migrates a browser's existing list when the account has none: that writes
 * once, then treats the uploaded list as confirmed so nothing repeats.
 */
export async function fetchRecentTools(authEnabled: boolean): Promise<void> {
  if (!authEnabled) {
    syncActive = false;
    return;
  }
  syncActive = true;
  if (loaded && !loadError) return;
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const data = await apiGet<{ preferences: Record<string, unknown> }>("/v1/preferences");
      const raw = data.preferences?.[PREFERENCE_KEY];
      const local = getSnapshot();
      if (!Array.isArray(raw)) {
        // No usable server value: upload this browser's list once, if any.
        if (local.length > 0) {
          lastConfirmed = local;
          loaded = true;
          loadError = false;
          enqueueWrite(true);
          return;
        }
        loaded = true;
        loadError = false;
        return;
      }
      const serverList = parseStringArray(JSON.stringify(raw)).slice(0, MAX_RECENT);
      if (!sameArray(serverList, local)) replaceLocal(serverList);
      lastConfirmed = serverList;
      loaded = true;
      loadError = false;
    } catch {
      loaded = true;
      loadError = true;
    }
  })();

  try {
    await inFlight;
  } finally {
    inFlight = null;
  }
}

export function recordRecentTool(toolId: string) {
  const current = getSnapshot();
  const updated = [toolId, ...current.filter((id) => id !== toolId)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Storage blocked or full
  }
  cachedRaw = undefined;
  for (const l of listeners) l();
  scheduleWrite();
}

/** Test seam: cancel a pending debounce and resolve once queued writes settle. */
export function flushRecentWrites(): Promise<void> {
  if (writeTimer !== undefined) {
    clearTimeout(writeTimer);
    writeTimer = undefined;
    enqueueWrite();
  }
  return writeQueue;
}

export function useRecentTools(): string[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
