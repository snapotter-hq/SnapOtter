// @vitest-environment jsdom

// #5454: recents follow the account through /v1/preferences like pins do,
// migrate a browser's old list once, and stay in local storage when auth is
// off (one shared anonymous admin would leak recents between visitors).

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "snapotter-recent-tools";

const fetchMock = vi.fn();
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  key: () => null,
  get length() {
    return storageMap.size;
  },
};

let serverPreferences: Record<string, unknown>;
let putFails: boolean;
let currentModule: typeof import("@/hooks/use-recent-tools") | null;

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as unknown as Response;
}

function puts() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
}

function gets() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method !== "PUT");
}

async function freshHook() {
  vi.resetModules();
  const hook = await import("@/hooks/use-recent-tools");
  currentModule = hook;
  return hook;
}

beforeEach(() => {
  storageMap.clear();
  serverPreferences = {};
  putFails = false;
  currentModule = null;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/v1/preferences") && init?.method === "PUT") {
      if (putFails) return jsonResponse({ error: "write failed" }, 500);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      serverPreferences = { ...serverPreferences, ...body };
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ preferences: serverPreferences });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", localStorageMock);
});

afterEach(async () => {
  if (currentModule) await currentModule.flushRecentWrites();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("recent tools server sync (#5454)", () => {
  it("migrates this browser's list once when the account has no recents", async () => {
    storageMap.set(STORAGE_KEY, JSON.stringify(["resize", "compress"]));
    const hook = await freshHook();
    const { result } = renderHook(() => hook.useRecentTools());

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(result.current).toEqual(["resize", "compress"]);
    expect(puts()).toHaveLength(1);
    expect(JSON.parse(String(puts()[0][1].body))).toEqual({
      recentTools: ["resize", "compress"],
    });
    expect(serverPreferences.recentTools).toEqual(["resize", "compress"]);

    // A second startup load sees the server value and must not upload again.
    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();
    expect(gets()).toHaveLength(1);
    expect(puts()).toHaveLength(1);
  });

  it("prefers the account list after migration and never writes on load", async () => {
    serverPreferences = { recentTools: ["crop", "rotate"] };
    storageMap.set(STORAGE_KEY, JSON.stringify(["resize"]));
    const hook = await freshHook();
    const { result } = renderHook(() => hook.useRecentTools());

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(result.current).toEqual(["crop", "rotate"]);
    expect(JSON.parse(storageMap.get(STORAGE_KEY) ?? "null")).toEqual(["crop", "rotate"]);
    expect(puts()).toHaveLength(0);
  });

  it("keeps local recents when the account list matches, with no write loop", async () => {
    serverPreferences = { recentTools: ["resize", "crop"] };
    storageMap.set(STORAGE_KEY, JSON.stringify(["resize", "crop"]));
    const hook = await freshHook();

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();
    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(gets()).toHaveLength(1);
    expect(puts()).toHaveLength(0);
  });

  it("caps the loaded account list at five", async () => {
    serverPreferences = {
      recentTools: ["a", "b", "c", "d", "e", "f"],
    };
    const hook = await freshHook();
    const { result } = renderHook(() => hook.useRecentTools());

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(result.current).toEqual(["a", "b", "c", "d", "e"]);
    expect(JSON.parse(storageMap.get(STORAGE_KEY) ?? "null")).toEqual(["a", "b", "c", "d", "e"]);
    expect(puts()).toHaveLength(0);
  });

  it("drops malformed server values through parseStringArray", async () => {
    serverPreferences = { recentTools: ["resize", 42] };
    const hook = await freshHook();
    const { result } = renderHook(() => hook.useRecentTools());

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(result.current).toEqual([]);
    expect(puts()).toHaveLength(0);
  });

  it("keeps the local list when the GET fails instead of blanking it", async () => {
    storageMap.set(STORAGE_KEY, JSON.stringify(["resize"]));
    fetchMock.mockImplementation(async () => jsonResponse({ error: "boom" }, 500));
    const hook = await freshHook();

    await hook.fetchRecentTools(true);
    await hook.flushRecentWrites();

    expect(JSON.parse(storageMap.get(STORAGE_KEY) ?? "null")).toEqual(["resize"]);
    expect(puts()).toHaveLength(0);
  });

  it("debounces rapid tool switches into one PUT with the final list", async () => {
    serverPreferences = { recentTools: [] };
    const hook = await freshHook();
    await hook.fetchRecentTools(true);
    fetchMock.mockClear();

    vi.useFakeTimers();
    hook.recordRecentTool("resize");
    hook.recordRecentTool("crop");
    hook.recordRecentTool("rotate");

    expect(puts()).toHaveLength(0);
    vi.advanceTimersByTime(999);
    expect(puts()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    await hook.flushRecentWrites();

    expect(puts()).toHaveLength(1);
    expect(JSON.parse(String(puts()[0][1].body))).toEqual({
      recentTools: ["rotate", "crop", "resize"],
    });
  });

  it("keeps local recents on a failed write and does not retry in a loop", async () => {
    serverPreferences = { recentTools: [] };
    const hook = await freshHook();
    await hook.fetchRecentTools(true);
    putFails = true;

    vi.useFakeTimers();
    hook.recordRecentTool("resize");
    vi.advanceTimersByTime(1_000);
    await hook.flushRecentWrites();

    expect(puts()).toHaveLength(1);
    expect(JSON.parse(storageMap.get(STORAGE_KEY) ?? "null")).toEqual(["resize"]);

    await hook.flushRecentWrites();
    expect(puts()).toHaveLength(1);
  });

  it("leaves recents in local storage only with auth disabled", async () => {
    const hook = await freshHook();
    const { result } = renderHook(() => hook.useRecentTools());

    await hook.fetchRecentTools(false);
    hook.recordRecentTool("resize");
    hook.recordRecentTool("crop");
    await hook.flushRecentWrites();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual(["crop", "resize"]);
    expect(JSON.parse(storageMap.get(STORAGE_KEY) ?? "null")).toEqual(["crop", "resize"]);
  });
});
