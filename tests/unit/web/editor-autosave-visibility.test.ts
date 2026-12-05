// @vitest-environment jsdom
/**
 * Edits made after the last 60 s tick must survive the page going away (#4871).
 * The hook flushes on `visibilitychange` to hidden and keeps `pagehide` as a
 * best-effort backstop, without overlapping a save that is already running.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAutosave } from "@/components/editor/common/export-dialog";
import { useEditorStore } from "@/stores/editor-store";

const AUTOSAVE_KEY = "snapotter-editor-autosave";
const IMAGE_URL = "https://example.test/source.png";

// This jsdom setup has no working localStorage; same Map-backed stub as
// avatar-dropdown-session-username.test.tsx.
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: vi.fn((key: string) => storageMap.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => {
    storageMap.set(key, value);
  }),
  removeItem: vi.fn((key: string) => {
    storageMap.delete(key);
  }),
  clear: vi.fn(() => {
    storageMap.clear();
  }),
  key: vi.fn(() => null),
  get length() {
    return storageMap.size;
  },
};

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function markDirty(sourceImageUrl = IMAGE_URL): void {
  useEditorStore.setState({
    sourceImageUrl,
    isDirty: true,
    rebaking: false,
    lastAutoSave: null,
  });
}

function dispatchVisibility(state: "hidden" | "visible"): void {
  setVisibility(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

function dispatchPageHide(): void {
  window.dispatchEvent(new Event("pagehide"));
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  storageMap.clear();
  localStorageMock.setItem.mockClear();
  vi.stubGlobal("localStorage", localStorageMock);
  setVisibility("visible");
  // jsdom has no requestIdleCallback; make that explicit so the interval path is
  // the plain timer branch here.
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("cancelIdleCallback", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  useEditorStore.setState({
    sourceImageUrl: null,
    isDirty: false,
    rebaking: false,
    lastAutoSave: null,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  storageMap.clear();
});

describe("useAutosave visibility flush", () => {
  it("saves a dirty document as soon as the page becomes hidden", async () => {
    markDirty();
    renderHook(() => useAutosave());

    dispatchVisibility("hidden");
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeDefined();
    expect(useEditorStore.getState().lastAutoSave).not.toBeNull();
  });

  it("does not save a clean document on hidden", async () => {
    useEditorStore.setState({ sourceImageUrl: IMAGE_URL, isDirty: false });
    renderHook(() => useAutosave());

    dispatchVisibility("hidden");
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeUndefined();
    expect(localStorageMock.setItem).not.toHaveBeenCalled();
  });

  it("flushes on pagehide as a backstop", async () => {
    markDirty();
    renderHook(() => useAutosave());

    dispatchPageHide();
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeDefined();
  });

  it("does not save clean state on pagehide", async () => {
    useEditorStore.setState({ sourceImageUrl: IMAGE_URL, isDirty: false });
    renderHook(() => useAutosave());

    dispatchPageHide();
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeUndefined();
    expect(localStorageMock.setItem).not.toHaveBeenCalled();
  });

  it("does not start a second save while one is in flight", async () => {
    const fetchMock = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    markDirty("blob:pending-source");
    renderHook(() => useAutosave());

    dispatchVisibility("hidden");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    dispatchVisibility("hidden");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate a timer save that is still running", async () => {
    const fetchMock = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    markDirty("blob:pending-source");
    renderHook(() => useAutosave());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    dispatchVisibility("hidden");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still autosaves on the 60 s timer", async () => {
    markDirty();
    renderHook(() => useAutosave());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeDefined();
  });

  it("stops listening after unmount", async () => {
    markDirty();
    const { unmount } = renderHook(() => useAutosave());
    unmount();

    dispatchVisibility("hidden");
    dispatchPageHide();
    await settle();

    expect(storageMap.get(AUTOSAVE_KEY)).toBeUndefined();
  });
});
