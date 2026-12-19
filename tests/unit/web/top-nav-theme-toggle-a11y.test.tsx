// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopNav } from "@/components/layout/top-nav";
import { I18nProvider } from "@/contexts/i18n-context";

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

beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
  storageMap.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TopNav theme toggle (#5453)", () => {
  it("gives the icon-only button an aria-label instead of relying on its title", () => {
    render(
      <MemoryRouter>
        <I18nProvider>
          <TopNav onHelpClick={() => {}} onFeedbackClick={() => {}} onSettingsClick={() => {}} />
        </I18nProvider>
      </MemoryRouter>,
    );

    const toggle = screen.getByRole("button", { name: "Toggle theme" });
    expect(toggle.getAttribute("aria-label")).toBe("Toggle theme");
  });
});
