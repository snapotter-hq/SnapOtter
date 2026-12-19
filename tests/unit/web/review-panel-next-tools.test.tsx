// @vitest-environment jsdom
import { ANALYTICS_EVENTS } from "@snapotter/shared";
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

describe("ReviewPanel next tools (issue #5433)", () => {
  it("shows a Next row of compatible chips after a resize", () => {
    renderPanel();

    expect(screen.getByTestId("next-tools")).toBeDefined();
    expect(screen.getByRole("button", { name: /compress image/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /convert image/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /text watermark/i })).toBeDefined();
  });

  it("hands the result to the chosen tool without showing the old result", async () => {
    stubResultFetch();
    renderPanel({ savedLibraryFileId: "lib-1" });

    fireEvent.click(screen.getByRole("button", { name: /compress image/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith("/image/compress", { state: { fromLibrary: true } });

    const entries = useFileStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0].file.name).toBe("photo_resize.png");
    expect(await entries[0].file.text()).toBe("result-bytes");
    expect(entries[0].serverFileId).toBe("lib-1");
    expect(entries[0].processedUrl).toBeNull();
  });

  it("tracks the click with the source and target tool ids", async () => {
    stubResultFetch();
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /convert image/i }));

    await waitFor(() =>
      expect(track).toHaveBeenCalledWith(ANALYTICS_EVENTS.TOOL_SUGGESTION_CLICKED, {
        source_tool_id: "resize",
        target_tool_id: "convert",
      }),
    );
  });

  it("hands off every successful batch result, not only the selected one", async () => {
    useFileStore
      .getState()
      .setFiles([resultFile("a.png"), resultFile("b.png"), resultFile("c.png")]);
    useFileStore.getState().updateEntry(0, {
      processedUrl: "/api/v1/download/job/a.png",
      processedFilename: "a-resized.png",
      status: "completed",
    });
    useFileStore.getState().updateEntry(1, {
      processedUrl: null,
      status: "failed",
      error: "Failed",
    });
    useFileStore.getState().updateEntry(2, {
      processedUrl: "/api/v1/download/job/c.png",
      processedFilename: "c-resized.png",
      status: "completed",
    });
    stubResultFetch();

    renderPanel({
      filename: "a-resized.png",
      downloadUrl: "/api/v1/download/job/a.png",
      totalCount: 3,
      successCount: 2,
      failedCount: 1,
    });

    fireEvent.click(screen.getByRole("button", { name: /convert image/i }));

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    const entries = useFileStore.getState().entries;
    expect(entries.map((entry) => entry.file.name).sort()).toEqual([
      "a-resized.png",
      "c-resized.png",
    ]);
  });

  it("hides the row when the result type has no compatible follow-up", () => {
    renderPanel({ fileType: "PDF", filename: "document.pdf" });
    expect(screen.queryByTestId("next-tools")).toBeNull();
  });

  it("hides the row for a tool with no curated entry", () => {
    renderPanel({ currentToolId: "trim-audio", fileType: "MP3", filename: "clip.mp3" });
    expect(screen.queryByTestId("next-tools")).toBeNull();
  });

  it("filters admin-disabled tools", () => {
    useSettingsStore.setState({ loaded: true, disabledTools: ["compress"] });
    renderPanel();

    expect(screen.queryByRole("button", { name: /compress image/i })).toBeNull();
    expect(screen.getByRole("button", { name: /convert image/i })).toBeDefined();
  });

  it("filters AI tools whose bundles are not installed", () => {
    renderPanel({ currentToolId: "restore-photo" });

    expect(screen.getByRole("button", { name: /adjust colors/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /image enhancement/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /colorize/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /upscale/i })).toBeNull();
  });

  it("keeps the row hidden while another file is still processing", () => {
    useFileStore.setState({ processing: true });
    renderPanel({
      totalCount: 3,
      successCount: 1,
      failedCount: 0,
    });
    expect(screen.queryByTestId("next-tools")).toBeNull();
  });
});
