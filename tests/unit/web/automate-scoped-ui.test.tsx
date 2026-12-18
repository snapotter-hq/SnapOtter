// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

import { I18nProvider } from "@/contexts/i18n-context";
import { AutomatePage } from "@/pages/automate-page";
import { useFileStore } from "@/stores/file-store";
import { usePipelineStore } from "@/stores/pipeline-store";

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

const fetchMock = vi.fn();

function renderAutomatePage() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/automate"]}>
        <Routes>
          <Route path="/automate" element={<AutomatePage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  storageMap.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/v1/config/auth")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            authEnabled: false,
            anonymousRole: "user",
            anonymousPermissions: ["tools:use", "files:own", "pipelines:own", "settings:read"],
            libraryEnabled: false,
            pipelinesEnabled: false,
            apiKeysEnabled: false,
            jobHistoryEnabled: false,
            toolPresetsEnabled: false,
          }),
        ),
      );
    }
    if (url.includes("/api/v1/pipeline/list")) {
      return Promise.resolve(new Response(JSON.stringify({ pipelines: [] })));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ authEnabled: false, bundles: [], settings: {} })),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", localStorageMock);
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:fake",
      revokeObjectURL: () => {},
    }),
  );
  Element.prototype.scrollIntoView = vi.fn();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("AutomatePage hides saved pipeline controls when the server withholds them (#6115)", () => {
  it("omits the save button, saved list, and list fetch", async () => {
    usePipelineStore.getState().addStep("resize");
    renderAutomatePage();

    await waitFor(() => {
      const listCalls = fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/api/v1/config/auth"),
      );
      expect(listCalls.length).toBeGreaterThan(0);
    });

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: en.automate.saveButton })).toBeNull();
    });
    expect(screen.queryByText(en.automate.savedLabel)).toBeNull();
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes("/api/v1/pipeline/list")),
    ).toBe(false);

    expect(await screen.findByRole("button", { name: en.automate.removeStep })).toBeTruthy();
    expect(screen.queryByTestId("tool-presets-bar")).toBeNull();
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes("/api/v1/tool-presets")),
    ).toBe(false);
  });

  it("still opens the gallery and loads a template while withholding save controls", async () => {
    renderAutomatePage();

    expect(screen.getByTestId("templates-gallery")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("template-use-email-friendly"));

    expect(screen.queryByTestId("templates-gallery")).not.toBeInTheDocument();
    expect(screen.getByText(en.automate.pipelineBuilder)).toBeInTheDocument();
    expect(screen.getByText("2 steps configured")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.automate.saveButton })).toBeNull();
    expect(screen.queryByText(en.automate.savedLabel)).toBeNull();
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).includes("/api/v1/pipeline/list")),
    ).toBe(false);
  });
});
