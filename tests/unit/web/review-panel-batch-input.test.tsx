// @vitest-environment jsdom
import { en } from "@snapotter/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return { ...actual, useNavigate: () => navigate };
});

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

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

const RESULT_0 = "/api/v1/download/job0/photo_resize.png";
const RESULT_1 = "/api/v1/download/job1/photo_resize.png";

function imageFile(name: string, body = "original"): File {
  return new File([body], name, { type: "image/png" });
}

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="photo_resize.png"
        fileSize={100}
        fileType="PNG"
        originalSize={200}
        downloadUrl={RESULT_0}
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
        {...props}
      />
    </MemoryRouter>,
  );
}

/** Two inputs, each with its own completed batch result, first one selected. */
function seedBatch() {
  useFileStore.getState().setFiles([imageFile("first.png"), imageFile("second.png", "other")]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: RESULT_0,
    processedSize: 100,
    status: "completed",
  });
  useFileStore.getState().updateEntry(1, {
    processedUrl: RESULT_1,
    processedSize: 120,
    status: "completed",
  });
  useFileStore.getState().setSelectedIndex(0);
}

function stubResultFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(["batch-result"], { type: "image/png" })),
    })),
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:promoted",
      revokeObjectURL: () => {},
    }),
  );
  useFileStore.getState().reset();
  useSettingsStore.setState({ loaded: true, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: true });
  useToolChainStore.getState().reset();
  navigate.mockClear();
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

describe("ReviewPanel use-as-input for batch results (issue #6087)", () => {
  it("offers the result on screen as the next input, named as one result", () => {
    seedBatch();
    renderPanel({ totalCount: 2, successCount: 2, failedCount: 0 });

    const button = screen.getByTestId("use-result-as-input");
    expect(button.textContent).toContain(en.reviewPanel.useAsInputSelected);
    // The single-file wording would claim the whole batch is the input.
    expect(button.textContent).not.toContain(en.reviewPanel.useAsInput);
  });

  it("promotes only the selected child and leaves its siblings alone", async () => {
    seedBatch();
    stubResultFetch();
    renderPanel({ totalCount: 2, successCount: 2, failedCount: 0 });

    const [firstId, secondId] = useFileStore.getState().entries.map((entry) => entry.id);
    fireEvent.click(screen.getByTestId("use-result-as-input"));

    await waitFor(() => expect(useFileStore.getState().promotionStack).toHaveLength(1));
    const [first, second] = useFileStore.getState().entries;
    expect(await first.file.text()).toBe("batch-result");
    expect(first.processedUrl).toBeNull();
    expect(first.status).toBe("pending");
    expect(useFileStore.getState().promotionStack[0].entryId).toBe(firstId);

    expect(second.id).toBe(secondId);
    expect(second.file.name).toBe("second.png");
    expect(await second.file.text()).toBe("other");
    expect(second.processedUrl).toBe(RESULT_1);
    expect(second.status).toBe("completed");
  });

  it("keeps the undo stack per entry after a batch promotion", async () => {
    seedBatch();
    stubResultFetch();
    renderPanel({ totalCount: 2, successCount: 2, failedCount: 0 });

    const firstId = useFileStore.getState().entries[0].id;
    fireEvent.click(screen.getByTestId("use-result-as-input"));
    await waitFor(() => expect(useFileStore.getState().promotionStack).toHaveLength(1));

    useFileStore.getState().undoPromotion(firstId);

    const [first, second] = useFileStore.getState().entries;
    expect(first.file.name).toBe("first.png");
    expect(await first.file.text()).toBe("original");
    expect(first.processedUrl).toBe(RESULT_0);
    expect(first.status).toBe("completed");
    expect(useFileStore.getState().promotionStack).toHaveLength(0);
    expect(second.processedUrl).toBe(RESULT_1);
  });

  it("keeps the single-file label and behaviour on a one-file run", async () => {
    useFileStore.getState().setFiles([imageFile("first.png")]);
    useFileStore.getState().updateEntry(0, {
      processedUrl: RESULT_0,
      processedSize: 100,
      status: "completed",
    });
    stubResultFetch();
    renderPanel();

    const button = screen.getByTestId("use-result-as-input");
    expect(button.textContent).toContain(en.reviewPanel.useAsInput);
    expect(button.textContent).not.toContain(en.reviewPanel.useAsInputSelected);

    fireEvent.click(button);
    await waitFor(() => expect(useFileStore.getState().promotionStack).toHaveLength(1));
    expect(await useFileStore.getState().entries[0].file.text()).toBe("batch-result");
  });

  it("stays out of a batch of data-output results", () => {
    seedBatch();
    renderPanel({
      totalCount: 2,
      successCount: 2,
      failedCount: 0,
      currentToolId: "pdf-to-text",
      fileType: "TXT",
    });

    expect(screen.queryByTestId("use-result-as-input")).toBeNull();
  });

  it("stays out of a batch of multi-file ZIP results", () => {
    seedBatch();
    renderPanel({
      totalCount: 2,
      successCount: 2,
      failedCount: 0,
      currentToolId: "split",
    });

    expect(screen.queryByTestId("use-result-as-input")).toBeNull();
  });
});
