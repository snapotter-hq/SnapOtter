// @vitest-environment jsdom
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

function seedResult(): string {
  useFileStore.getState().setFiles([new File(["original"], "photo.png", { type: "image/png" })]);
  useFileStore.getState().updateEntry(0, {
    processedUrl: "/api/v1/download/job/photo_replace-color.png",
    status: "completed",
    processedSize: 100,
  });
  return useFileStore.getState().entries[0].id;
}

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="photo_replace-color.png"
        fileSize={100}
        fileType="PNG"
        originalSize={200}
        downloadUrl="/api/v1/download/job/photo_replace-color.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="replace-color"
        {...props}
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => `blob:promoted-${Math.random()}`,
      revokeObjectURL: () => {},
    }),
  );
  useFileStore.getState().reset();
  useSettingsStore.setState({ loaded: true, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: true });
  navigate.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSettingsStore.setState({ loaded: false, disabledTools: [], experimentalEnabled: false });
  useFeaturesStore.setState({ bundles: [], loaded: false });
  useFileStore.getState().reset();
});

describe("ReviewPanel use result as input (issue #5411)", () => {
  it("offers the result as the next input for a single-file run", () => {
    seedResult();
    renderPanel();

    expect(screen.getByRole("button", { name: /use result as input/i })).toBeDefined();
  });

  it("promotes the fetched result to the source and clears the processed state", async () => {
    const id = seedResult();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(["result-bytes"], { type: "image/png" })),
      })),
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /use result as input/i }));

    await waitFor(() => expect(useFileStore.getState().promotionStack).toHaveLength(1));
    const entry = useFileStore.getState().entries[0];
    expect(entry.id).toBe(id);
    expect(entry.file.name).toBe("photo_replace-color.png");
    expect(await entry.file.text()).toBe("result-bytes");
    expect(entry.processedUrl).toBeNull();
    expect(entry.status).toBe("pending");
  });

  it("does not offer a batch result as a single input", () => {
    seedResult();
    renderPanel({ totalCount: 3, successCount: 3, failedCount: 0 });

    expect(screen.queryByRole("button", { name: /use result as input/i })).toBeNull();
  });

  it("does not offer a data-output result as an input", () => {
    seedResult();
    renderPanel({ currentToolId: "ocr", fileType: "TXT" });

    expect(screen.queryByRole("button", { name: /use result as input/i })).toBeNull();
  });

  it("keeps the library file id so auto-save continues from the same file", async () => {
    seedResult();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(["result-bytes"], { type: "image/png" })),
      })),
    );
    renderPanel({ savedLibraryFileId: "lib-7" });

    fireEvent.click(screen.getByRole("button", { name: /use result as input/i }));

    await waitFor(() => expect(useFileStore.getState().promotionStack).toHaveLength(1));
    expect(useFileStore.getState().entries[0].serverFileId).toBe("lib-7");
  });

  it("leaves the result in place when the bytes cannot be fetched", async () => {
    seedResult();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        blob: () => Promise.resolve(new Blob([])),
      })),
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /use result as input/i }));

    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(useFileStore.getState().promotionStack).toHaveLength(0);
    expect(useFileStore.getState().entries[0].processedUrl).toBe(
      "/api/v1/download/job/photo_replace-color.png",
    );
  });
});
