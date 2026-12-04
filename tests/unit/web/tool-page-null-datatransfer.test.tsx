// @vitest-environment jsdom
import { en } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastErrorSpy = vi.hoisted(() => vi.fn());

vi.mock("../../../apps/web/node_modules/sonner/dist/index.mjs", () => ({
  toast: {
    error: toastErrorSpy,
    info: vi.fn(),
  },
}));

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

import { I18nProvider } from "@/contexts/i18n-context";
import { ToolPage } from "@/pages/tool-page";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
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

function renderToolPage(path = "/image/resize") {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/pdf/merge-pdf" data-testid="switch-tool">
          Switch tool
        </Link>
        <Routes>
          <Route path="/:section/:toolId" element={<ToolPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  storageMap.clear();
  toastErrorSpy.mockClear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("localStorage", localStorageMock);
  class MockURL extends URL {
    static createObjectURL = () => "blob:original-input-1";
    static revokeObjectURL = () => {};
  }
  vi.stubGlobal("URL", MockURL);
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ authEnabled: false }), { status: 200 })),
    ),
  );
  useFileStore.getState().reset();
  useSettingsStore.setState({ disabledTools: [], loaded: true, loadError: false });
  useFeaturesStore.setState({ bundles: [], loaded: false, loadError: false });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useFileStore.getState().reset();
  useSettingsStore.setState({ disabledTools: [], loaded: false, loadError: false });
  useFeaturesStore.setState({ bundles: [], loaded: false, loadError: false });
});

function fireWithoutGlobalError(
  fire: () => void,
  target: Window = window,
): ReturnType<typeof vi.fn> {
  // React 19 reports an error thrown from an event handler as a global error event,
  // so it never reaches the caller's stack. Listen for it instead.
  const onError = vi.fn();
  target.addEventListener("error", onError);
  try {
    fire();
  } finally {
    target.removeEventListener("error", onError);
  }
  return onError;
}

describe("ToolPage drag handlers with a null dataTransfer (#4205)", () => {
  it("ignores a dragenter with a null dataTransfer and keeps the drop overlay hidden", async () => {
    renderToolPage("/image/resize");

    const initialPng = new File(["png-bytes"], "photo.png", { type: "image/png" });
    await act(async () => {
      useFileStore.getState().setFiles([initialPng]);
    });

    const imageArea = screen.getByLabelText(en.a11y.imageArea);
    const onError = fireWithoutGlobalError(() => {
      fireEvent.dragEnter(imageArea, { dataTransfer: null });
    });

    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByText(en.dropzone.dropToReplace)).toBeNull();
  });

  it("ignores a drop with a null dataTransfer without loading files or showing a toast", async () => {
    renderToolPage("/image/resize");

    const initialPng = new File(["png-bytes"], "photo.png", { type: "image/png" });
    await act(async () => {
      useFileStore.getState().setFiles([initialPng]);
    });

    const imageArea = screen.getByLabelText(en.a11y.imageArea);
    const onError = fireWithoutGlobalError(() => {
      fireEvent.drop(imageArea, { dataTransfer: null });
    });

    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByText(en.dropzone.dropToReplace)).toBeNull();
    expect(toastErrorSpy).not.toHaveBeenCalled();
    expect(useFileStore.getState().files).toEqual([initialPng]);
  });
});
