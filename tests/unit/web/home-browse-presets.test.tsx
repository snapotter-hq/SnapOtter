// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

import {
  en,
  isCompressPresetId,
  isConversionPresetId,
  TOOLS,
  toolSection,
} from "@snapotter/shared";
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

function cardFor(toolId: string) {
  return document.querySelector(`[data-tool-id="${toolId}"]`);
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

// #5434: roughly 120 format-pair presets turned the browse grid into walls of
// near-identical cards. Their routes and search results stay; only the grid
// stops rendering them.
describe("home browse grid leaves converter presets out", () => {
  it("does not render format-pair preset cards", () => {
    renderHome();

    expect(cardFor("heic-to-jpg")).toBeNull();
    expect(cardFor("jpg-to-png")).toBeNull();
    expect(cardFor("wav-to-mp3")).toBeNull();
  });

  it("keeps the generic converter cards", () => {
    renderHome();

    expect(cardFor("convert")).not.toBeNull();
    expect(cardFor("convert-audio")).not.toBeNull();
    expect(cardFor("convert-video")).not.toBeNull();
  });

  it("counts tabs by browsable tools, not presets", () => {
    renderHome();

    const browsable = TOOLS.filter(
      (tool) =>
        !tool.disabled &&
        !tool.experimental &&
        !isConversionPresetId(tool.id) &&
        !isCompressPresetId(tool.id),
    ).length;
    expect(
      screen.getByRole("tab", { name: new RegExp(`^All\\s*${browsable}$`) }),
    ).toBeInTheDocument();
  });

  it("still returns the preset from search", () => {
    renderHome();

    fireEvent.change(screen.getByLabelText(/^Search \d+ tools/), {
      target: { value: "heic to jpg" },
    });

    expect(cardFor("heic-to-jpg")).not.toBeNull();
  });
});

// #6067: the ten target-size compress presets are the same card flood #5434
// removed for format pairs. Grid, section tabs and counts skip them; search
// still finds them.
describe("home browse grid leaves compress presets out", () => {
  it("does not render target-size compress preset cards", () => {
    renderHome();

    expect(cardFor("compress-image-to-50kb")).toBeNull();
    expect(cardFor("compress-pdf-to-100kb")).toBeNull();
    expect(cardFor("compress-pdf-to-2mb")).toBeNull();
  });

  it("keeps the generic compress cards", () => {
    renderHome();

    expect(cardFor("compress")).not.toBeNull();
    expect(cardFor("compress-pdf")).not.toBeNull();
  });

  it("counts section tabs without compress presets", () => {
    renderHome();

    const sectionCount = (section: string, hidePresets: boolean) =>
      TOOLS.filter(
        (tool) =>
          !tool.disabled &&
          !tool.experimental &&
          (!hidePresets || !isConversionPresetId(tool.id)) &&
          (!hidePresets || !isCompressPresetId(tool.id)) &&
          toolSection(tool) === section,
      ).length;
    // The section label comes from the locale so a copy rename (PDF & Documents)
    // doesn't break this count assertion.
    const labelled = (section: "image" | "pdf", count: number) =>
      new RegExp(`^${en.sections[section].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*${count}$`);

    for (const section of ["image", "pdf"] as const) {
      expect(
        screen.getByRole("tab", { name: labelled(section, sectionCount(section, true)) }),
      ).toBeInTheDocument();
      expect(
        screen.getAllByRole("button", { name: labelled(section, sectionCount(section, true)) })
          .length,
      ).toBeGreaterThan(0);
      // The unfiltered count still includes the hidden presets, so seeing it
      // would mean a tab or section header is counting cards the grid omits.
      expect(
        screen.queryByRole("button", { name: labelled(section, sectionCount(section, false)) }),
      ).toBeNull();
      expect(
        screen.queryByRole("tab", { name: labelled(section, sectionCount(section, false)) }),
      ).toBeNull();
    }
  });

  it("still returns the preset from search", () => {
    renderHome();

    fireEvent.change(screen.getByLabelText(/^Search \d+ tools/), {
      target: { value: "compress image to 50kb" },
    });

    expect(cardFor("compress-image-to-50kb")).not.toBeNull();
  });
});
