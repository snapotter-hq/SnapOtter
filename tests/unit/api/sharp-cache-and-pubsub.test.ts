/**
 * #2707 (part 4): Sharp native cache caps and shared Redis pub/sub multiplexing.
 */
import { configureSharpCache } from "@snapotter/image-engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Env, resolveSharpCacheOptions } from "../../../apps/api/src/lib/env.js";

describe("resolveSharpCacheOptions (#2707)", () => {
  it("disables Sharp native cache when CONCURRENT_JOBS is 1", () => {
    expect(resolveSharpCacheOptions({ CONCURRENT_JOBS: 1 } as Env)).toBe(false);
  });

  it("caps Sharp native cache to 16 MB / 0 files / 20 items for higher concurrency", () => {
    expect(resolveSharpCacheOptions({ CONCURRENT_JOBS: 0 } as Env)).toEqual({
      memory: 16,
      files: 0,
      items: 20,
    });
    expect(resolveSharpCacheOptions({ CONCURRENT_JOBS: 4 } as Env)).toEqual({
      memory: 16,
      files: 0,
      items: 20,
    });
  });

  it("applies cache bounds via configureSharpCache", () => {
    const initial = configureSharpCache(true);
    try {
      const capped = configureSharpCache({ memory: 16, files: 0, items: 20 });
      expect(capped.memory.max).toBe(16);
      expect(capped.files.max).toBe(0);
      expect(capped.items.max).toBe(20);
    } finally {
      configureSharpCache({
        memory: initial.memory.max,
        files: initial.files.max,
        items: initial.items.max,
      });
    }
  });
});

describe("shared Redis pub/sub subscriber (#2707)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("multiplexes multiple channels onto one subscriber socket and quits when empty", async () => {
    vi.resetModules();
    const messageListeners: Array<(ch: string, msg: string) => void> = [];
    const created: Array<{
      subscribe: ReturnType<typeof vi.fn>;
      unsubscribe: ReturnType<typeof vi.fn>;
      quit: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeRedis {
      subscribe = vi.fn().mockResolvedValue(1);
      unsubscribe = vi.fn().mockResolvedValue(0);
      quit = vi.fn().mockResolvedValue("OK");
      ping = vi.fn().mockResolvedValue("PONG");
      on = vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        if (event === "message") {
          messageListeners.push(fn as (ch: string, msg: string) => void);
        }
        return this;
      });
      once = vi.fn(() => this);
      constructor() {
        created.push(this);
      }
    }

    vi.doMock("ioredis", () => ({ default: FakeRedis }));
    const conn = await import("../../../apps/api/src/jobs/connection.js");

    const cancelMsgs: string[] = [];
    const gateMsgs: string[] = [];
    const sseMsgs: string[] = [];
    const onCancel = (m: string) => cancelMsgs.push(m);
    const onGate = (m: string) => gateMsgs.push(m);
    const onSse = (m: string) => sseMsgs.push(m);

    await conn.subscribeChannel("prefix:cancel", onCancel);
    await conn.subscribeChannel("prefix:analytics-gate", onGate);
    await conn.subscribeChannel("prefix:progress", onSse);

    // All three channels share a single Redis subscriber connection.
    expect(created).toHaveLength(1);
    expect(created[0].subscribe).toHaveBeenCalledTimes(3);

    for (const emit of messageListeners) {
      emit("prefix:cancel", "job-1");
      emit("prefix:analytics-gate", "1");
      emit("prefix:progress", '{"jobId":"job-2"}');
    }
    expect(cancelMsgs).toEqual(["job-1"]);
    expect(gateMsgs).toEqual(["1"]);
    expect(sseMsgs).toEqual(['{"jobId":"job-2"}']);

    await conn.unsubscribeChannel("prefix:cancel", onCancel);
    expect(created[0].unsubscribe).toHaveBeenCalledWith("prefix:cancel");
    expect(created[0].quit).not.toHaveBeenCalled();

    await conn.unsubscribeChannel("prefix:analytics-gate", onGate);
    await conn.unsubscribeChannel("prefix:progress", onSse);
    expect(created[0].quit).toHaveBeenCalledTimes(1);
  });
});
