// @vitest-environment jsdom
import { NO_TEXT_DETECTED_PDF_WARNING } from "@snapotter/shared";
import { de } from "@snapotter/shared/i18n/de.js";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
});

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  setSentryTag: vi.fn(),
}));

vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));

import { ReviewPanel } from "@/components/common/review-panel";
import { I18nProvider, localeLoaders } from "@/contexts/i18n-context";

const deNoTextLayer = de.toolSettings["ocr-pdf-view"].noTextLayer;

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <ReviewPanel
          filename="page.pdf"
          fileSize={900}
          fileType="PDF"
          originalSize={1000}
          downloadUrl="/api/v1/download/job-1/page.pdf"
          onUndo={() => {}}
          onStartOver={() => {}}
          currentToolId="html-to-pdf"
          {...props}
        />
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  storage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ReviewPanel result warnings (#5699)", () => {
  it("renders one line per notice under a warnings heading", () => {
    const warnings = [
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css",
      "1 resource not fetched (remote access is disabled): file:///x.png",
    ];

    renderPanel({ warnings });

    expect(screen.getByTestId("result-warnings")).toBeDefined();
    expect(screen.getByText("Finished with warnings")).toBeDefined();
    for (const warning of warnings) {
      expect(screen.getByText(warning)).toBeDefined();
    }
    expect(screen.getByTestId("result-warnings").querySelectorAll("li")).toHaveLength(2);
    // The result is still usable: the download stays available.
    expect(screen.getByRole("button", { name: /download pdf/i })).toBeDefined();
  });

  it("keeps a comma-separated notice in a single line instead of splitting its URLs", () => {
    const warnings = [
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css",
    ];

    renderPanel({ warnings });

    const items = screen.getByTestId("result-warnings").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain("https://cdn/a.png");
    expect(items[0]?.textContent).toContain("https://cdn/b.css");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["empty", []],
  ])("shows no warnings area when warnings is %s", (_label, warnings) => {
    renderPanel({ warnings });

    expect(screen.queryByTestId("result-warnings")).toBeNull();
    expect(screen.queryByText("Finished with warnings")).toBeNull();
  });
});

// #5997: ocr-pdf's no-text notice arrives as an English protocol string, kept
// verbatim for API consumers. The panel renders it in the active locale, as the
// auto-subtitles and transcribe-audio panels do with their own empty-result
// notices.
describe("ReviewPanel empty-result notice localization (#5997)", () => {
  it("has translated copy that differs from the server string, or the check below proves nothing", () => {
    expect(deNoTextLayer).not.toBe(NO_TEXT_DETECTED_PDF_WARNING);
  });

  it("renders the no-text notice in the active locale instead of the server's English", async () => {
    storage.set("snapotter-locale", "de");
    vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });

    renderPanel({ warnings: [NO_TEXT_DETECTED_PDF_WARNING] });

    expect(await screen.findByText(deNoTextLayer)).toBeDefined();
    expect(screen.queryByText(NO_TEXT_DETECTED_PDF_WARNING)).toBeNull();
  });

  it("leaves other tools' notices verbatim", async () => {
    storage.set("snapotter-locale", "de");
    vi.spyOn(localeLoaders, "de").mockResolvedValue({ de });
    const notice = "1 resource not fetched (remote access is disabled): file:///x.png";

    renderPanel({ warnings: [notice] });

    expect(await screen.findByText(notice)).toBeDefined();
    expect(screen.queryByText(deNoTextLayer)).toBeNull();
  });
});
