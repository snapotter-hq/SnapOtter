import { effectiveDisabledTools, ONBOARDING_FIRST_PROCESSED_KEY } from "@snapotter/shared";
import { create } from "zustand";
import { apiGet } from "@/lib/api";
import { loadPreferences, resetPreferencesCache, savePreferences } from "@/lib/preferences";
import { parseStringArray } from "@/lib/settings-payload";
import { useThemeStore } from "./theme-store";

type Theme = "light" | "dark" | "system";

/** Browser fallback for the top-nav support button, used in no-auth mode. */
export const HIDE_SPONSOR_STORAGE_KEY = "snapotter-hide-sponsor";
/** Per-account key in /v1/preferences, so the choice follows the user. */
export const HIDE_SPONSOR_PREFERENCE_KEY = "hideSponsorButton";

function readLocalHideSponsor(): boolean {
  try {
    return localStorage.getItem(HIDE_SPONSOR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeLocalHideSponsor(value: boolean): void {
  try {
    localStorage.setItem(HIDE_SPONSOR_STORAGE_KEY, String(value));
  } catch {
    // Storage blocked: the account preference still carries it when auth is on.
  }
}

// One /v1/preferences read per page load, shared by every caller.
let hideSponsorLoadStarted = false;

/** Test seam: let a later case load the preference again. */
export function resetHideSponsorLoad(): void {
  hideSponsorLoadStarted = false;
  resetPreferencesCache();
}

interface SettingsState {
  /** The raw settings payload from the last successful fetch. Components that
   * need keys the typed fields don't expose (the 1.x migration marker) read
   * this rather than issuing their own /v1/settings request. */
  settings: Record<string, string>;
  disabledTools: string[];
  experimentalEnabled: boolean;
  defaultToolView: "sidebar" | "fullscreen";
  defaultTheme: Theme;
  /** Hide the top-nav support button. Per-user, so it follows the account. */
  hideSponsor: boolean;
  /** The instance has completed a tool run. Only full admins can read the
   * marker, so for everyone else this stays false. */
  instanceHasProcessed: boolean;
  loaded: boolean;
  loadError: boolean;
  fetch: () => Promise<void>;
  /** Merge one key into the cached payload after a successful write, so a
   * component can hide immediately without refetching. */
  setSetting: (key: string, value: string) => void;
  /** Hide or show the support button and persist the choice. */
  setHideSponsor: (value: boolean) => void;
  /** Read the account preference once per page load; a failure keeps the
   * browser's stored value. */
  loadHideSponsor: () => Promise<void>;
}

const VALID_THEMES = new Set(["light", "dark", "system"]);

// De-duplicate concurrent fetches. Several components (AppLayout, the home grid,
// the connection monitor) call fetch() on mount; without this guard they would
// each fire a /v1/settings request before `loaded` flips, inflating the initial
// network load.
let inFlight: Promise<void> | null = null;

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: {},
  disabledTools: [],
  experimentalEnabled: false,
  defaultToolView: "sidebar",
  defaultTheme: "light",
  hideSponsor: readLocalHideSponsor(),
  instanceHasProcessed: false,
  loaded: false,
  loadError: false,

  setSetting: (key, value) => {
    set((state) => ({ settings: { ...state.settings, [key]: value } }));
  },

  setHideSponsor: (value) => {
    set({ hideSponsor: value });
    writeLocalHideSponsor(value);
    // Cosmetic and offline-tolerant: a failed write keeps the local value
    // rather than turning into a retry loop.
    void savePreferences({ [HIDE_SPONSOR_PREFERENCE_KEY]: value }).catch(() => {});
  },

  loadHideSponsor: async () => {
    if (hideSponsorLoadStarted) return;
    hideSponsorLoadStarted = true;
    try {
      const raw = (await loadPreferences())[HIDE_SPONSOR_PREFERENCE_KEY];
      if (typeof raw === "boolean") {
        set({ hideSponsor: raw });
        writeLocalHideSponsor(raw);
      }
    } catch {
      // No account preference (no-auth or offline): the browser value stands.
      hideSponsorLoadStarted = false;
    }
  },

  fetch: async () => {
    if (get().loaded && !get().loadError) return;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const data = await apiGet<{
          settings: Record<string, string>;
        }>("/v1/settings");

        const defaultTheme = VALID_THEMES.has(data.settings.defaultTheme)
          ? (data.settings.defaultTheme as Theme)
          : "light";
        const disableAiTools = data.settings.disableAiTools === "true";

        set({
          settings: data.settings,
          disabledTools: effectiveDisabledTools(
            parseStringArray(data.settings.disabledTools),
            disableAiTools,
          ),
          experimentalEnabled: data.settings.enableExperimentalTools === "true",
          defaultToolView:
            data.settings.defaultToolView === "fullscreen" ? "fullscreen" : "sidebar",
          defaultTheme,
          instanceHasProcessed: Boolean(data.settings[ONBOARDING_FIRST_PROCESSED_KEY]),
          loaded: true,
          loadError: false,
        });

        useThemeStore.getState().applyServerDefault(defaultTheme);
      } catch {
        set({ loaded: true, loadError: true });
      }
    })();

    try {
      await inFlight;
    } finally {
      inFlight = null;
    }
  },
}));
