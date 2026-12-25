import type { PostHog } from "posthog-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __getClientForTests,
  ANALYTICS_SHUTDOWN_TIMEOUT_MS,
  discardQueuedTelemetry,
  hasFeedbackSink,
  initAnalytics,
  shutdownAnalytics,
  trackEvent,
} from "../../../apps/api/src/lib/analytics.js";
import {
  __resetGateForTests,
  __setReaderForTests,
  refreshAnalyticsGate,
} from "../../../apps/api/src/lib/analytics-gate.js";

// Exercises the real posthog-node client created by initAnalytics() against a
// stubbed globalThis.fetch so offline failures and hanging connections run
// deterministically without touching the network (#6743).

const bakedConfig = vi.hoisted(() => ({
  enabled: true,
  posthogApiKey: "phc_test_shutdown_timeout",
  posthogHost: "http://127.0.0.1:19999",
  sentryDsn: "",
  sentryDsnWeb: "",
  posthogSampleRate: 1.0,
}));

vi.mock("@snapotter/shared", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, ANALYTICS_BAKED: bakedConfig };
});

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: { select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }) },
  pool: {},
  closeDb: async () => {},
  schema: { settings: { key: "key" } },
}));

vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

type PersistedKey = Parameters<PostHog["getPersistedProperty"]>[0];

const origNodeEnv = process.env.NODE_ENV;
const origOverride = process.env.ANALYTICS_BAKED_OVERRIDE;

async function bootAndQueueEvent(): Promise<void> {
  __setReaderForTests(async () => true);
  await refreshAnalyticsGate();
  await initAnalytics();
  await trackEvent("instance_started", {}, "shutdown-test-distinct", { ignoreSampleRate: true });

  const client = __getClientForTests();
  if (!client) throw new Error("initAnalytics did not create a client");
  // posthog-node enqueues asynchronously on a microtask; flush microtasks
  // without relying on real timers so fake-timer tests stay deterministic.
  for (let i = 0; i < 20; i++) {
    const queued = client.getPersistedProperty("queue" as PersistedKey);
    if (Array.isArray(queued) && queued.length === 1) return;
    await Promise.resolve();
  }
  const queued = client.getPersistedProperty("queue" as PersistedKey);
  expect(Array.isArray(queued) ? queued.length : 0).toBe(1);
}

beforeEach(() => {
  __resetGateForTests();
  process.env.NODE_ENV = "test";
  process.env.ANALYTICS_BAKED_OVERRIDE = "on";
});

afterEach(async () => {
  vi.useRealTimers();
  discardQueuedTelemetry();
  await shutdownAnalytics();
  vi.restoreAllMocks();
  process.env.NODE_ENV = origNodeEnv;
  if (origOverride === undefined) delete process.env.ANALYTICS_BAKED_OVERRIDE;
  else process.env.ANALYTICS_BAKED_OVERRIDE = origOverride;
});

describe("shutdownAnalytics bounded timeout with real posthog-node (#6743)", () => {
  it("caps shutdown at 2s instead of waiting through 9s of offline fetch retries", async () => {
    vi.useFakeTimers();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    let resolveFirstAttempt!: () => void;
    const firstAttemptStarted = new Promise<void>((resolve) => {
      resolveFirstAttempt = resolve;
    });
    let allowSuccess = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      resolveFirstAttempt();
      if (allowSuccess) {
        return new Response('{"status":1}', { status: 200 });
      }
      throw new TypeError("fetch failed");
    });

    try {
      await bootAndQueueEvent();

      let settled = false;
      const shutdownPromise = shutdownAnalytics().then(() => {
        settled = true;
      });

      await firstAttemptStarted;
      // Flush microtasks so retriable() enters its 3s retry delay.
      await Promise.resolve();
      await Promise.resolve();

      // Still waiting before the 2s shutdown budget expires.
      await vi.advanceTimersByTimeAsync(ANALYTICS_SHUTDOWN_TIMEOUT_MS - 1);
      expect(settled).toBe(false);

      // Must settle right at the 2s cap rather than waiting 3 x 3s = 9s.
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      await shutdownPromise;

      expect(__getClientForTests()).toBeNull();
      expect(hasFeedbackSink()).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // A second shutdownAnalytics() after timeout is an immediate no-op.
      await shutdownAnalytics();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      // Let the abandoned retry timer finish cleanly with a 200 so no timers leak.
      allowSuccess = true;
      await vi.advanceTimersByTimeAsync(3_500);
      consoleErrorSpy.mockRestore();
    }
  });

  it("caps shutdown in real wall-clock time when the upstream connection hangs", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let releaseFetch: (() => void) | undefined;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releaseFetch = () => resolve(new Response('{"status":1}', { status: 200 }));
        }),
    );

    try {
      await bootAndQueueEvent();

      const startedAt = performance.now();
      const outcome = await Promise.race([
        shutdownAnalytics().then(() => "settled" as const),
        new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 5_000)),
      ]);
      const elapsedMs = performance.now() - startedAt;

      expect(outcome).toBe("settled");
      expect(elapsedMs).toBeGreaterThanOrEqual(1_800);
      expect(elapsedMs).toBeLessThan(5_000);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(__getClientForTests()).toBeNull();
      expect(hasFeedbackSink()).toBe(false);
    } finally {
      releaseFetch?.();
      consoleErrorSpy.mockRestore();
    }
  });

  it("still flushes queued events promptly when PostHog is reachable", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"status":1}', { status: 200 }));

    await bootAndQueueEvent();

    const startedAt = performance.now();
    await shutdownAnalytics();
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/batch/");
    expect(__getClientForTests()).toBeNull();
    expect(hasFeedbackSink()).toBe(false);
  });
});
