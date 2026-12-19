// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { ANALYTICS_EVENTS, en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", async () => {
  const { analyticsModuleMock } = await import("../../helpers/mock-analytics.js");
  return analyticsModuleMock();
});

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/lazy-analytics", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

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

const SAVED = {
  id: "p1",
  name: "Newsletter images",
  description: null,
  steps: [
    { toolId: "resize", settings: { width: 1200 } },
    { toolId: "compress", settings: {} },
  ],
  createdAt: "2026-10-02T00:00:00.000Z",
};

let serverPipelines: Array<typeof SAVED> = [];

function renderAutomate() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/automate"]}>
        <AutomatePage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  storageMap.clear();
  serverPipelines = [];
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
        return new Response(JSON.stringify({ pipelines: serverPipelines }), { status: 200 });
      }
      if (url.includes("/config/auth")) {
        return new Response(JSON.stringify({ authEnabled: false }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }),
  );
  vi.mocked(trackMock).mockClear();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useFileStore.getState().reset();
  usePipelineStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("Automate opens on the template gallery (#1165)", () => {
  it("shows the template gallery on a new pipeline instead of the blank canvas", () => {
    renderAutomate();

    expect(screen.getByTestId("templates-gallery")).toBeInTheDocument();
    expect(screen.getByTestId("template-card-email-friendly")).toBeInTheDocument();
    expect(screen.getByTestId("automate-start-from-scratch")).toBeInTheDocument();
    expect(screen.queryByText(en.automate.noStepsHeading)).not.toBeInTheDocument();
    expect(trackMock).toHaveBeenCalledWith(ANALYTICS_EVENTS.PIPELINE_OPENED, {});
  });

  it("opens the blank canvas from Start from scratch", () => {
    renderAutomate();

    fireEvent.click(screen.getByTestId("automate-start-from-scratch"));

    expect(screen.queryByTestId("templates-gallery")).not.toBeInTheDocument();
    expect(screen.getByText(en.automate.pipelineBuilder)).toBeInTheDocument();
    expect(screen.getByText(en.automate.noStepsHeading)).toBeInTheDocument();
  });

  it("loads a template into the editor and keeps the template_selected payload unchanged", () => {
    renderAutomate();

    fireEvent.click(screen.getByTestId("template-use-email-friendly"));

    expect(screen.queryByTestId("templates-gallery")).not.toBeInTheDocument();
    expect(screen.getByText("2 steps configured")).toBeInTheDocument();
    expect(usePipelineStore.getState().steps.map((step) => step.toolId)).toEqual([
      "resize",
      "compress",
    ]);
    expect(trackMock).toHaveBeenCalledWith(ANALYTICS_EVENTS.PIPELINE_TEMPLATE_SELECTED, {
      template_id: "email-friendly",
    });
  });

  it("opens a saved pipeline straight in the editor", async () => {
    serverPipelines = [SAVED];
    usePipelineStore.setState({ savedPipelines: [SAVED] });
    renderAutomate();

    expect(screen.getByTestId("templates-gallery")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Newsletter images/ }));

    expect(screen.queryByTestId("templates-gallery")).not.toBeInTheDocument();
    expect(screen.getByText(en.automate.pipelineBuilder)).toBeInTheDocument();
    expect(screen.getByText("2 steps configured")).toBeInTheDocument();
  });

  it("does not show the gallery when the pipeline already has draft steps", () => {
    usePipelineStore.getState().loadSteps([{ toolId: "rotate", settings: { angle: 90 } }]);
    renderAutomate();

    expect(screen.queryByTestId("templates-gallery")).not.toBeInTheDocument();
    expect(screen.getByText(en.automate.pipelineBuilder)).toBeInTheDocument();
  });
});
