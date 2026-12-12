// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ track: vi.fn(), getDistinctId: () => null }));
vi.mock("@/components/feedback/tool-feedback-prompt", () => ({ ToolFeedbackPrompt: () => null }));

import { ReviewPanel } from "@/components/common/review-panel";
import { useFileStore } from "@/stores/file-store";
import { useSaveToFilesStore } from "@/stores/save-to-files-store";

// Remove Background's single-file result is the Phase 1 cutout, always a PNG.
// The settings panel owns the real download (it re-encodes to the chosen
// output format), so a second PNG button here handed users a PNG after they
// picked WebP (#5712).
beforeEach(() => {
  useFileStore.getState().reset();
  useSaveToFilesStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderPanel(currentToolId: string, totalCount?: number) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="pic_mask.png"
        fileSize={100}
        fileType="PNG"
        originalSize={200}
        downloadUrl="/api/v1/download/job-1/pic_mask.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId={currentToolId}
        totalCount={totalCount}
        successCount={totalCount}
        failedCount={0}
      />
    </MemoryRouter>,
  );
}

describe("ReviewPanel download for remove-background (#5712)", () => {
  it("offers no download of the Phase 1 PNG for a single file", () => {
    const { container } = renderPanel("remove-background");
    expect(container.querySelector("[data-download-button]")).toBeNull();
    expect(container.querySelector("[data-copy-image-button]")).toBeNull();
  });

  it("still offers the batch ZIP download", () => {
    const { container } = renderPanel("remove-background", 3);
    expect(container.querySelector("[data-download-button]")).not.toBeNull();
  });

  it("is unchanged for other tools", () => {
    const { container } = renderPanel("resize");
    expect(container.querySelector("[data-download-button]")).not.toBeNull();
  });
});
