// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("zustand/middleware", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, persist: (config: unknown) => config };
});

import { DEFAULT_TEXT_CURVE } from "@/components/editor/common/text-curve";
import { TextOptions } from "@/components/editor/options/text-options";
import { createDefaultLayers, redoEditor, undoEditor, useEditorStore } from "@/stores/editor-store";
import type { CanvasObject, TextAttrs } from "@/types/editor";

function makeTextObject(id: string, overrides: Partial<TextAttrs> = {}): CanvasObject {
  return {
    id,
    type: "text",
    layerId: useEditorStore.getState().activeLayerId,
    attrs: {
      x: 100,
      y: 200,
      text: "Hello",
      fontFamily: "Arial",
      fontSize: 24,
      fontStyle: "normal",
      fontVariant: "normal",
      textDecoration: "",
      align: "left",
      fill: "#000000",
      lineHeight: 1.2,
      letterSpacing: 0,
      rotation: 0,
      opacity: 1,
      ...overrides,
    },
  };
}

function getText(id: string): string {
  const obj = useEditorStore.getState().objects.find((o) => o.id === id);
  if (obj?.type !== "text") throw new Error(`text object ${id} missing`);
  return obj.attrs.text;
}

describe("TextOptions content input (#6103)", () => {
  beforeEach(() => {
    useEditorStore.temporal.getState().clear();
    useEditorStore.setState({
      objects: [makeTextObject("text-1")],
      layers: createDefaultLayers(),
      selectedObjectIds: ["text-1"],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders a text content input at the start of the row when a text object is selected", () => {
    render(<TextOptions />);

    const bar = screen.getByTestId("text-options");
    const input = screen.getByLabelText("Text content") as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe("Hello");
    expect(bar.firstElementChild).toBe(input);
  });

  it("hides the text content input when no text object is selected", () => {
    useEditorStore.setState({ selectedObjectIds: [] });
    render(<TextOptions />);

    expect(screen.queryByLabelText("Text content")).toBeNull();
  });

  it("batches consecutive edits into a single editText undo step and supports undo/redo", async () => {
    render(<TextOptions />);

    const input = screen.getByLabelText("Text content");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Hell" } });
    fireEvent.change(input, { target: { value: "W" } });
    fireEvent.change(input, { target: { value: "World" } });
    fireEvent.blur(input);

    expect(getText("text-1")).toBe("World");
    expect(useEditorStore.getState().lastAction).toEqual({ id: "editText" });
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(1);

    await act(async () => {
      await undoEditor();
    });
    expect(getText("text-1")).toBe("Hello");

    await act(async () => {
      await redoEditor();
    });
    expect(getText("text-1")).toBe("World");
  });

  it("starts a new undo step after blur or Enter", async () => {
    render(<TextOptions />);

    const input = screen.getByLabelText("Text content");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "First" } });
    fireEvent.keyDown(input, { key: "Enter" });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Second" } });
    fireEvent.blur(input);

    expect(getText("text-1")).toBe("Second");
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(2);

    await act(async () => {
      await undoEditor();
    });
    expect(getText("text-1")).toBe("First");

    await act(async () => {
      await undoEditor();
    });
    expect(getText("text-1")).toBe("Hello");
  });

  it("edits curved text in place and resets the undo batch when selection changes", async () => {
    useEditorStore.setState({
      objects: [
        makeTextObject("text-1", { text: "Straight" }),
        makeTextObject("text-2", { text: "Curved", curve: DEFAULT_TEXT_CURVE }),
      ],
      selectedObjectIds: ["text-1"],
    });

    render(<TextOptions />);

    const input = screen.getByLabelText("Text content") as HTMLInputElement;
    expect(input.value).toBe("Straight");
    fireEvent.change(input, { target: { value: "Straight Edited" } });

    act(() => {
      useEditorStore.setState({ selectedObjectIds: ["text-2"] });
    });
    expect(input.value).toBe("Curved");

    fireEvent.change(input, { target: { value: "Arc Updated" } });
    expect(getText("text-2")).toBe("Arc Updated");
    expect(useEditorStore.temporal.getState().pastStates).toHaveLength(2);

    await act(async () => {
      await undoEditor();
    });
    expect(getText("text-2")).toBe("Curved");
  });
});
