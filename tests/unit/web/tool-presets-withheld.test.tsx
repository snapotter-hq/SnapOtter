// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
  revokePreviewUrl: vi.fn(),
}));

const auth = vi.hoisted(() => ({ toolPresetsEnabled: false, loading: false }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    hasPermission: () => false,
    libraryEnabled: false,
    jobHistoryEnabled: false,
    toolPresetsEnabled: auth.toolPresetsEnabled,
    authEnabled: false,
    authOptional: false,
    isAuthenticated: false,
    isAnonymous: true,
    role: "user",
    loading: auth.loading,
  }),
}));

vi.mock("@/components/tools/tool-presets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/tools/tool-presets")>();
  return {
    ...actual,
    ToolPresetsBar: () => <div data-testid="tool-presets-bar" />,
  };
});

import { I18nProvider } from "@/contexts/i18n-context";
import { ToolPage } from "@/pages/tool-page";
import { useFileStore } from "@/stores/file-store";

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

function renderToolPage() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/image/resize"]}>
        <Routes>
          <Route path="/:section/:toolId" element={<ToolPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

async function loadResizeFile() {
  await act(async () => {
    useFileStore.getState().setFiles([new File(["img"], "photo.png", { type: "image/png" })]);
  });
  await screen.findByRole("button", { name: en.toolSettings.resize.submit });
}

beforeEach(() => {
  storageMap.clear();
  auth.toolPresetsEnabled = false;
  auth.loading = false;
  vi.stubGlobal("localStorage", localStorageMock);
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:original-input",
      revokeObjectURL: () => {},
    }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ settings: {} }), { status: 200 }))),
  );
  useFileStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("ToolPage preset controls", () => {
  it("hides the preset bar when toolPresetsEnabled is false", async () => {
    renderToolPage();
    await loadResizeFile();

    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
  });

  it("shows the preset bar when toolPresetsEnabled is true", async () => {
    auth.toolPresetsEnabled = true;
    renderToolPage();
    await loadResizeFile();

    expect(screen.getByTestId("tool-presets-bar")).toBeTruthy();
  });

  it("waits for auth to load before showing the preset bar", async () => {
    auth.toolPresetsEnabled = true;
    auth.loading = true;
    renderToolPage();
    await loadResizeFile();

    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
  });
});
