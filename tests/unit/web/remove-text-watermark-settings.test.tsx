// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/contexts/i18n-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/contexts/i18n-context")>();
  const { en: english } = await import("@snapotter/shared");
  return {
    ...actual,
    useTranslation: () => ({
      t: english,
      locale: "en",
      dir: "ltr",
      setLocale: () => {},
      supportedLocales: [],
    }),
  };
});

const mocks = vi.hoisted(() => ({
  processFiles: vi.fn(),
  processAllFiles: vi.fn(),
  bridge: { settings: {} as Record<string, unknown>, apply: (_: Record<string, unknown>) => {} },
}));

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles: mocks.processFiles,
    processAllFiles: mocks.processAllFiles,
    processing: false,
    error: null,
    downloadUrl: null,
    progress: null,
  }),
}));

vi.mock("@/components/tools/tool-presets", () => ({
  useToolPresetBridge: (
    _toolId: string,
    settings: Record<string, unknown>,
    apply: (next: Record<string, unknown>) => void,
  ) => {
    mocks.bridge.settings = settings;
    mocks.bridge.apply = apply;
  },
}));

import { RemoveTextWatermarkSettings } from "@/components/tools/remove-text-watermark-settings";
import { useFileStore } from "@/stores/file-store";

const ts = en.toolSettings["remove-text-watermark"];

function png(name: string) {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
}

describe("RemoveTextWatermarkSettings", () => {
  beforeEach(() => {
    mocks.processFiles.mockReset();
    mocks.processAllFiles.mockReset();
    useFileStore.getState().reset();
    useFileStore.getState().setFiles([png("a.png")]);
  });

  afterEach(() => cleanup());

  it("holds the submit until there is a region or detection is on", () => {
    render(<RemoveTextWatermarkSettings />);
    expect(screen.getByTestId("rtw-submit")).toBeDisabled();
    expect(screen.getByText(ts.needsRegionOrDetect)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("rtw-detect"));
    expect(screen.getByTestId("rtw-submit")).toBeEnabled();
    fireEvent.click(screen.getByTestId("rtw-detect"));
    expect(screen.getByTestId("rtw-submit")).toBeDisabled();

    fireEvent.click(screen.getByTestId("rtw-template-bottomStrip"));
    expect(screen.getByTestId("rtw-submit")).toBeEnabled();
  });

  it("submits regions as fractions of the image", () => {
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-template-bottomRight"));
    fireEvent.click(screen.getByTestId("rtw-submit"));
    expect(mocks.processFiles).toHaveBeenCalledTimes(1);
    const settings = mocks.processFiles.mock.calls[0][1];
    expect(settings.regions).toEqual([{ x: 0.6, y: 0.85, width: 0.4, height: 0.15 }]);
    expect(settings.detect).toBe(false);
  });

  it("keeps an edited region inside the image", () => {
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-template-bottomRight"));
    fireEvent.change(screen.getByTestId("rtw-region-0-x"), { target: { value: "95" } });
    const [region] = mocks.bridge.settings.regions as Array<{ x: number; width: number }>;
    expect(region.x).toBeCloseTo(0.95);
    expect(region.x + region.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(region.width).toBeGreaterThan(0);
  });

  it("clamps width and height against the region's origin", () => {
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-template-bottomRight")); // x 0.6, y 0.85
    fireEvent.change(screen.getByTestId("rtw-region-0-width"), { target: { value: "100" } });
    fireEvent.change(screen.getByTestId("rtw-region-0-height"), { target: { value: "100" } });
    const [region] = mocks.bridge.settings.regions as Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    expect(region.x + region.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(region.y + region.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(region.width).toBeCloseTo(0.4);
    expect(region.height).toBeCloseTo(0.15);
  });

  it("pulls the size back in when the origin moves past it", () => {
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-template-centerBand")); // full width, y 0.4
    fireEvent.change(screen.getByTestId("rtw-region-0-x"), { target: { value: "50" } });
    fireEvent.change(screen.getByTestId("rtw-region-0-y"), { target: { value: "90" } });
    const [region] = mocks.bridge.settings.regions as Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    expect(region.x + region.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(region.y + region.height).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("caps the region list and removes by row", () => {
    render(<RemoveTextWatermarkSettings />);
    for (let i = 0; i < 12; i++) fireEvent.click(screen.getByTestId("rtw-add-region"));
    expect(mocks.bridge.settings.regions).toHaveLength(8);
    expect(screen.getByTestId("rtw-add-region")).toBeDisabled();
    fireEvent.click(screen.getByTestId("rtw-region-remove-0"));
    expect(mocks.bridge.settings.regions).toHaveLength(7);
  });

  it("loads a saved preset, dropping malformed regions", () => {
    render(<RemoveTextWatermarkSettings />);
    act(() => {
      mocks.bridge.apply({
        regions: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, { x: "bad" }, null],
        detect: true,
        sensitivity: 80,
        detector: "best",
        outputFormat: "webp",
      });
    });
    expect(mocks.bridge.settings).toMatchObject({
      regions: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }],
      detect: true,
      sensitivity: 80,
      detector: "best",
      outputFormat: "webp",
    });
  });

  it("drops saved regions the API would reject and clamps saved sliders", () => {
    render(<RemoveTextWatermarkSettings />);
    act(() => {
      mocks.bridge.apply({
        regions: [
          { x: 0.9, y: 0, width: 0.5, height: 0.1 },
          { x: 0, y: 0, width: 0, height: 0.1 },
          { x: -0.1, y: 0, width: 0.2, height: 0.1 },
          { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
        ],
        sensitivity: 140.6,
        padding: -5,
      });
    });
    expect(mocks.bridge.settings).toMatchObject({
      regions: [{ x: 0.5, y: 0.5, width: 0.5, height: 0.5 }],
      sensitivity: 100,
      padding: 0,
    });
  });

  it("offers the sensitivity slider only for the Fast detector", () => {
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-detect"));
    expect(screen.getByTestId("rtw-sensitivity")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("rtw-detector-best"));
    expect(screen.queryByTestId("rtw-sensitivity")).not.toBeInTheDocument();
  });

  it("runs the whole selection as a batch", () => {
    useFileStore.getState().setFiles([png("a.png"), png("b.png")]);
    render(<RemoveTextWatermarkSettings />);
    fireEvent.click(screen.getByTestId("rtw-detect"));
    fireEvent.click(screen.getByTestId("rtw-submit"));
    expect(mocks.processAllFiles).toHaveBeenCalledTimes(1);
    expect(mocks.processFiles).not.toHaveBeenCalled();
  });
});
