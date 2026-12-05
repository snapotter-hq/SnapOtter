// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/image-preview", () => ({
  needsServerPreview: vi.fn(() => false),
  fetchDecodedPreview: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), getDistinctId: () => null }));
vi.mock("@/components/feedback/tool-feedback-prompt", () => ({ ToolFeedbackPrompt: () => null }));

import { ReviewPanel } from "@/components/common/review-panel";
import { useFileStore } from "@/stores/file-store";
import { useSaveToFilesStore } from "@/stores/save-to-files-store";

/**
 * Cmd/Ctrl+S downloads the result, but the Download button never said so
 * (#5449). It now names the key on hover and to assistive tech, in the form
 * of the platform the handler listens on.
 */
beforeEach(() => {
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: () => "blob:fake",
      revokeObjectURL: () => {},
    }),
  );
  useFileStore.getState().reset();
  useFileStore.getState().setFiles([new File(["x"], "a.png", { type: "image/png" })]);
  useFileStore.getState().updateEntry(0, { processedUrl: "blob:result" });
  useSaveToFilesStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function downloadButton(): HTMLElement {
  const { container } = render(
    <MemoryRouter>
      <ReviewPanel
        filename="a-resized.png"
        fileSize={100}
        fileType="image/png"
        originalSize={200}
        downloadUrl="blob:result"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
      />
    </MemoryRouter>,
  );
  const button = container.querySelector<HTMLElement>("[data-download-button]");
  expect(button).not.toBeNull();
  return button as HTMLElement;
}

describe("the Download button names its shortcut", () => {
  it.each(["Win32", "Linux x86_64"])("as Ctrl+S on %s", (platform) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    const button = downloadButton();
    expect(button.getAttribute("title")).toBe("Download result (Ctrl+S)");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+S");
  });

  it("as ⌘S on macOS", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const button = downloadButton();
    expect(button.getAttribute("title")).toBe("Download result (⌘S)");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+S");
  });
});
