// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en, TOOL_SETTING_LIMITS } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/hooks/use-tool-processor", () => ({
  useToolProcessor: () => ({
    processFiles: vi.fn(),
    processAllFiles: vi.fn(),
    processing: false,
    error: null,
    downloadUrl: null,
    progress: { phase: "idle", percent: 0, stage: undefined, elapsed: 0 },
    resultPayload: null,
    originalSize: null,
  }),
}));

vi.mock("@/contexts/i18n-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/contexts/i18n-context")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: en,
      locale: "en",
      dir: "ltr",
      setLocale: () => {},
      supportedLocales: [],
    }),
  };
});

import { BorderControls } from "@/components/tools/border-settings";
import { ColorControls } from "@/components/tools/color-settings";
import { LqipPlaceholderSettings } from "@/components/tools/lqip-placeholder-settings";
import { QrGenerateSettings } from "@/components/tools/qr-generate-settings";
import { SharpeningSettings } from "@/components/tools/sharpening-settings";
import { WatermarkTextControls } from "@/components/tools/watermark-text-settings";

afterEach(cleanup);

// #4406 raised the API maxima. These panels stopped at the old, lower values,
// so the control was the stricter guard (#5766). Each max must come from the
// same shared table the route validates against.
describe("settings panel caps match the shared tool-setting limits", () => {
  it("lets the border width slider reach the shared ceiling", () => {
    const { container } = render(<BorderControls />);
    expect(container.querySelector("#border-width")).toHaveAttribute(
      "max",
      String(TOOL_SETTING_LIMITS.border.borderWidth),
    );
  });

  it("lets the watermark font size slider reach the shared ceiling", () => {
    const { container } = render(<WatermarkTextControls />);
    expect(container.querySelector("#watermark-text-font-size")).toHaveAttribute(
      "max",
      String(TOOL_SETTING_LIMITS["watermark-text"].fontSize),
    );
  });

  it("lets the lqip width slider reach the shared ceiling", () => {
    const { container } = render(<LqipPlaceholderSettings />);
    expect(container.querySelector("#lqip-width")).toHaveAttribute(
      "max",
      String(TOOL_SETTING_LIMITS["lqip-placeholder"].width),
    );
  });

  it("lets the unsharp amount slider reach the shared ceiling", () => {
    const { container } = render(<SharpeningSettings />);
    fireEvent.click(screen.getByRole("button", { name: en.toolSettings.sharpening.unsharpMask }));
    expect(container.querySelector("#sharpen-slider-amount")).toHaveAttribute(
      "max",
      String(TOOL_SETTING_LIMITS.sharpening.amount),
    );
  });

  it("lets the QR size slider reach the shared ceiling", () => {
    const { container } = render(<QrGenerateSettings />);
    expect(container.querySelector("#qr-size")).toHaveAttribute(
      "max",
      String(TOOL_SETTING_LIMITS["qr-generate"].size),
    );
  });

  // Hue is periodic and the route wraps any integer into -180..180, so one
  // period already exposes every distinct rotation. A value injected from a
  // saved preset must not be clamped on the way back to the request.
  it("keeps a hue outside one period instead of clamping it", () => {
    const onChange = vi.fn();
    const { container } = render(
      <ColorControls toolId="adjust-colors" settings={{ hue: 540 }} onChange={onChange} />,
    );
    expect(container.querySelector("#color-slider-hue")).toHaveAttribute("max", "180");
    expect(container.querySelector("#color-slider-hue")).toHaveAttribute("min", "-180");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hue: 540 }));
  });
});
