// @vitest-environment jsdom

/**
 * The QA pipeline-ui spec clicks palette entries by tool id (#4702). The entry's
 * label comes from TOOLS[] and the active locale ("Resize Image"), so the id is
 * the only stable handle: every entry must expose palette-tool-<id>.
 */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiGet: apiGetMock,
}));

import { ToolPalette } from "@/components/tools/tool-palette";

beforeEach(() => {
  apiGetMock.mockImplementation(async (path: string) => {
    if (path === "/v1/settings") return { settings: {} };
    if (path === "/v1/pipeline/tools") {
      return { toolIds: ["resize", "adjust-colors", "convert", "border"] };
    }
    throw new Error(`unexpected apiGet ${path}`);
  });
});

afterEach(() => {
  cleanup();
  apiGetMock.mockReset();
});

describe("tool palette test ids", () => {
  it("exposes palette-tool-<id> per entry and adds the tool by id", async () => {
    const onAddStep = vi.fn();
    render(<ToolPalette onAddStep={onAddStep} />);

    const resize = await screen.findByTestId("palette-tool-resize");
    expect(screen.getByTestId("palette-tool-adjust-colors")).toBeInTheDocument();
    expect(screen.getByTestId("palette-tool-convert")).toBeInTheDocument();
    expect(screen.getByTestId("palette-tool-border")).toBeInTheDocument();

    fireEvent.click(resize);
    expect(onAddStep).toHaveBeenCalledWith("resize");
  });
});
