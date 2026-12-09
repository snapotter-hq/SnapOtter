// @vitest-environment jsdom

/**
 * #731: the desktop support button sat flush against the account icon, and
 * there was no way to hide it. These tests pin a logical end margin on the
 * button and the per-user hide preference that the top nav reads.
 */

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPutMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, apiGet: apiGetMock, apiPut: apiPutMock };
});

vi.mock("@/hooks/use-mobile", () => ({ useMobile: () => false }));

import { TopNav } from "@/components/layout/top-nav";
import {
  HIDE_SPONSOR_PREFERENCE_KEY,
  HIDE_SPONSOR_STORAGE_KEY,
  resetHideSponsorLoad,
  useSettingsStore,
} from "@/stores/settings-store";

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

const SPONSOR_NAME = "Support us";

function renderNav() {
  return render(
    <MemoryRouter>
      <TopNav onHelpClick={() => {}} onFeedbackClick={() => {}} onSettingsClick={() => {}} />
    </MemoryRouter>,
  );
}

function resetStore() {
  resetHideSponsorLoad();
  useSettingsStore.setState({ hideSponsor: false });
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  apiGetMock.mockReset();
  apiPutMock.mockReset();
  apiGetMock.mockResolvedValue({ preferences: {} });
  apiPutMock.mockResolvedValue({ ok: true });
  resetStore();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TopNav support button spacing (#731)", () => {
  it("keeps a logical gap between the support button and the account icon", () => {
    renderNav();

    const sponsor = screen.getByRole("link", { name: SPONSOR_NAME });
    // Logical end margin, so the gap survives RTL locales.
    expect(sponsor.className).toContain("me-2");
    expect(sponsor.className).not.toMatch(/(^|\s)mr-/);
    // The account icon still renders next to it.
    expect(screen.getByTestId("user-menu")).toBeInTheDocument();
  });
});

describe("TopNav support button visibility (#731)", () => {
  it("shows the support button by default", () => {
    renderNav();
    expect(screen.getByRole("link", { name: SPONSOR_NAME })).toBeInTheDocument();
  });

  it("hides the support button when the preference is set", () => {
    useSettingsStore.setState({ hideSponsor: true });
    renderNav();

    expect(screen.queryByRole("link", { name: SPONSOR_NAME })).toBeNull();
    expect(screen.getByTestId("user-menu")).toBeInTheDocument();
  });
});

describe("hide sponsor preference plumbing (#731)", () => {
  it("persists the toggle to localStorage and /v1/preferences", async () => {
    useSettingsStore.getState().setHideSponsor(true);

    expect(useSettingsStore.getState().hideSponsor).toBe(true);
    expect(storageMap.get(HIDE_SPONSOR_STORAGE_KEY)).toBe("true");
    expect(apiPutMock).toHaveBeenCalledWith("/v1/preferences", {
      [HIDE_SPONSOR_PREFERENCE_KEY]: true,
    });
  });

  it("hydrates from the stored account preference", async () => {
    apiGetMock.mockResolvedValue({ preferences: { [HIDE_SPONSOR_PREFERENCE_KEY]: true } });

    await useSettingsStore.getState().loadHideSponsor();

    expect(useSettingsStore.getState().hideSponsor).toBe(true);
    expect(storageMap.get(HIDE_SPONSOR_STORAGE_KEY)).toBe("true");
  });

  it("keeps the local value when the preference fetch fails", async () => {
    storageMap.set(HIDE_SPONSOR_STORAGE_KEY, "true");
    resetStore();
    useSettingsStore.setState({ hideSponsor: true });
    apiGetMock.mockRejectedValue(new Error("offline"));

    await useSettingsStore.getState().loadHideSponsor();

    expect(useSettingsStore.getState().hideSponsor).toBe(true);
  });
});
