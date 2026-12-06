import { ONBOARDING_FIRST_PROCESSED_KEY } from "@snapotter/shared";
import { create } from "zustand";
import { apiGet } from "@/lib/api";
import { parseStringArray } from "@/lib/settings-payload";
import { useThemeStore } from "./theme-store";

type Theme = "light" | "dark" | "system";

interface SettingsState {
  /** The raw settings payload from the last successful fetch. Components that
   * need keys the typed fields don't expose (the 1.x migration marker) read
   * this rather than issuing their own /v1/settings request. */
  settings: Record<string, string>;
  disabledTools: string[];
  experimentalEnabled: boolean;
  defaultToolView: "sidebar" | "fullscreen";
  defaultTheme: Theme;
  /** The instance has completed a tool run. Only full admins can read the
   * marker, so for everyone else this stays false. */
  instanceHasProcessed: boolean;
  loaded: boolean;
  loadError: boolean;
  fetch: () => Promise<void>;
  /** Merge one key into the cached payload after a successful write, so a
   * component can hide immediately without refetching. */
  setSetting: (key: string, value: string) => void;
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
  instanceHasProcessed: false,
  loaded: false,
  loadError: false,

  setSetting: (key, value) => {
    set((state) => ({ settings: { ...state.settings, [key]: value } }));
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

        set({
          settings: data.settings,
          disabledTools: parseStringArray(data.settings.disabledTools),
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
