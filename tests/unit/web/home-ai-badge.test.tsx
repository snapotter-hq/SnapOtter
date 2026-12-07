// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  value: {
    loading: false as boolean,
    hasPermission: (_permission: string): boolean => false,
  },
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth.value }));
vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { en } from "@snapotter/shared";
import { HomePage } from "@/pages/home-page";
import { useFeaturesStore } from "@/stores/features-store";
import { usePinnedToolsStore } from "@/stores/pinned-tools-store";
import { useSettingsStore } from "@/stores/settings-store";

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

function renderHome() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <HomePage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal("localStorage", localStorageMock);
  useSettingsStore.setState({
    loaded: true,
    loadError: false,
    disabledTools: [],
    experimentalEnabled: false,
    fetch: async () => {},
  });
  usePinnedToolsStore.setState({ fetch: async () => {} });
  useFeaturesStore.setState({
    bundles: [],
    loaded: true,
    loadError: false,
    installing: {},
    errors: {},
    queued: [],
    installAllActive: false,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("home page AI bundle badge (#5446)", () => {
  it("shows Needs admin on a missing-bundle card without settings:write", () => {
    auth.value = { loading: false, hasPermission: () => false };
    renderHome();

    expect(screen.getAllByText(en.toolCard.needsAdmin).length).toBeGreaterThan(0);
  });

  it("keeps the download indicator for an admin", () => {
    auth.value = { loading: false, hasPermission: () => true };
    renderHome();

    expect(screen.queryByText(en.toolCard.needsAdmin)).toBeNull();
    expect(
      screen.getAllByRole("img", { name: en.toolCard.aiStatusNotInstalled }).length,
    ).toBeGreaterThan(0);
  });

  it("does not claim Needs admin while the session is still loading", () => {
    auth.value = { loading: true, hasPermission: () => false };
    renderHome();

    expect(screen.queryByText(en.toolCard.needsAdmin)).toBeNull();
  });
});
