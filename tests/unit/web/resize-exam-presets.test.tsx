// @vitest-environment jsdom

/**
 * Exam and portal photo/signature presets (#1073). The panel fills the pixel
 * box a portal publishes, shows the KB band it accepts, and cites the page the
 * numbers came from. A portal that publishes only a KB band still selects, to
 * show its ceiling and source, but never invents a pixel box.
 */

import "@testing-library/jest-dom/vitest";
import { EXAM_PRESETS } from "@snapotter/shared";
import { en } from "@snapotter/shared/i18n/en.js";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processFiles = vi.hoisted(() => vi.fn());
const processAllFiles = vi.hoisted(() => vi.fn());

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles,
    processAllFiles,
    processing: false,
    error: null,
    downloadUrl: null,
    progress: { phase: "idle", percent: 0, elapsed: 0 },
  }),
}));

import { ResizeSettings } from "@/components/tools/resize-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const copy = en.toolSettings;
const examCopy = copy.examPresets;

function open(ui: ReactNode) {
  render(<I18nProvider>{ui}</I18nProvider>);
}

function openPresetsTab() {
  open(<ResizeSettings />);
  fireEvent.click(screen.getByRole("button", { name: copy.resize.presets }));
}

function openCustomSizeTab() {
  fireEvent.click(screen.getByRole("button", { name: copy.resize.customSize }));
}

beforeEach(() => {
  processFiles.mockReset();
  processAllFiles.mockReset();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  });
  useFileStore.getState().reset();
  useFileStore.getState().setFiles([new File(["a"], "icon.png", { type: "image/png" })]);
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("resize exam presets", () => {
  it("lists exam presets above the social media platforms", () => {
    openPresetsTab();
    expect(screen.getByText(examCopy.title)).toBeInTheDocument();
    expect(screen.getByText(examCopy.note)).toBeInTheDocument();
  });

  it("fills the published pixel box and submits it with a filling crop", () => {
    openPresetsTab();
    fireEvent.click(screen.getByTestId("exam-preset-ssc-photo"));
    fireEvent.click(screen.getByTestId("resize-submit"));
    expect(processFiles.mock.calls[0][1]).toMatchObject({
      width: 413,
      height: 531,
      fit: "cover",
    });
    // Exam rows have no server-side canvas, so the payload must not carry a
    // platform preset id the resize route would reject (#1071).
    expect(processFiles.mock.calls[0][1]).not.toHaveProperty("preset");

    openCustomSizeTab();
    expect(screen.getByLabelText(copy.resize.widthPx)).toHaveValue(413);
    expect(screen.getByLabelText(copy.resize.heightPx)).toHaveValue(531);
  });

  it("fills a signature box as published in pixels", () => {
    openPresetsTab();
    fireEvent.click(screen.getByTestId("exam-preset-ibps-signature"));
    fireEvent.click(screen.getByTestId("resize-submit"));
    expect(processFiles.mock.calls[0][1]).toMatchObject({ width: 140, height: 60 });
  });

  it("shows the KB band on every row", () => {
    openPresetsTab();
    expect(
      within(screen.getByTestId("exam-preset-ssc-photo")).getByText("20-50 KB"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("exam-preset-us-visa-photo")).getByText("Up to 240 KB"),
    ).toBeInTheDocument();
  });

  it("cites the source and the check date for the selected preset", () => {
    openPresetsTab();
    expect(screen.queryByTestId("exam-preset-source")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("exam-preset-gate-photo"));
    const source = screen.getByTestId("exam-preset-source");
    const gate = EXAM_PRESETS.find((preset) => preset.id === "gate-photo");
    expect(gate).toBeDefined();
    expect(source).toHaveTextContent(examCopy.source);
    expect(source).toHaveTextContent(`checked ${gate?.source.lastChecked}`);
    const link = within(source).getByRole("link");
    expect(link).toHaveAttribute(
      "href",
      "https://gate2026.iitg.ac.in/photograph-and-signature.html",
    );
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("selects a KB-only portal for its cap and source without inventing a box", () => {
    openPresetsTab();
    const neet = screen.getByTestId("exam-preset-neet-photo");
    expect(within(neet).getByText(examCopy.noPixels)).toBeInTheDocument();
    expect(within(neet).getByText("10-200 KB")).toBeInTheDocument();

    fireEvent.click(neet);
    expect(neet).toHaveAttribute("aria-pressed", "true");
    const source = screen.getByTestId("exam-preset-source");
    expect(within(source).getByRole("link")).toHaveAttribute(
      "href",
      "https://neet.nta.nic.in/document/information-bulletin-english/",
    );
    // There is no pixel box to apply, so there is nothing to submit.
    expect(screen.getByTestId("resize-submit")).toBeDisabled();
    expect(processFiles).not.toHaveBeenCalled();
  });

  it("clears the box when the active preset is clicked again", () => {
    openPresetsTab();
    fireEvent.click(screen.getByTestId("exam-preset-ibps-photo"));
    openCustomSizeTab();
    expect(screen.getByLabelText(copy.resize.widthPx)).toHaveValue(200);
    fireEvent.click(screen.getByRole("button", { name: copy.resize.presets }));
    fireEvent.click(screen.getByTestId("exam-preset-ibps-photo"));
    openCustomSizeTab();
    expect(screen.getByLabelText(copy.resize.widthPx)).toHaveValue(null);
    expect(screen.getByLabelText(copy.resize.heightPx)).toHaveValue(null);
    expect(screen.queryByTestId("exam-preset-source")).not.toBeInTheDocument();
  });

  it("drops the platform selection when an exam preset is chosen", () => {
    openPresetsTab();
    fireEvent.click(screen.getAllByRole("button", { name: /1080 x 1080/ })[0]);
    openCustomSizeTab();
    expect(screen.getByLabelText(copy.resize.widthPx)).toHaveValue(1080);
    fireEvent.click(screen.getByRole("button", { name: copy.resize.presets }));
    fireEvent.click(screen.getByTestId("exam-preset-ibps-photo"));
    openCustomSizeTab();
    expect(screen.getByLabelText(copy.resize.widthPx)).toHaveValue(200);
  });
});
