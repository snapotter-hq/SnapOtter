// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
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

function arriveWithChainSteps(state: Record<string, unknown> | null) {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[{ pathname: "/automate", state }]}>
        <AutomatePage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

function toolIds() {
  return usePipelineStore.getState().steps.map((step) => step.toolId);
}

beforeEach(() => {
  storageMap.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => storageMap.set(key, value),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
    key: () => null,
    get length() {
      return storageMap.size;
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/pipeline/list")) {
        return new Response(JSON.stringify({ pipelines: [] }), { status: 200 });
      }
      if (url.includes("/config/auth")) {
        return new Response(JSON.stringify({ authEnabled: false }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }),
  );
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Automate arrival with a chained sequence (issue #5665)", () => {
  it("prefills the chained steps in order", async () => {
    arriveWithChainSteps({ chainSteps: ["resize", "compress"] });

    await waitFor(() => expect(toolIds()).toEqual(["resize", "compress"]));
  });

  it("drops tool ids Automate cannot build", async () => {
    arriveWithChainSteps({ chainSteps: ["resize", "not-a-tool", "compress"] });

    await waitFor(() => expect(toolIds()).toEqual(["resize", "compress"]));
  });

  it("leaves the builder untouched without a chain in the arrival state", async () => {
    usePipelineStore.getState().loadSteps([{ toolId: "crop", settings: { width: 10 } }]);
    arriveWithChainSteps({ libraryFileIds: [] });

    await waitFor(() => expect(toolIds()).toEqual(["crop"]));
  });
});
