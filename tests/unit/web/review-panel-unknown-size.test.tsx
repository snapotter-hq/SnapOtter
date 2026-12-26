// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}));

vi.mock("@/components/feedback/tool-feedback-prompt", () => ({
  ToolFeedbackPrompt: () => null,
}));

import { ReviewPanel } from "@/components/common/review-panel";

function renderPanel(props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ReviewPanel
        filename="photo_resize.png"
        fileSize={2048}
        fileType="PNG"
        originalSize={4096}
        downloadUrl="/api/v1/download/job-1/photo_resize.png"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="resize"
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("ReviewPanel download label with an unknown result size (#746)", () => {
  afterEach(() => {
    cleanup();
  });

  it("omits the size instead of claiming 0 for a single result", () => {
    renderPanel({ fileSize: null });

    expect(screen.getByRole("button", { name: "Download" })).toBeDefined();
    expect(screen.queryByText(/(?:^|[^\d.])0 (?:B|KB|MB|GB)\b/)).toBeNull();
  });

  it("keeps the file count and omits the size for a batch result", () => {
    renderPanel({
      fileSize: null,
      totalCount: 3,
      successCount: 3,
      failedCount: 0,
    });

    expect(screen.getByRole("button", { name: "Download 3 files" })).toBeDefined();
    expect(screen.queryByText(/(?:^|[^\d.])0 (?:B|KB|MB|GB)\b/)).toBeNull();
  });

  it("keeps the ZIP hint and omits the size for a multi-output tool", () => {
    renderPanel({ fileSize: null, currentToolId: "split" });

    expect(screen.getByRole("button", { name: "Download All (ZIP)" })).toBeDefined();
    expect(screen.queryByText(/(?:^|[^\d.])0 (?:B|KB|MB|GB)\b/)).toBeNull();
  });

  it("still shows the type and size when the size is known", () => {
    renderPanel({ fileSize: 2048 });

    expect(screen.getByRole("button", { name: "Download PNG (2.0 KB)" })).toBeDefined();
  });
});
