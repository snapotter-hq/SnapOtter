// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const processFiles = vi.hoisted(() => vi.fn());
const processAllFiles = vi.hoisted(() => vi.fn());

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

import { ImageDpiControls, ImageDpiSettings } from "@/components/tools/image-dpi-settings";
import { I18nProvider } from "@/contexts/i18n-context";
import { useFileStore } from "@/stores/file-store";

function imageFile(name = "photo.png", type = "image/png") {
  return new File(["input"], name, { type });
}

function infoBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    filename: "photo.png",
    fileSize: 2048,
    width: 200,
    height: 150,
    format: "png",
    channels: 4,
    hasAlpha: false,
    colorSpace: "srgb",
    density: null,
    isProgressive: false,
    orientation: null,
    hasProfile: false,
    hasExif: false,
    hasIcc: false,
    hasXmp: false,
    bitDepth: "uchar",
    pages: 1,
    histogram: [{ channel: "red", min: 0, max: 255, mean: 128, stdev: 40 }],
    ...overrides,
  });
}

function stubInfo(payload: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith("/api/v1/tools/image/info")) {
        return new Response("{}", { status: 200 });
      }
      return new Response(infoBody(payload), { status: 200 });
    }),
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => "blob:fake"),
      revokeObjectURL: vi.fn(),
    }),
  );
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  });
  useFileStore.getState().reset();
  processFiles.mockClear();
  processAllFiles.mockClear();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ImageDpiSettings (#1062)", () => {
  it("reports the current DPI and the tag-only outcome", async () => {
    stubInfo({ density: 72 });
    useFileStore.getState().setFiles([imageFile()]);
    render(
      <I18nProvider>
        <ImageDpiSettings />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByText("72 DPI")).toBeInTheDocument());
    expect(screen.getByText("Pixels stay 200 x 150. Prints at 0.7 x 0.5 in.")).toBeInTheDocument();
  });

  it("states the resampled pixel size when resample mode is chosen", async () => {
    stubInfo({ density: 72 });
    useFileStore.getState().setFiles([imageFile()]);
    render(
      <I18nProvider>
        <ImageDpiSettings />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByText("72 DPI")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Resample pixels" }));
    expect(
      screen.getByText("Prints at 2.8 x 2.1 in. Pixels become 833 x 625."),
    ).toBeInTheDocument();
  });

  it("disables resampling when the file carries no DPI", async () => {
    stubInfo({ density: null });
    useFileStore.getState().setFiles([imageFile()]);
    render(
      <I18nProvider>
        <ImageDpiSettings />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByText("No DPI found")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Resample pixels" })).toBeDisabled();
    expect(screen.getByText(/carries no DPI/)).toBeInTheDocument();
  });

  it("refuses a format that cannot store a resolution", async () => {
    stubInfo({ format: "webp", density: null });
    useFileStore.getState().setFiles([imageFile("photo.webp", "image/webp")]);
    render(
      <I18nProvider>
        <ImageDpiSettings />
      </I18nProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText(/cannot store a print resolution/)).toBeInTheDocument(),
    );
    expect(screen.getByTestId("image-dpi-submit")).toBeDisabled();
  });

  it("submits the chosen DPI and mode", async () => {
    stubInfo({ density: 72 });
    useFileStore.getState().setFiles([imageFile()]);
    render(
      <I18nProvider>
        <ImageDpiSettings />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByText("72 DPI")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Target DPI"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Resample pixels" }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("image-dpi-submit"));
    });

    expect(processFiles).toHaveBeenCalledWith(expect.any(Array), { dpi: 150, mode: "resample" });
  });
});

describe("ImageDpiControls (#1062)", () => {
  it("emits the defaults for a pipeline step", () => {
    const onChange = vi.fn();
    render(<ImageDpiControls onChange={onChange} />);
    expect(onChange).toHaveBeenCalledWith({ dpi: 300, mode: "metadataOnly" });
  });

  it("emits a preset when one is clicked", () => {
    const onChange = vi.fn();
    render(<ImageDpiControls onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "600" }));
    expect(onChange).toHaveBeenLastCalledWith({ dpi: 600, mode: "metadataOnly" });
  });
});
