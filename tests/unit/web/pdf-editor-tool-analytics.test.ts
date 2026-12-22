// @vitest-environment jsdom
import { PDF_EDITOR_TOOL_IDS } from "@snapotter/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

const trackMock = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/web/src/lib/lazy-analytics.js", () => ({
  withAnalytics: (use: (analytics: { track: typeof trackMock }) => void) =>
    use({ track: trackMock }),
}));

import {
  PDF_EDITOR_TOOLS,
  usePdfEditorStore,
} from "../../../apps/web/src/stores/pdf-editor-store.js";

describe("PDF editor tool analytics", () => {
  afterEach(() => {
    trackMock.mockClear();
    usePdfEditorStore.getState().setTool("select");
    trackMock.mockClear();
  });

  it("the store's tool list is the shared tuple", () => {
    expect(PDF_EDITOR_TOOLS).toBe(PDF_EDITOR_TOOL_IDS);
  });

  it("tracks once per tool switch, not for a repeat selection", () => {
    const { setTool } = usePdfEditorStore.getState();
    setTool("highlight");
    setTool("highlight");
    setTool("ink");
    expect(trackMock.mock.calls).toEqual([
      ["pdf_editor_tool_used", { pdf_editor_tool: "highlight" }],
      ["pdf_editor_tool_used", { pdf_editor_tool: "ink" }],
    ]);
  });
});
