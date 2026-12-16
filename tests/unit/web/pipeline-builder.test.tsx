// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/tools/pipeline-step-settings", () => ({
  hasConfigurablePipelineSettings: () => true,
  PipelineStepSettings: () => <div data-testid="step-settings" />,
}));

import { PipelineBuilder } from "@/components/tools/pipeline-builder";
import type { PipelineStep } from "@/stores/pipeline-store";

const STEPS: PipelineStep[] = [
  { id: "step-1", toolId: "resize", settings: { width: 800, height: 600 } },
  { id: "step-2", toolId: "compress", settings: { quality: 80 } },
];

function mockStepRects(handles: HTMLElement[]) {
  handles.forEach((handle, i) => {
    const row = handle.closest(".rounded-lg") as HTMLElement;
    const top = i * 70;
    const left = 0;
    const width = 400;
    const height = 56;
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue({
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    });
  });
}

describe("PipelineBuilder touch and mouse step reordering (#2596)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reorders steps on a touch press-and-hold even when the browser fires pointerdown and pointercancel", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId={null}
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    expect(handles).toHaveLength(2);
    mockStepRects(handles);
    const handle0 = handles[0];

    act(() => {
      fireEvent.pointerDown(handle0, {
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      });
      fireEvent.touchStart(handle0, {
        touches: [{ identifier: 0, clientX: 20, clientY: 20 }],
      });
    });

    await act(async () => {
      vi.advanceTimersByTime(250);
    });

    act(() => {
      fireEvent.pointerCancel(handle0, { pointerId: 1, pointerType: "touch", isPrimary: true });
      fireEvent.touchMove(handle0, {
        touches: [{ identifier: 0, clientX: 20, clientY: 95 }],
      });
    });

    await act(async () => {
      fireEvent.touchEnd(handle0, {
        changedTouches: [{ identifier: 0, clientX: 20, clientY: 95 }],
      });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });
    expect(handle0.className).toContain("select-none");
    expect(handle0.className).toContain("[-webkit-touch-callout:none]");
  });

  it("cancels touch drag on an immediate swipe so scrolling does not reorder steps", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId={null}
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    mockStepRects(handles);
    const handle0 = handles[0];

    act(() => {
      fireEvent.touchStart(handle0, {
        touches: [{ identifier: 0, clientX: 20, clientY: 20 }],
      });
      fireEvent.touchMove(handle0, {
        touches: [{ identifier: 0, clientX: 20, clientY: 70 }],
      });
    });

    await act(async () => {
      vi.advanceTimersByTime(250);
      fireEvent.touchMove(handle0, {
        touches: [{ identifier: 0, clientX: 20, clientY: 95 }],
      });
      fireEvent.touchEnd(handle0, {
        changedTouches: [{ identifier: 0, clientX: 20, clientY: 95 }],
      });
    });

    expect(onReorderSteps).not.toHaveBeenCalled();
  });

  it("reorders steps on a desktop mouse drag without toggling step expansion", async () => {
    const onReorderSteps = vi.fn();
    const onToggleStep = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId={null}
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={onToggleStep}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    mockStepRects(handles);
    const handle0 = handles[0];

    act(() => {
      fireEvent.mouseDown(handle0, { button: 0, clientX: 20, clientY: 20 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 30 });
    });

    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 95 });
    });

    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 95 });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });
    expect(onToggleStep).not.toHaveBeenCalled();
    expect(screen.getByText("Resize Image")).toBeInTheDocument();
  });

  it("renders the empty state when no steps are present and toggles or removes steps on click", () => {
    const onRemoveStep = vi.fn();
    const onToggleStep = vi.fn();
    const { rerender } = render(
      <PipelineBuilder
        steps={[]}
        expandedStepId={null}
        onRemoveStep={onRemoveStep}
        onReorderSteps={() => {}}
        onUpdateSettings={() => {}}
        onToggleStep={onToggleStep}
      />,
    );

    expect(screen.getByRole("heading", { name: /no steps/i })).toBeInTheDocument();

    rerender(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-1"
        onRemoveStep={onRemoveStep}
        onReorderSteps={() => {}}
        onUpdateSettings={() => {}}
        onToggleStep={onToggleStep}
      />,
    );

    fireEvent.click(screen.getByText("Resize Image"));
    expect(onToggleStep).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getAllByTitle("Remove")[1]);
    expect(onRemoveStep).toHaveBeenCalledWith("step-2");
  });

  it("toggles step expansion via Enter and Space on the step header without nested interactive elements (#177)", () => {
    const onToggleStep = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-1"
        onRemoveStep={() => {}}
        onReorderSteps={() => {}}
        onUpdateSettings={() => {}}
        onToggleStep={onToggleStep}
      />,
    );

    const stepHeaders = Array.from(
      container.querySelectorAll('div[role="button"]'),
    ) as HTMLElement[];
    expect(stepHeaders).toHaveLength(2);
    expect(stepHeaders[0]).toHaveAttribute("aria-expanded", "true");
    expect(stepHeaders[1]).toHaveAttribute("aria-expanded", "false");

    // Drag handles and remove buttons must be siblings of the step header toggle, not nested inside it.
    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    expect(handles).toHaveLength(2);
    for (const handle of handles) {
      expect(handle).toHaveAttribute("aria-label", "Drag to reorder");
      expect(handle).toHaveAttribute("title", "Drag to reorder");
      expect(handle.closest('div[role="button"]')).toBeNull();
    }
    for (const removeBtn of screen.getAllByTitle("Remove")) {
      expect(removeBtn.closest('div[role="button"]')).toBeNull();
    }

    fireEvent.keyDown(stepHeaders[0], { key: "Enter", code: "Enter" });
    expect(onToggleStep).toHaveBeenLastCalledWith(null);

    fireEvent.keyDown(stepHeaders[1], { key: " ", code: "Space" });
    expect(onToggleStep).toHaveBeenLastCalledWith("step-2");
  });

  it("reorders steps via keyboard on the grip handle without toggling step expansion", async () => {
    const onReorderSteps = vi.fn();
    const onToggleStep = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId={null}
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={onToggleStep}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    mockStepRects(handles);
    const handle0 = handles[0];

    act(() => {
      fireEvent.keyDown(handle0, { key: " ", code: "Space" });
    });
    await act(async () => {
      vi.advanceTimersByTime(10);
    });
    act(() => {
      fireEvent.keyDown(document, { key: "ArrowDown", code: "ArrowDown" });
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: " ", code: "Space" });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });
    expect(onToggleStep).not.toHaveBeenCalled();
  });

  it("caps auto-scroll at the end of the step list instead of stretching scrollHeight with the dragged step (#2968)", async () => {
    const threeSteps: PipelineStep[] = [
      ...STEPS,
      { id: "step-3", toolId: "rotate", settings: { angle: 90 } },
    ];
    const onReorderSteps = vi.fn();
    const { container } = render(
      <div data-testid="automate-scroller" style={{ overflowY: "auto" }}>
        <PipelineBuilder
          steps={threeSteps}
          expandedStepId={null}
          onRemoveStep={() => {}}
          onReorderSteps={onReorderSteps}
          onUpdateSettings={() => {}}
          onToggleStep={() => {}}
        />
      </div>,
    );

    const scroller = screen.getByTestId("automate-scroller");
    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    expect(handles).toHaveLength(3);
    const rows = handles.map((h) => h.closest(".rounded-lg") as HTMLElement);

    const baseBottoms = new Map<HTMLElement, number>([
      [rows[0], 200],
      [rows[1], 400],
      [rows[2], 600],
    ]);
    for (const [row, bottom] of baseBottoms) {
      const top = bottom - 180;
      vi.spyOn(row, "getBoundingClientRect").mockImplementation(() => ({
        x: 0,
        y: top - scroller.scrollTop,
        left: 0,
        top: top - scroller.scrollTop,
        right: 400,
        bottom: bottom - scroller.scrollTop,
        width: 400,
        height: 180,
        toJSON: () => ({}),
      }));
    }

    const baseScrollHeight = 600;
    const clientHeight = 300;
    const parseTranslateY = (transform: string) => {
      const match = /translate3d\([^,]+,\s*(-?\d+(?:\.\d+)?)px/.exec(transform);
      return match ? Number(match[1]) : 0;
    };
    const computeScrollHeight = () => {
      let maxBottom = baseScrollHeight;
      for (const [row, baseBottom] of baseBottoms) {
        const ty = parseTranslateY(row.style.transform);
        maxBottom = Math.max(maxBottom, baseBottom + ty);
      }
      return maxBottom;
    };

    Object.defineProperty(scroller, "clientHeight", { value: clientHeight, configurable: true });
    Object.defineProperty(scroller, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 400, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", {
      get: computeScrollHeight,
      configurable: true,
    });
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: clientHeight,
      width: 400,
      height: clientHeight,
      toJSON: () => ({}),
    });
    scroller.scrollBy = vi.fn((_x: number, y: number) => {
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      scroller.scrollTop = Math.min(maxScroll, Math.max(0, scroller.scrollTop + y));
      fireEvent.scroll(scroller);
    }) as unknown as typeof scroller.scrollBy;

    const handle0 = handles[0];
    act(() => {
      fireEvent.mouseDown(handle0, { button: 0, clientX: 20, clientY: 100 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 110 });
    });
    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 290 });
    });

    for (let i = 0; i < 40; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(10);
      });
    }

    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(scroller.scrollTop).toBeLessThanOrEqual(baseScrollHeight - clientHeight);
    expect(scroller.scrollHeight).toBe(baseScrollHeight);
    expect(screen.getByTestId("pipeline-step-drag-overlay")).toBeInTheDocument();
    expect(rows[0].className).toContain("opacity-40");

    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 290 });
    });

    expect(screen.queryByTestId("pipeline-step-drag-overlay")).toBeNull();
    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-3");
    });
  });

  it("clears the drag overlay without reordering when a drag is cancelled with Escape (#2968)", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId={null}
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    mockStepRects(handles);
    const handle0 = handles[0];

    act(() => {
      fireEvent.mouseDown(handle0, { button: 0, clientX: 20, clientY: 20 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 95 });
    });

    const overlay = screen.getByTestId("pipeline-step-drag-overlay");
    expect(overlay).toBeInTheDocument();
    expect(overlay).toHaveTextContent("1");
    expect(overlay).toHaveTextContent("Resize Image");

    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
    });

    expect(screen.queryByTestId("pipeline-step-drag-overlay")).toBeNull();
    expect(onReorderSteps).not.toHaveBeenCalled();
  });

  it("reorders a collapsed step dropped onto an expanded step header (#177)", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-2"
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    const rows = handles.map((h) => h.closest(".rounded-lg") as HTMLElement);
    vi.spyOn(rows[0], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 56,
      width: 400,
      height: 56,
      toJSON: () => ({}),
    });
    vi.spyOn(rows[1], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 64,
      left: 0,
      top: 64,
      right: 400,
      bottom: 380,
      width: 400,
      height: 316,
      toJSON: () => ({}),
    });

    act(() => {
      fireEvent.mouseDown(handles[0], { button: 0, clientX: 20, clientY: 28 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 36 });
    });
    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 90 });
    });
    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 90 });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });
  });

  it("keeps an expanded step in place when dragged slightly downward, and reorders only when dragged over the earlier step (#177)", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-2"
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    const rows = handles.map((h) => h.closest(".rounded-lg") as HTMLElement);
    vi.spyOn(rows[0], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 56,
      width: 400,
      height: 56,
      toJSON: () => ({}),
    });
    vi.spyOn(rows[1], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 64,
      left: 0,
      top: 64,
      right: 400,
      bottom: 380,
      width: 400,
      height: 316,
      toJSON: () => ({}),
    });

    act(() => {
      fireEvent.mouseDown(handles[1], { button: 0, clientX: 20, clientY: 92 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 100 });
    });
    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 110 });
    });
    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 110 });
    });

    expect(onReorderSteps).not.toHaveBeenCalled();

    act(() => {
      fireEvent.mouseDown(handles[1], { button: 0, clientX: 20, clientY: 92 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 84 });
    });
    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 28 });
    });
    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 28 });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-2", "step-1");
    });
  });

  it("reorders steps via keyboard when the target or active step is expanded (#177)", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-2"
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    const rows = handles.map((h) => h.closest(".rounded-lg") as HTMLElement);
    vi.spyOn(rows[0], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 56,
      width: 400,
      height: 56,
      toJSON: () => ({}),
    });
    vi.spyOn(rows[1], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 64,
      left: 0,
      top: 64,
      right: 400,
      bottom: 380,
      width: 400,
      height: 316,
      toJSON: () => ({}),
    });

    // Move collapsed step-1 down onto expanded step-2.
    act(() => {
      fireEvent.keyDown(handles[0], { key: " ", code: "Space" });
    });
    await act(async () => {
      vi.advanceTimersByTime(10);
    });
    act(() => {
      fireEvent.keyDown(document, { key: "ArrowDown", code: "ArrowDown" });
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: " ", code: "Space" });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });

    onReorderSteps.mockClear();

    // Move expanded step-2 up onto collapsed step-1.
    act(() => {
      fireEvent.keyDown(handles[1], { key: " ", code: "Space" });
    });
    await act(async () => {
      vi.advanceTimersByTime(10);
    });
    act(() => {
      fireEvent.keyDown(document, { key: "ArrowUp", code: "ArrowUp" });
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: " ", code: "Space" });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-2", "step-1");
    });
  });

  it("drops onto the last step when dragged past the bottom of the list (#177)", async () => {
    const onReorderSteps = vi.fn();
    const { container } = render(
      <PipelineBuilder
        steps={STEPS}
        expandedStepId="step-2"
        onRemoveStep={() => {}}
        onReorderSteps={onReorderSteps}
        onUpdateSettings={() => {}}
        onToggleStep={() => {}}
      />,
    );

    const handles = Array.from(
      container.querySelectorAll('span[aria-roledescription="sortable"]'),
    ) as HTMLElement[];
    const rows = handles.map((h) => h.closest(".rounded-lg") as HTMLElement);
    vi.spyOn(rows[0], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 56,
      width: 400,
      height: 56,
      toJSON: () => ({}),
    });
    vi.spyOn(rows[1], "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 64,
      left: 0,
      top: 64,
      right: 400,
      bottom: 380,
      width: 400,
      height: 316,
      toJSON: () => ({}),
    });

    act(() => {
      fireEvent.mouseDown(handles[0], { button: 0, clientX: 20, clientY: 28 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 36 });
    });
    act(() => {
      fireEvent.mouseMove(document, { clientX: 20, clientY: 450 });
    });
    await act(async () => {
      fireEvent.mouseUp(document, { clientX: 20, clientY: 450 });
    });

    await waitFor(() => {
      expect(onReorderSteps).toHaveBeenCalledWith("step-1", "step-2");
    });
  });
});
