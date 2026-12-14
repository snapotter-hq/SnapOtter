// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ loading: false, hasPermission: (_permission: string) => false }),
}));
vi.mock("@/components/layout/app-layout", () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/onboarding/starter-jobs", () => ({ StarterJobs: () => null }));

import { en, SECTIONS } from "@snapotter/shared";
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Tab buttons render label plus count with no word boundary: "Image73". */
function tabName(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label)}\\s*\\d+$`);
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

// #6247: the modality strip exposed no role, so a locator matching on the label
// and count hit the All tab's collapsible section header first. The visual spec
// then captured the All tab with the Image group collapsed instead of the Image
// tab.
describe("home modality tabs", () => {
  it("exposes the strip as a tablist with one tab per modality", () => {
    renderHome();

    const tablist = screen.getByRole("tablist");
    const labels = [
      en.homePage.all,
      ...SECTIONS.map((section) => en.sections[section.id] ?? section.name),
    ];

    expect(within(tablist).getAllByRole("tab")).toHaveLength(labels.length);
    for (const label of labels) {
      expect(within(tablist).getByRole("tab", { name: tabName(label) })).toBeInTheDocument();
    }
  });

  it("marks only the active modality as selected", () => {
    renderHome();

    const tablist = screen.getByRole("tablist");
    const allTab = within(tablist).getByRole("tab", { name: tabName(en.homePage.all) });
    const imageTab = within(tablist).getByRole("tab", {
      name: tabName(en.sections.image ?? "Image"),
    });

    expect(allTab).toHaveAttribute("aria-selected", "true");
    expect(imageTab).toHaveAttribute("aria-selected", "false");

    fireEvent.click(imageTab);

    expect(imageTab).toHaveAttribute("aria-selected", "true");
    expect(allTab).toHaveAttribute("aria-selected", "false");
  });

  it("keeps only the selected tab in the Tab order", () => {
    renderHome();

    const tablist = screen.getByRole("tablist");
    const allTab = within(tablist).getByRole("tab", { name: tabName(en.homePage.all) });
    const imageTab = within(tablist).getByRole("tab", {
      name: tabName(en.sections.image ?? "Image"),
    });

    expect(allTab).toHaveAttribute("tabindex", "0");
    expect(imageTab).toHaveAttribute("tabindex", "-1");

    fireEvent.click(imageTab);

    expect(imageTab).toHaveAttribute("tabindex", "0");
    expect(allTab).toHaveAttribute("tabindex", "-1");
  });

  // #6312: the ARIA tabs pattern expects arrow-key movement between tabs, with
  // selection and focus moving together (automatic activation).
  it("moves selection and focus with the arrow keys and wraps at both ends", () => {
    renderHome();

    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");

    // All -> Image.
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");

    // Image -> back to All.
    fireEvent.keyDown(tabs[1], { key: "ArrowLeft" });
    expect(tabs[0]).toHaveFocus();
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    // Wraps left from the first tab to the last, and right from the last.
    fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
    expect(tabs.at(-1)).toHaveFocus();
    expect(tabs.at(-1)).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(tabs.at(-1) as HTMLElement, { key: "ArrowRight" });
    expect(tabs[0]).toHaveFocus();
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("jumps to the first and last tab with Home and End", () => {
    renderHome();

    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");

    fireEvent.keyDown(tabs[0], { key: "End" });
    expect(tabs.at(-1)).toHaveFocus();
    expect(tabs.at(-1)).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(tabs.at(-1) as HTMLElement, { key: "Home" });
    expect(tabs[0]).toHaveFocus();
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("leaves selection and focus alone for other keys", () => {
    renderHome();

    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
    const imageTab = tabs[1];
    fireEvent.click(imageTab);
    imageTab.focus();

    for (const key of ["ArrowUp", "ArrowDown", "a", "Enter"]) {
      fireEvent.keyDown(imageTab, { key });
      expect(imageTab).toHaveFocus();
      expect(imageTab).toHaveAttribute("aria-selected", "true");
    }
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
  });

  it("renders the category grid instead of the All grouping once Image is selected", () => {
    const { container } = renderHome();

    const imageTab = within(screen.getByRole("tablist")).getByRole("tab", {
      name: tabName(en.sections.image ?? "Image"),
    });
    // The All tab's Image section header carries the same label and count.
    expect(container.querySelectorAll("h2").length).toBeGreaterThan(0);

    fireEvent.click(imageTab);

    expect(
      screen.queryByRole("heading", { level: 2, name: tabName(en.sections.image ?? "Image") }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Essentials")).toBeInTheDocument();
  });
});
