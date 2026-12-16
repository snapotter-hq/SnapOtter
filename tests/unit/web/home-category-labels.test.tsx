// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ loading: false, hasPermission: (_permission: string) => false }),
}));
vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/onboarding/starter-jobs", () => ({ StarterJobs: () => null }));

import { CATEGORIES, en, SECTIONS } from "@snapotter/shared";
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

/** Category ids grouped by the heading they render under. */
const idsByLabel = new Map<string, string[]>();
for (const category of CATEGORIES) {
  const label = en.categories[category.id] ?? category.name;
  idsByLabel.set(label, [...(idsByLabel.get(label) ?? []), category.id]);
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <HomePage />
    </MemoryRouter>,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

// #6066: the Video and Audio tabs both headed groups "Edit", "Convert",
// "Effects & Compose" and "Metadata", and the PDF tab reused "Convert", so the
// same word pointed at different groups depending on the tab.
describe("home browse grid category headings", () => {
  it("gives each heading one category across every section tab", () => {
    const { container } = renderHome();
    const seen = new Set<string>();

    for (const section of SECTIONS) {
      const tab = new RegExp(`^${escapeRegExp(en.sections[section.id])}\\s*\\d+$`);
      // The modality tab carries role="tab" (#6247); the All tab also renders a
      // section header button with the same label and count, so the role is what
      // tells them apart.
      fireEvent.click(screen.getByRole("tab", { name: tab }));

      const headings = [...container.querySelectorAll("h2")].map(
        (heading) => heading.textContent?.trim() ?? "",
      );
      expect(headings.length, `${section.id} tab renders no category heading`).toBeGreaterThan(0);

      for (const heading of headings) {
        const ids = idsByLabel.get(heading) ?? [];
        expect(
          ids,
          `"${heading}" on the ${section.id} tab does not match a category label`,
        ).toHaveLength(1);
        seen.add(heading);
      }
    }

    // Keeps the loop honest: a render change that dropped every heading would
    // otherwise pass without checking one.
    expect(seen.size).toBeGreaterThan(0);
  });
});
