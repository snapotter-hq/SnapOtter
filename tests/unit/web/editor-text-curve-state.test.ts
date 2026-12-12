// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Bypass zustand persist middleware, like the other editor store tests.
vi.mock("zustand/middleware", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, persist: (config: unknown) => config };
});

import {
  loadAutosaveState,
  restoreAutosave,
  saveEditorState,
} from "@/components/editor/common/export-dialog";
import { DEFAULT_TEXT_CURVE } from "@/components/editor/common/text-curve";
import { createDefaultLayers, redoEditor, undoEditor, useEditorStore } from "@/stores/editor-store";
import type { CanvasObject, TextAttrs } from "@/types/editor";

function textAttrs(overrides: Partial<TextAttrs> = {}): TextAttrs {
  return {
    x: 100,
    y: 200,
    text: "CURVED",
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
  };
}

function textObject(overrides: Partial<TextAttrs> = {}): CanvasObject {
  return {
    id: "text-1",
    type: "text",
    layerId: useEditorStore.getState().activeLayerId,
    attrs: textAttrs(overrides),
  };
}

function storedObjects(): CanvasObject[] {
  return useEditorStore.getState().objects;
}

function firstTextAttrs(): TextAttrs {
  const obj = storedObjects().find((o) => o.id === "text-1");
  if (obj?.type !== "text") throw new Error("text object missing");
  return obj.attrs;
}

// This jsdom setup has no working localStorage (Node's experimental global
// shadows it), so use the same Map-backed stub as the autosave tests.
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, value);
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
  key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
  get length() {
    return storageMap.size;
  },
};

beforeEach(() => {
  vi.stubGlobal("localStorage", localStorageMock);
  storageMap.clear();
  useEditorStore.temporal.getState().clear();
  useEditorStore.setState({
    objects: [textObject()],
    canvasSize: { width: 1920, height: 1080 },
    sourceImageUrl: null,
    sourceImageSize: null,
    layers: createDefaultLayers(),
    selectedObjectIds: [],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("curved text document state", () => {
  it("saves the curve and loads it back", async () => {
    useEditorStore.getState().updateObject("text-1", { curve: DEFAULT_TEXT_CURVE });

    expect(await saveEditorState()).toBe(true);

    const data = loadAutosaveState();
    expect(data).not.toBeNull();
    const saved = data?.state.objects.find((o) => o.id === "text-1");
    expect(saved?.attrs).toMatchObject({ curve: DEFAULT_TEXT_CURVE });
  });

  it("loads a project saved before curved text existed as straight text", async () => {
    expect(await saveEditorState()).toBe(true);

    // Strip the curve from the stored document the way an older build would
    // have written it: the field is simply absent.
    const key = localStorage.key(0);
    expect(key).not.toBeNull();
    const raw = JSON.parse(localStorage.getItem(key as string) as string);
    for (const obj of raw.state.objects) {
      delete obj.attrs.curve;
    }
    localStorage.setItem(key as string, JSON.stringify(raw));

    const data = loadAutosaveState();
    expect(data).not.toBeNull();

    useEditorStore.setState({ objects: [] });
    restoreAutosave(data as NonNullable<typeof data>);
    expect(firstTextAttrs().curve).toBeUndefined();
  });

  it("keeps the curve through undo and redo", async () => {
    // Same order the options bar uses: commit the step, then apply the change.
    useEditorStore.getState().commitHistory({ id: "editText" });
    useEditorStore.getState().updateObject("text-1", { curve: DEFAULT_TEXT_CURVE });
    expect(firstTextAttrs().curve).toEqual(DEFAULT_TEXT_CURVE);

    await undoEditor();
    expect(firstTextAttrs().curve).toBeUndefined();

    await redoEditor();
    expect(firstTextAttrs().curve).toEqual(DEFAULT_TEXT_CURVE);
  });

  it("scales the curve with the image so it keeps its shape", async () => {
    useEditorStore.getState().updateObject("text-1", {
      curve: { ...DEFAULT_TEXT_CURVE, radius: 200, startOffset: 20 },
    });

    await useEditorStore.getState().resizeImage(3840, 2160, "lanczos3");

    expect(firstTextAttrs().curve).toMatchObject({ radius: 400, startOffset: 40 });
  });

  it("leaves straight text alone when it is resized", async () => {
    await useEditorStore.getState().resizeImage(3840, 2160, "lanczos3");

    expect(firstTextAttrs().curve).toBeUndefined();
    expect(firstTextAttrs().fontSize).toBe(48);
  });
});
