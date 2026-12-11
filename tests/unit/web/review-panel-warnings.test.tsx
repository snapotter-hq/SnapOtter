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
        filename="page.pdf"
        fileSize={900}
        fileType="PDF"
        originalSize={1000}
        downloadUrl="/api/v1/download/job-1/page.pdf"
        onUndo={() => {}}
        onStartOver={() => {}}
        currentToolId="html-to-pdf"
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("ReviewPanel result warnings (#5699)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders one line per notice under a warnings heading", () => {
    const warnings = [
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css",
      "1 resource not fetched (remote access is disabled): file:///x.png",
    ];

    renderPanel({ warnings });

    expect(screen.getByTestId("result-warnings")).toBeDefined();
    expect(screen.getByText("Finished with warnings")).toBeDefined();
    for (const warning of warnings) {
      expect(screen.getByText(warning)).toBeDefined();
    }
    expect(screen.getByTestId("result-warnings").querySelectorAll("li")).toHaveLength(2);
    // The result is still usable: the download stays available.
    expect(screen.getByRole("button", { name: /download pdf/i })).toBeDefined();
  });

  it("keeps a comma-separated notice in a single line instead of splitting its URLs", () => {
    const warnings = [
      "2 resources not fetched (remote access is disabled): https://cdn/a.png, https://cdn/b.css",
    ];

    renderPanel({ warnings });

    const items = screen.getByTestId("result-warnings").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain("https://cdn/a.png");
    expect(items[0]?.textContent).toContain("https://cdn/b.css");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["empty", []],
  ])("shows no warnings area when warnings is %s", (_label, warnings) => {
    renderPanel({ warnings });

    expect(screen.queryByTestId("result-warnings")).toBeNull();
    expect(screen.queryByText("Finished with warnings")).toBeNull();
  });
});
