// @vitest-environment jsdom

/**
 * The Resize panel used to start on "Crop to fit", so an off-ratio width and
 * height silently cut the image edges off, while a bare API call letterboxed
 * the same request (#4824). The panel now starts on "Fit inside" like the API;
 * presets still crop on purpose and say so, and a saved step keeps its fit.
 */

import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared/i18n/en.js";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

import { ResizeControls, ResizeSettings } from "@/components/tools/resize-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

const copy = en.toolSettings.resize;

function open(ui: ReactNode) {
  render(<I18nProvider>{ui}</I18nProvider>);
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

describe("Resize panel fit default (#4824)", () => {
  it("sends contain for an off-ratio width and height when the fit mode is untouched", () => {
    open(<ResizeSettings />);
    expect(screen.getByRole("button", { name: copy.fitInside })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: copy.cropToFit })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "32" } });
    fireEvent.change(screen.getByLabelText(copy.heightPx), { target: { value: "32" } });
    fireEvent.click(screen.getByTestId("resize-submit"));

    expect(processFiles).toHaveBeenCalledTimes(1);
    expect(processFiles.mock.calls[0][1]).toMatchObject({ width: 32, height: 32, fit: "contain" });
  });

  it("still sends cover when the user picks Crop to fit", () => {
    open(<ResizeSettings />);
    fireEvent.click(screen.getByRole("button", { name: copy.cropToFit }));
    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "32" } });
    fireEvent.change(screen.getByLabelText(copy.heightPx), { target: { value: "32" } });
    fireEvent.click(screen.getByTestId("resize-submit"));

    expect(processFiles.mock.calls[0][1]).toMatchObject({ fit: "cover" });
  });

  it("keeps presets on cover and tells the user they crop", () => {
    open(<ResizeSettings />);
    fireEvent.click(screen.getByRole("button", { name: copy.presets }));
    expect(screen.getByText(copy.presetsCropNote)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /1080 x 1080/ })[0]);
    fireEvent.click(screen.getByTestId("resize-submit"));

    expect(processFiles.mock.calls[0][1]).toMatchObject({
      preset: "instagram-post-square",
      fit: "cover",
    });
  });

  it("sends a preset with Fit inside and the chosen background colour", () => {
    open(<ResizeSettings />);
    fireEvent.click(screen.getByRole("button", { name: copy.presets }));
    fireEvent.click(screen.getAllByRole("button", { name: /1080 x 1080/ })[0]);
    fireEvent.click(screen.getByRole("button", { name: copy.fitInside }));

    expect(screen.queryByText(copy.presetsCropNote)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(en.toolSettings["image-pad"].color), {
      target: { value: "#00ff00" },
    });
    fireEvent.click(screen.getByTestId("resize-submit"));

    expect(processFiles.mock.calls[0][1]).toMatchObject({
      preset: "instagram-post-square",
      fit: "contain",
      background: "#00ff00",
    });
  });

  it("keeps a saved step's fit instead of the new default", () => {
    const onChange = vi.fn();
    open(
      <ResizeControls settings={{ width: 300, height: 200, fit: "cover" }} onChange={onChange} />,
    );

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 300, height: 200, fit: "cover" }),
    );
    expect(screen.getByRole("button", { name: copy.cropToFit })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("gives a new pipeline step contain when it has no saved fit", () => {
    const onChange = vi.fn();
    open(<ResizeControls settings={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "300" } });
    fireEvent.change(screen.getByLabelText(copy.heightPx), { target: { value: "200" } });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 300, height: 200, fit: "contain" }),
    );
  });
});

describe("Resize original dimensions (#5448)", () => {
  it.each([
    ["photo.png", "image/png"],
    ["photo.jpg", "image/jpeg"],
    ["photo.webp", "image/webp"],
  ])("reads the original dimensions for a native upload (%s)", (name, type) => {
    let probe: NativeImageProbe | undefined;
    class NativeImageProbe {
      src = "";
      naturalWidth = 640;
      naturalHeight = 480;
      onload: (() => void) | null = null;

      constructor() {
        probe = this;
      }
    }
    vi.stubGlobal("Image", NativeImageProbe);
    useFileStore.getState().setFiles([new File(["image"], name, { type })]);
    const entry = useFileStore.getState().currentEntry;
    expect(entry?.originalWidth).toBeNull();
    expect(entry?.originalHeight).toBeNull();
    open(<ResizeControls />);

    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", copy.auto);
    expect(probe?.src).toBe(entry?.blobUrl);
    act(() => probe?.onload?.());

    expect(screen.getByText("Original: 640 x 480")).toBeInTheDocument();
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", "640");
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", "480");
    expect(screen.getByLabelText(copy.widthPx)).toHaveValue(null);
    expect(screen.getByLabelText(copy.heightPx)).toHaveValue(null);
  });

  it("shows the dimensions as hints, without setting the requested output size", () => {
    useFileStore.getState().updateEntry(0, { originalWidth: 4000, originalHeight: 3000 });
    const onChange = vi.fn();
    open(<ResizeControls onChange={onChange} />);

    expect(screen.getByText("Original: 4000 x 3000")).toBeInTheDocument();
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", "4000");
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", "3000");
    expect(screen.getByLabelText(copy.widthPx)).toHaveAccessibleDescription(
      "Original: 4000 x 3000",
    );
    expect(screen.getByLabelText(copy.widthPx)).toHaveValue(null);
    expect(screen.getByLabelText(copy.heightPx)).toHaveValue(null);
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty("width");
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty("height");
  });

  it("shows Auto until the selected image has dimensions", () => {
    open(<ResizeControls />);

    expect(screen.queryByText(/Original:/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", copy.auto);
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", copy.auto);

    act(() => {
      useFileStore.getState().updateEntry(0, { originalWidth: 1024, originalHeight: 768 });
    });
    expect(screen.getByText("Original: 1024 x 768")).toBeInTheDocument();
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", "1024");
  });

  it("identifies the selected file in a mixed-size batch and preserves typed values", () => {
    const store = useFileStore.getState();
    store.setFiles([
      new File(["a"], "landscape.png", { type: "image/png" }),
      new File(["b"], "portrait.png", { type: "image/png" }),
    ]);
    store.updateEntry(0, { originalWidth: 4000, originalHeight: 3000 });
    store.updateEntry(1, { originalWidth: 600, originalHeight: 900 });
    open(<ResizeControls />);

    expect(screen.getByText(/Original: 4000/)).toHaveTextContent("landscape.png");
    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "500" } });
    act(() => store.setSelectedIndex(1));
    expect(screen.getByText(/Original: 600/)).toHaveTextContent("portrait.png");
    expect(screen.getByLabelText(copy.widthPx)).toHaveValue(500);
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", copy.auto);
  });

  it("reverts the counterpart placeholder to Auto once a field is typed", () => {
    useFileStore.getState().updateEntry(0, { originalWidth: 4000, originalHeight: 3000 });
    open(<ResizeControls />);

    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", "3000");
    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "800" } });
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", copy.auto);
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", copy.auto);
    expect(screen.getByText("Original: 4000 x 3000")).toBeInTheDocument();
  });

  it("falls back to Auto when the browser probe fails to load the image", () => {
    let probe: NativeImageProbe | undefined;
    class NativeImageProbe {
      src = "";
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        probe = this;
      }
    }
    vi.stubGlobal("Image", NativeImageProbe);
    useFileStore.getState().setFiles([new File(["image"], "broken.png", { type: "image/png" })]);
    open(<ResizeControls />);

    act(() => probe?.onerror?.());

    expect(screen.queryByText(/Original:/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(copy.widthPx)).toHaveAttribute("placeholder", copy.auto);
    expect(screen.getByLabelText(copy.heightPx)).toHaveAttribute("placeholder", copy.auto);
  });
});

describe("Resize physical units (#1063)", () => {
  it("sends cm dimensions with the DPI and shows the computed pixel size", () => {
    open(<ResizeSettings />);

    fireEvent.change(screen.getByLabelText(copy.unit), { target: { value: "cm" } });
    fireEvent.change(screen.getByLabelText("Width (cm)"), { target: { value: "3.5" } });
    fireEvent.change(screen.getByLabelText("Height (cm)"), { target: { value: "4.5" } });

    expect(screen.getByText("Output: 413 x 531 px at 300 DPI")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("resize-submit"));
    expect(processFiles).toHaveBeenCalledTimes(1);
    expect(processFiles.mock.calls[0][1]).toMatchObject({
      width: 3.5,
      height: 4.5,
      unit: "cm",
      dpi: 300,
      fit: "contain",
    });
  });

  it("keeps a pixel request free of unit and dpi keys", () => {
    open(<ResizeSettings />);

    fireEvent.change(screen.getByLabelText(copy.widthPx), { target: { value: "320" } });
    fireEvent.change(screen.getByLabelText(copy.heightPx), { target: { value: "200" } });
    fireEvent.click(screen.getByTestId("resize-submit"));

    const payload = processFiles.mock.calls[0][1];
    expect(payload).toMatchObject({ width: 320, height: 200 });
    expect(payload).not.toHaveProperty("unit");
    expect(payload).not.toHaveProperty("dpi");
  });

  it("blocks submit when the physical size converts past the pixel ceiling", () => {
    open(<ResizeSettings />);

    fireEvent.change(screen.getByLabelText(copy.unit), { target: { value: "in" } });
    fireEvent.change(screen.getByLabelText("Width (in)"), { target: { value: "100" } });

    expect(screen.getByTestId("resize-submit")).toBeDisabled();
    expect(
      screen.getByText(copy.maxDimensionExceeded.replace("{max}", "16383")),
    ).toBeInTheDocument();
  });
});
