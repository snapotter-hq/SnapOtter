// @vitest-environment jsdom

// #6263: the support button, recent tools, pins and the starter block each
// read one key of /v1/preferences. They share one GET per page load, so a tool
// page no longer fetches the same object twice (the nightly request budget
// caught it at 11 calls against 10).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  key: () => null,
  get length() {
    return storageMap.size;
  },
};

let serverPreferences: Record<string, unknown>;
let getFails: boolean;

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as unknown as Response;
}

const preferenceGets = () =>
  fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/api/v1/preferences") && init?.method !== "PUT",
  );

beforeEach(() => {
  vi.resetModules();
  storageMap.clear();
  serverPreferences = {};
  getFails = false;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/v1/preferences")) {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        serverPreferences = { ...serverPreferences, ...body };
        return jsonResponse({ ok: true });
      }
      if (getFails) return jsonResponse({ error: "down" }, 500);
      return jsonResponse({ preferences: serverPreferences });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", localStorageMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("shared preferences load (#6263)", () => {
  it("a tool page's two readers make one request, one after the other", async () => {
    serverPreferences = { hideSponsorButton: true, recentTools: ["resize"] };
    const { useSettingsStore } = await import("@/stores/settings-store");
    const { fetchRecentTools } = await import("@/hooks/use-recent-tools");

    // AppLayout loads the support-button preference first; the auth guard
    // starts recents later, once /config/auth has answered.
    await useSettingsStore.getState().loadHideSponsor();
    await fetchRecentTools(true);

    expect(preferenceGets()).toHaveLength(1);
    expect(useSettingsStore.getState().hideSponsor).toBe(true);
    expect(JSON.parse(storageMap.get("snapotter-recent-tools") ?? "[]")).toEqual(["resize"]);
  });

  it("every reader on the home page shares the same request", async () => {
    serverPreferences = {
      hideSponsorButton: false,
      recentTools: [],
      pinnedTools: ["compress"],
      starterJobsDismissedAt: "2026-12-01T00:00:00.000Z",
    };
    const { useSettingsStore } = await import("@/stores/settings-store");
    const { fetchRecentTools } = await import("@/hooks/use-recent-tools");
    const { usePinnedToolsStore } = await import("@/stores/pinned-tools-store");
    const { useStarterJobsStore } = await import("@/stores/starter-jobs-store");

    await Promise.all([
      useSettingsStore.getState().loadHideSponsor(),
      fetchRecentTools(true),
      usePinnedToolsStore.getState().fetch(),
      useStarterJobsStore.getState().fetch(true),
    ]);

    expect(preferenceGets()).toHaveLength(1);
    expect(usePinnedToolsStore.getState().pinnedTools).toEqual(["compress"]);
    expect(useStarterJobsStore.getState().dismissed).toBe(true);
  });

  it("a failed read is not shared, so the next reader retries", async () => {
    getFails = true;
    const { usePinnedToolsStore } = await import("@/stores/pinned-tools-store");
    await usePinnedToolsStore.getState().fetch();
    expect(usePinnedToolsStore.getState().loadError).toBe(true);

    getFails = false;
    serverPreferences = { pinnedTools: ["crop"] };
    await usePinnedToolsStore.getState().fetch();

    expect(preferenceGets()).toHaveLength(2);
    expect(usePinnedToolsStore.getState().pinnedTools).toEqual(["crop"]);
  });

  it("a reader that loads after a write sees the written value", async () => {
    const prefs = await import("@/lib/preferences");
    await prefs.loadPreferences();
    await prefs.savePreferences({ pinnedTools: ["rotate"] });

    expect(await prefs.loadPreferences()).toEqual({ pinnedTools: ["rotate"] });
    expect(preferenceGets()).toHaveLength(1);
  });

  it("resetPreferencesCache makes the next reader fetch again", async () => {
    const prefs = await import("@/lib/preferences");
    await prefs.loadPreferences();
    prefs.resetPreferencesCache();
    await prefs.loadPreferences();

    expect(preferenceGets()).toHaveLength(2);
  });
});
