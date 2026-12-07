import { create } from "zustand";
import { apiGet, apiPut } from "@/lib/api";
import {
  STARTER_DISMISSED_STORAGE_KEY,
  STARTER_JOBS_DISMISSED_PREFERENCE_KEY,
} from "@/lib/starter-jobs";

interface StarterJobsState {
  /** The preference says the block is done. */
  dismissed: boolean;
  /** The preference fetch settled; the block stays hidden until it has. */
  loaded: boolean;
  loadError: boolean;
  /** Whether the last fetch ran with auth; no-auth keeps the marker local. */
  authEnabled: boolean;
  fetch: (authEnabled: boolean) => Promise<void>;
  /** Hide the block and persist it. A failed write still hides it for the session. */
  dismiss: () => void;
}

function readLegacy(): boolean {
  try {
    return localStorage.getItem(STARTER_DISMISSED_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function writeLegacy(stamp: string): void {
  try {
    localStorage.setItem(STARTER_DISMISSED_STORAGE_KEY, stamp);
  } catch {
    // Storage blocked: the preference still carries it when auth is on.
  }
}

// De-duplicate concurrent fetch() calls (mirrors pinned-tools-store).
let inFlight: Promise<void> | null = null;

/**
 * Per-account record of the first-run starter block. With auth on this lives in
 * `/v1/preferences`, so a dismissal follows the user across browsers. With auth
 * off every visitor shares the one anonymous admin, so the marker stays in local
 * storage, mirroring how recent tools behave (#5454, #5447).
 */
export const useStarterJobsStore = create<StarterJobsState>((set, get) => ({
  dismissed: false,
  loaded: false,
  loadError: false,
  authEnabled: false,

  fetch: async (authEnabled) => {
    if (get().loaded && get().authEnabled === authEnabled) return;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      set({ authEnabled });
      if (!authEnabled) {
        // One shared anonymous identity: a server preference would be a single
        // global switch, so keep the dismissal per browser like recents.
        set({ dismissed: readLegacy(), loaded: true, loadError: false });
        return;
      }
      try {
        const data = await apiGet<{ preferences: Record<string, unknown> }>("/v1/preferences");
        const raw = data.preferences?.[STARTER_JOBS_DISMISSED_PREFERENCE_KEY];
        set({
          dismissed: typeof raw === "string" && raw.length > 0,
          loaded: true,
          loadError: false,
        });
      } catch {
        // We cannot tell whether it was dismissed, so keep it hidden this load
        // rather than risk showing it again to someone who said no.
        set({ loaded: false, loadError: true });
      }
    })();

    try {
      await inFlight;
    } finally {
      inFlight = null;
    }
  },

  dismiss: () => {
    set({ dismissed: true });
    const stamp = new Date().toISOString();
    // Local first: it is the only marker in no-auth mode, and it lets a failed
    // preference write still stay dismissed on this browser.
    writeLegacy(stamp);
    if (!get().authEnabled) return;
    // No retry here: a failing endpoint must not turn into a write loop. The
    // local marker migrates on the next load (#5447).
    void apiPut("/v1/preferences", { [STARTER_JOBS_DISMISSED_PREFERENCE_KEY]: stamp }).catch(
      () => {},
    );
  },
}));

/** Test seam: reset the shared in-flight promise between cases. */
export function resetStarterJobsFetch(): void {
  inFlight = null;
}
