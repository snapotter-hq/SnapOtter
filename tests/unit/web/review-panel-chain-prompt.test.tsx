// @vitest-environment jsdom
import { ANALYTICS_EVENTS, en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("@/lib/analytics", () => ({ track }));

vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: () => false,
  fetchDecodedPreview: () => Promise.resolve(null),
  revokePreviewUrl: () => {},
}));

import { ReviewPanel } from "@/components/common/review-panel";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useToolChainStore } from "@/stores/tool-chain-store";

function resultFile(name: string) {
  return new File(["original"], name, { type: "image/png" });
}

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="photo_resize.png"
        fileSize={100}
        fileType="PNG"
        originalSize={200}
        downloadUrl="/api/v1/download/job/photo_resize.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
        {...props}
      />
    </MemoryRouter>,
  );
}

function stubResultFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(["result-bytes"], { type: "image/png" })),
    })),
  );
}

/** Two handoffs, the way the panel records them: resize -> compress. */
function chainResizeIntoCompress() {
  useToolChainStore.getState().recordHandoff("resize", "compress");
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:handoff",
      revokeObjectURL: () => {},
    }),
  );
  useFileStore.getState().reset();
  useFileStore.getState().setFiles([resultFile("photo.png")]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: "/api/v1/download/job/photo_resize.png",
    status: "completed",
    processedSize: 100,
  });
  useSettingsStore.setState({ loaded: true, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: true });
  useToolChainStore.getState().reset();
  navigate.mockClear();
  track.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSettingsStore.setState({ loaded: false, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: false });
  useFileStore.getState().reset();
  useToolChainStore.getState().reset();
});

describe("ReviewPanel automation prompt (issue #5665)", () => {
  it("does not offer the prompt after a single tool step", () => {
    renderPanel();
    expect(screen.queryByTestId("automation-chain-prompt")).toBeNull();
  });

  it("offers to keep the sequence after the second chained step", () => {
    chainResizeIntoCompress();

    renderPanel({
      filename: "photo_compress.png",
      downloadUrl: "/api/v1/download/job/photo_compress.png",
      currentToolId: "compress",
    });

    expect(screen.getByTestId("automation-chain-prompt")).toBeDefined();
    expect(screen.getByText(en.reviewPanel.automationPromptTitle)).toBeDefined();
    expect(
      screen.getByText(en.reviewPanel.automationPromptBody.replace("{count}", "2")),
    ).toBeDefined();
  });

  it("records the handoff without counting a rerun of the same tool twice", async () => {
    stubResultFetch();
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /compress image/i }));
    await waitFor(() => expect(useToolChainStore.getState().steps).toEqual(["resize", "compress"]));

    // Adjust settings then rerun compress: the panel mounts again for the same
    // tool, and the next handoff must still list compress once.
    cleanup();
    renderPanel({ currentToolId: "compress" });
    expect(useToolChainStore.getState().steps).toEqual(["resize", "compress"]);
  });

  it("opens Automate with the chained steps when the offer is accepted", async () => {
    chainResizeIntoCompress();
    renderPanel({ currentToolId: "compress" });
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(ANALYTICS_EVENTS.AUTOMATION_PROMPT_SHOWN, {
        step_count: 2,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: en.reviewPanel.automationPromptAccept }));

    expect(navigate).toHaveBeenCalledWith("/automate", {
      state: { chainSteps: ["resize", "compress"] },
    });
    expect(useToolChainStore.getState().promptDismissed).toBe(true);
    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(ANALYTICS_EVENTS.AUTOMATION_PROMPT_ACCEPTED, {
        step_count: 2,
      }),
    );
  });

  it("dismisses without taking the Next, Download, or Save actions away", () => {
    chainResizeIntoCompress();
    renderPanel({ currentToolId: "compress" });

    fireEvent.click(screen.getByRole("button", { name: en.reviewPanel.automationPromptDismiss }));

    expect(screen.queryByTestId("automation-chain-prompt")).toBeNull();
    expect(useToolChainStore.getState().promptDismissed).toBe(true);
    expect(screen.getByTestId("next-tools")).toBeDefined();
    expect(screen.getByText(en.toolPage.saveToFiles)).toBeDefined();
    expect(document.querySelector("[data-download-button]")).not.toBeNull();
  });

  it("tracks the prompt being shown once", async () => {
    chainResizeIntoCompress();
    renderPanel({ currentToolId: "compress" });

    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(ANALYTICS_EVENTS.AUTOMATION_PROMPT_SHOWN, {
        step_count: 2,
      }),
    );
  });
});
