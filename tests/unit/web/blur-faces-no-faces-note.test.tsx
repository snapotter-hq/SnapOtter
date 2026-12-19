// @vitest-environment jsdom

/**
 * #6049: blur-faces printed the server's English no-faces warning verbatim in
 * every locale, unlike auto-subtitles and transcribe-audio, which translate
 * their empty-result notices. Asserted against the German bundle because the
 * provider defaults to English, so an English assertion would pass either way.
 */

import "@testing-library/jest-dom/vitest";
import { de } from "@snapotter/shared/i18n/de.js";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

const useToolProcessor = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-tool-processor", () => ({ useToolProcessor }));

vi.mock("@/components/common/result-download-link", () => ({
  ResultDownloadLink: () => null,
}));

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  setSentryTag: vi.fn(),
}));

import { BlurFacesSettings } from "@/components/tools/blur-faces-settings";
import { I18nProvider, localeLoaders } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const SERVER_WARNING = "No faces detected in this image. Try increasing detection sensitivity.";
const deNote = de.toolSettings["blur-faces"].noFacesDetected;
const deSubmit = de.toolSettings["blur-faces"].submit;

function processorResult(overrides: Record<string, unknown> = {}) {
  return {
    processFiles: vi.fn(),
    processAllFiles: vi.fn(),
    processing: false,
    error: null,
    warning: SERVER_WARNING,
    downloadUrl: "/api/v1/download/job-1/faces.jpg",
    originalSize: 1000,
    processedSize: 900,
    progress: null,
    ...overrides,
  };
}

function renderDe() {
  storage.set("snapotter-locale", "de");
  // The real de chunk import can outlast findBy's 1 s budget on a slow host (#5202).
  vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });
  return render(
    <I18nProvider>
      <BlurFacesSettings />
    </I18nProvider>,
  );
}

beforeEach(() => {
  storage.clear();
  useToolProcessor.mockReturnValue(processorResult());
  useFileStore.setState({ files: [], processing: false, error: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useFileStore.setState({ files: [], processing: false, error: null });
});

describe("blur-faces no-faces notice localization (#6049)", () => {
  it("has German copy that differs from the server string, or the checks below prove nothing", () => {
    expect(deNote).not.toBe(SERVER_WARNING);
  });

  it("shows the notice in the active locale instead of the server's English", async () => {
    renderDe();

    expect(await screen.findByText(deNote)).toBeInTheDocument();
    expect(screen.queryByText(SERVER_WARNING)).toBeNull();
  });

  it("shows nothing when the server sent no warning", async () => {
    useToolProcessor.mockReturnValue(processorResult({ warning: null }));

    renderDe();

    expect(await screen.findByRole("button", { name: deSubmit })).toBeInTheDocument();
    expect(screen.queryByText(deNote)).toBeNull();
    expect(screen.queryByText(SERVER_WARNING)).toBeNull();
  });
});
