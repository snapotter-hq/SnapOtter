// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type PageGeometry,
  PageGeometryProvider,
} from "../../../apps/web/src/components/pdf-editor/page-geometry-context.js";
import { ToolCaptureLayer } from "../../../apps/web/src/components/pdf-editor/tool-capture-layer.js";
import {
  capturesPointer,
  registerToolHandler,
  TEXT_SELECTION_TOOLS,
  TOOL_HANDLERS,
} from "../../../apps/web/src/components/pdf-editor/tools/index.js";
import { ViewportActionsProvider } from "../../../apps/web/src/components/pdf-editor/viewport-actions-context.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

// Page shown at 2 CSS px per point: U-space (x, y) sits at viewport (2x, 2y).
const GEOMETRY: PageGeometry = {
  pageId: "p1",
  pageIndex: 0,
  width: 1224,
  height: 1584,
  scale: 2,
  rotation: 0,
  uToViewport: [2, 0, 0, 2, 0, 0],
  viewportToU: [0.5, 0, 0, 0.5, 0, 0],
};

function renderLayer(scrollBy = vi.fn()) {
  render(
    <ViewportActionsProvider value={{ scrollBy }}>
      <PageGeometryProvider value={GEOMETRY}>
        <ToolCaptureLayer />
      </PageGeometryProvider>
    </ViewportActionsProvider>,
  );
  const layer = screen.getByTestId("pe-tool-capture");
  // jsdom has no layout: place the page box at (100, 50).
  layer.getBoundingClientRect = () =>
    ({ left: 100, top: 50, right: 1324, bottom: 1634, width: 1224, height: 1584 }) as DOMRect;
  return layer;
}

describe("ToolCaptureLayer", () => {
  const saved = { ...TOOL_HANDLERS };
  beforeEach(() => usePdfEditorStore.getState().setTool("select"));
  afterEach(() => {
    cleanup();
    for (const key of Object.keys(TOOL_HANDLERS))
      delete TOOL_HANDLERS[key as keyof typeof TOOL_HANDLERS];
    Object.assign(TOOL_HANDLERS, saved);
  });

  it("lets pointer events through for text-selection tools", () => {
    for (const tool of TEXT_SELECTION_TOOLS) {
      usePdfEditorStore.getState().setTool(tool);
      cleanup();
      const layer = renderLayer();
      expect(layer).toHaveAttribute("data-captures", "false");
      expect(layer.style.pointerEvents).toBe("none");
    }
  });

  it("captures for drawing and placing tools and hands the handler U-space points", () => {
    const onPointerDown = vi.fn();
    const onPointerMove = vi.fn();
    const onPointerUp = vi.fn();
    registerToolHandler("ink", { cursor: "crosshair", onPointerDown, onPointerMove, onPointerUp });
    usePdfEditorStore.getState().setTool("ink");
    const layer = renderLayer();
    expect(layer).toHaveAttribute("data-captures", "true");
    expect(layer.style.pointerEvents).toBe("auto");
    expect(layer.style.touchAction).toBe("none");

    fireEvent.pointerDown(layer, { clientX: 300, clientY: 250, pointerId: 1, button: 0 });
    fireEvent.pointerMove(layer, { clientX: 320, clientY: 270, pointerId: 1 });
    fireEvent.pointerUp(layer, { clientX: 340, clientY: 290, pointerId: 1 });

    expect(onPointerDown.mock.calls[0][0].point).toEqual({ x: 100, y: 100 });
    expect(onPointerDown.mock.calls[0][0].viewportPoint).toEqual({ x: 200, y: 200 });
    expect(onPointerDown.mock.calls[0][0].geometry).toBe(GEOMETRY);
    expect(onPointerMove.mock.calls[0][0].point).toEqual({ x: 110, y: 110 });
    expect(onPointerUp.mock.calls[0][0].point).toEqual({ x: 120, y: 120 });
  });

  it("captures even for a tool with no handler yet, so it never half-selects text", () => {
    delete TOOL_HANDLERS.stamp;
    usePdfEditorStore.getState().setTool("stamp");
    expect(capturesPointer("stamp")).toBe(true);
    const layer = renderLayer();
    expect(layer.style.cursor).toBe("crosshair");
    fireEvent.pointerDown(layer, { clientX: 1, clientY: 1, pointerId: 1, button: 0 });
  });

  it("drags the viewport with the hand tool", () => {
    const scrollBy = vi.fn();
    usePdfEditorStore.getState().setTool("pan");
    const layer = renderLayer(scrollBy);
    expect(layer.style.cursor).toBe("grab");
    fireEvent.pointerDown(layer, { clientX: 300, clientY: 300, pointerId: 7, button: 0 });
    fireEvent.pointerMove(layer, { clientX: 280, clientY: 250, pointerId: 7 });
    fireEvent.pointerUp(layer, { clientX: 280, clientY: 250, pointerId: 7 });
    expect(scrollBy).toHaveBeenCalledWith(20, 50);
  });
});
