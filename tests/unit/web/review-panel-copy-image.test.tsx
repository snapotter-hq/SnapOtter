// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const copyImageToClipboard = vi.hoisted(() =>
  vi.fn(async (_blob: Blob | Promise<Blob>, _type?: string) => true),
);

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}));

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils")>();
  return { ...actual, copyImageToClipboard };
});

vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));

import { ReviewPanel } from "@/components/common/review-panel";

const originalClipboard = navigator.clipboard;

function enableClipboard() {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal(
    "ClipboardItem",
    class {
      items: Record<string, unknown>;
      constructor(items: Record<string, unknown>) {
        this.items = items;
      }
    },
  );
  Object.assign(navigator, { clipboard: { write: vi.fn().mockResolvedValue(undefined) } });
}

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="photo_resize.png"
        fileSize={512}
        fileType="PNG"
        originalSize={1024}
        downloadUrl="/api/v1/download/job-1/photo_resize.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
        {...props}
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  copyImageToClipboard.mockClear();
  copyImageToClipboard.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  Object.assign(navigator, { clipboard: originalClipboard });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ReviewPanel copy image (issue #5451)", () => {
  it("offers Copy image beside Download for a single PNG result", () => {
    enableClipboard();
    renderPanel();

    expect(screen.getByRole("button", { name: /copy image/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /download png/i })).toBeDefined();
  });

  it("hides the button on a plain-http install", () => {
    enableClipboard();
    vi.stubGlobal("isSecureContext", false);
    renderPanel();

    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
  });

  it("hides the button when ClipboardItem is missing", () => {
    enableClipboard();
    vi.unstubAllGlobals();
    vi.stubGlobal("isSecureContext", true);
    renderPanel();

    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
  });

  it("offers the button for a JPEG result, which is redrawn through a canvas", () => {
    enableClipboard();
    renderPanel({
      filename: "photo.jpg",
      fileType: "JPEG",
      downloadUrl: "/api/v1/download/job-1/photo.jpg",
    });

    expect(screen.getByRole("button", { name: /copy image/i })).toBeDefined();
  });

  it("hides the button for formats a canvas cannot turn into PNG", () => {
    enableClipboard();
    const { unmount } = renderPanel({ filename: "photo.heic", fileType: "HEIC" });
    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
    unmount();

    renderPanel({ filename: "scan.tiff", fileType: "TIFF" });
    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
  });

  it("hides the button for non-image results", () => {
    enableClipboard();
    renderPanel({
      filename: "document.pdf",
      fileType: "PDF",
      downloadUrl: "/api/v1/download/1/a.pdf",
    });

    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
  });

  it("hides the button for batch and multi-output results", () => {
    enableClipboard();
    const { unmount } = renderPanel({ totalCount: 3, successCount: 3, failedCount: 0 });
    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
    unmount();

    renderPanel({ currentToolId: "favicon" });
    expect(screen.queryByRole("button", { name: /copy image/i })).toBeNull();
  });

  it("passes a promise of the result blob so the click gesture survives (#1979)", async () => {
    enableClipboard();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(["png-bytes"], { type: "image/png" })),
      }),
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /copy image/i }));

    await waitFor(() => expect(copyImageToClipboard).toHaveBeenCalledTimes(1));
    const blob = copyImageToClipboard.mock.calls[0][0] as unknown;
    expect(blob).toBeInstanceOf(Promise);
    expect(copyImageToClipboard.mock.calls[0][1]).toBe("image/png");

    const button = await screen.findByRole("button", { name: /copied/i });
    expect(button).toBeDefined();
  });

  it("shows the failure state when the clipboard refuses the image", async () => {
    enableClipboard();
    copyImageToClipboard.mockResolvedValueOnce(false);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(["png-bytes"], { type: "image/png" })),
      }),
    );
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /copy image/i }));

    expect(await screen.findByRole("button", { name: /copy failed/i })).toBeDefined();
  });
});
