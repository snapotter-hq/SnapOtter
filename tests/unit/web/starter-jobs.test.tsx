// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { ANALYTICS_EVENTS, TOOLS } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A plain non-admin: the whole bug is that the card used to require
// role === "admin" (#5447).
const authState = vi.hoisted(() => ({ authEnabled: true, loading: false, role: "user" as string }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ ...authState }) }));

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/lazy-analytics", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPutMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ apiGet: apiGetMock, apiPut: apiPutMock }));

import { STARTER_JOBS, StarterJobs } from "@/components/onboarding/starter-jobs";
import {
  STARTER_DISMISSED_STORAGE_KEY,
  STARTER_JOBS_DISMISSED_PREFERENCE_KEY,
  shouldMigrateStarterDismissal,
  shouldShowStarterJobs,
} from "@/lib/starter-jobs";
import { useSettingsStore } from "@/stores/settings-store";
import { resetStarterJobsFetch, useStarterJobsStore } from "@/stores/starter-jobs-store";

// This jsdom setup has no working localStorage; same Map-backed stub as
// home-search-before-settings.test.tsx.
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

const ALL_TOOLS = TOOLS.filter((tool) => !tool.disabled);

function renderStarter(visibleTools = ALL_TOOLS) {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <StarterJobs visibleTools={visibleTools} />
    </MemoryRouter>,
  );
}

function resetStarterStore() {
  resetStarterJobsFetch();
  useStarterJobsStore.setState({
    dismissed: false,
    loaded: false,
    loadError: false,
    authEnabled: false,
  });
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  authState.authEnabled = true;
  authState.loading = false;
  trackMock.mockClear();
  apiGetMock.mockReset();
  apiPutMock.mockReset();
  apiGetMock.mockResolvedValue({ preferences: {} });
  apiPutMock.mockResolvedValue({ ok: true });
  resetStarterStore();
  useSettingsStore.setState({ loaded: true, instanceHasProcessed: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("shouldShowStarterJobs (#5447)", () => {
  const base = { loaded: true, dismissed: false, hasRecentTools: false };

  it("shows for any user on first run, with no role gate", () => {
    expect(shouldShowStarterJobs(base)).toBe(true);
  });

  it.each([
    ["the preference has not loaded", { loaded: false }],
    ["dismissed", { dismissed: true }],
    ["already has recent tools", { hasRecentTools: true }],
  ])("hides when %s", (_label, override) => {
    expect(shouldShowStarterJobs({ ...base, ...override })).toBe(false);
  });
});

describe("shouldMigrateStarterDismissal (#5447)", () => {
  const base = {
    preferenceSet: false,
    legacyDismissed: false,
    instanceHasProcessed: false,
    hasRecentTools: false,
  };

  it.each([
    ["the legacy per-browser dismissal", { legacyDismissed: true }],
    ["the instance has processed a file", { instanceHasProcessed: true }],
    ["the user already has recent tools", { hasRecentTools: true }],
  ])("migrates when %s", (_label, override) => {
    expect(shouldMigrateStarterDismissal({ ...base, ...override })).toBe(true);
  });

  it("does not migrate a brand-new user", () => {
    expect(shouldMigrateStarterDismissal(base)).toBe(false);
  });

  it("does not migrate once the preference is set", () => {
    expect(
      shouldMigrateStarterDismissal({ ...base, preferenceSet: true, hasRecentTools: true }),
    ).toBe(false);
  });
});

describe("StarterJobs (#4909, #5447)", () => {
  it("every starter tool id exists in the catalog", () => {
    const ids = new Set(TOOLS.map((tool) => tool.id));
    for (const job of STARTER_JOBS) {
      for (const id of job.toolIds) expect(ids.has(id)).toBe(true);
    }
  });

  it("links each starter job to its tool page, in order", async () => {
    renderStarter();
    expect(await screen.findByTestId("starter-jobs")).toBeInTheDocument();
    const links = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("data-testid")?.replace("starter-job-", ""));
    expect(links).toEqual(STARTER_JOBS.flatMap((job) => job.toolIds));
    expect(screen.getByTestId("starter-job-remove-background").getAttribute("href")).toMatch(
      /^\/image\/remove-background$/,
    );
  });

  it("hides once the instance has processed a file, and migrates the preference", async () => {
    useSettingsStore.setState({ instanceHasProcessed: true });
    renderStarter();
    await waitFor(() => expect(apiPutMock).toHaveBeenCalled());
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
    expect(apiPutMock.mock.calls[0][0]).toBe("/v1/preferences");
    expect(apiPutMock.mock.calls[0][1]).toHaveProperty(STARTER_JOBS_DISMISSED_PREFERENCE_KEY);
  });

  it("hides when this browser has recent tools", async () => {
    storageMap.set("snapotter-recent-tools", JSON.stringify(["compress"]));
    renderStarter();
    await waitFor(() => expect(apiGetMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("starter-jobs")).toBeNull());
  });

  it("hides while the dismissal preference is still loading", () => {
    apiGetMock.mockReturnValue(new Promise(() => {}));
    renderStarter();
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
  });

  it("dismisses, writes the per-user preference, and stays dismissed on the next load", async () => {
    const { unmount } = renderStarter();
    fireEvent.click(await screen.findByTestId("starter-jobs-dismiss"));
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
    await waitFor(() =>
      expect(apiPutMock).toHaveBeenCalledWith("/v1/preferences", {
        [STARTER_JOBS_DISMISSED_PREFERENCE_KEY]: expect.any(String),
      }),
    );
    expect(storageMap.has(STARTER_DISMISSED_STORAGE_KEY)).toBe(true);
    unmount();

    // A different browser has no local marker, so only the server preference
    // can keep it hidden.
    const stamp = apiPutMock.mock.calls[0][1][STARTER_JOBS_DISMISSED_PREFERENCE_KEY];
    storageMap.delete(STARTER_DISMISSED_STORAGE_KEY);
    apiGetMock.mockResolvedValue({
      preferences: { [STARTER_JOBS_DISMISSED_PREFERENCE_KEY]: stamp },
    });
    resetStarterStore();
    renderStarter();
    await waitFor(() => expect(apiGetMock).toHaveBeenCalled());
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
  });

  it("hides for the session when the preference write fails, without looping", async () => {
    apiPutMock.mockRejectedValue(new Error("offline"));
    const { unmount } = renderStarter();
    fireEvent.click(await screen.findByTestId("starter-jobs-dismiss"));
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
    await waitFor(() => expect(apiPutMock).toHaveBeenCalledTimes(1));
    unmount();
    // A different page load that still has no server answer stays hidden from
    // the local marker rather than resurrecting the card.
    apiGetMock.mockResolvedValue({ preferences: {} });
    resetStarterStore();
    renderStarter();
    await waitFor(() => expect(screen.queryByTestId("starter-jobs")).toBeNull());
  });

  it("keeps the dismissal local when auth is disabled", async () => {
    authState.authEnabled = false;
    const { unmount } = renderStarter();
    expect(await screen.findByTestId("starter-jobs")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("starter-jobs-dismiss"));
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
    expect(apiGetMock).not.toHaveBeenCalled();
    expect(apiPutMock).not.toHaveBeenCalled();
    expect(storageMap.has(STARTER_DISMISSED_STORAGE_KEY)).toBe(true);
    unmount();

    // A no-auth reload keeps the local marker, so the shared anonymous admin
    // does not resurrect the card for this browser.
    resetStarterStore();
    renderStarter();
    await waitFor(() => expect(screen.queryByTestId("starter-jobs")).toBeNull());
  });

  it("reads a legacy per-browser dismissal instead of showing the card", async () => {
    storageMap.set(STARTER_DISMISSED_STORAGE_KEY, "old");
    renderStarter();
    await waitFor(() => expect(apiGetMock).toHaveBeenCalled());
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
    // The one-time migration also seeds the preference for auth users.
    await waitFor(() =>
      expect(apiPutMock).toHaveBeenCalledWith("/v1/preferences", {
        [STARTER_JOBS_DISMISSED_PREFERENCE_KEY]: expect.any(String),
      }),
    );
  });

  it("drops disabled tools and whole jobs with nothing left", async () => {
    renderStarter(ALL_TOOLS.filter((tool) => tool.id !== "remove-background"));
    await screen.findByTestId("starter-jobs");
    expect(screen.queryByTestId("starter-job-remove-background")).toBeNull();
    expect(screen.getByTestId("starter-job-convert")).toBeInTheDocument();
    cleanup();
    resetStarterStore();
    renderStarter([]);
    expect(screen.queryByTestId("starter-jobs")).toBeNull();
  });

  it("tracks the click with the tool id", async () => {
    renderStarter();
    fireEvent.click(await screen.findByTestId("starter-job-merge-pdf"));
    expect(trackMock).toHaveBeenCalledWith(ANALYTICS_EVENTS.STARTER_JOB_CLICKED, {
      tool_id: "merge-pdf",
    });
  });
});
