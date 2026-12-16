/**
 * #2707 (part 2b): headless Chromium must close after an idle window so
 * html-to-image does not keep 150-300 MB of browser processes resident forever.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const playwrightEntry = resolve(
  dirname(
    realpathSync(createRequire(resolve(root, "apps/api/package.json")).resolve("playwright")),
  ),
  "index.mjs",
);

const options = {
  format: "png" as const,
  quality: 90,
  fullPage: false,
  viewportWidth: 1280,
  viewportHeight: 720,
};

function makeFakeBrowser() {
  let connected = true;
  const close = vi.fn(async () => {
    connected = false;
  });
  const browser = {
    isConnected: () => connected,
    on: vi.fn(),
    close,
    newPage: vi.fn(async () => ({
      route: vi.fn(async () => {}),
      routeWebSocket: vi.fn(async () => {}),
      goto: vi.fn(async () => null),
      setContent: vi.fn(async () => {}),
      waitForLoadState: vi.fn(async () => {}),
      evaluate: vi.fn(async () => 720),
      setViewportSize: vi.fn(async () => {}),
      screenshot: vi.fn(async () => Buffer.from("png")),
      close: vi.fn(async () => {}),
    })),
  };
  return { browser, close };
}

const origSidecarIdle = process.env.AI_SIDECAR_IDLE_TIMEOUT;

beforeEach(() => {
  vi.useFakeTimers();
  delete process.env.AI_SIDECAR_IDLE_TIMEOUT;
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock(playwrightEntry);
  if (origSidecarIdle === undefined) delete process.env.AI_SIDECAR_IDLE_TIMEOUT;
  else process.env.AI_SIDECAR_IDLE_TIMEOUT = origSidecarIdle;
});

async function loadServiceWithMock() {
  vi.resetModules();
  const launched: Array<ReturnType<typeof makeFakeBrowser>> = [];
  const launch = vi.fn(async () => {
    const inst = makeFakeBrowser();
    launched.push(inst);
    return inst.browser;
  });
  vi.doMock(playwrightEntry, () => ({
    chromium: {
      executablePath: () => "/bin/sh",
      launch,
    },
  }));
  const service = await import("../../../apps/api/src/lib/browser-service.js");
  return { service, launch, launched };
}

describe("browser-service idle eviction (#2707)", () => {
  it("resolves idle timeout from AI_SIDECAR_IDLE_TIMEOUT or 300s default", async () => {
    const { service } = await loadServiceWithMock();
    expect(service.resolveBrowserIdleTimeoutMs({})).toBe(300_000);
    expect(service.resolveBrowserIdleTimeoutMs({ AI_SIDECAR_IDLE_TIMEOUT: "120" })).toBe(120_000);
    expect(service.resolveBrowserIdleTimeoutMs({ AI_SIDECAR_IDLE_TIMEOUT: "0" })).toBe(0);
    expect(service.resolveBrowserIdleTimeoutMs({ AI_SIDECAR_IDLE_TIMEOUT: "-5" })).toBe(300_000);
    expect(service.resolveBrowserIdleTimeoutMs({ AI_SIDECAR_IDLE_TIMEOUT: "abc" })).toBe(300_000);
  });

  it("closes Chromium after the idle window and transparently relaunches on the next capture", async () => {
    process.env.AI_SIDECAR_IDLE_TIMEOUT = "30";
    const { service, launch, launched } = await loadServiceWithMock();

    await service.captureHtml("<p>one</p>", options);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launched[0].close).not.toHaveBeenCalled();

    // Still warm before the idle window expires.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(launched[0].close).not.toHaveBeenCalled();

    // Evicted once the window elapses.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(launched[0].close).toHaveBeenCalledTimes(1);

    // Next capture relaunches cleanly without hitting crash backoff.
    await service.captureHtml("<p>two</p>", options);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(await service.isBrowserAvailable()).toBe(true);
  });

  it("resets the idle timer on back-to-back captures so warm bursts stay open", async () => {
    process.env.AI_SIDECAR_IDLE_TIMEOUT = "30";
    const { service, launch, launched } = await loadServiceWithMock();

    await service.captureHtml("<p>one</p>", options);
    await vi.advanceTimersByTimeAsync(20_000);
    await service.captureHtml("<p>two</p>", options);
    await vi.advanceTimersByTimeAsync(20_000);

    // 40s total elapsed, but only 20s since the last capture: still warm.
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launched[0].close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(11_000);
    expect(launched[0].close).toHaveBeenCalledTimes(1);
  });

  it("keeps Chromium open when AI_SIDECAR_IDLE_TIMEOUT is 0", async () => {
    process.env.AI_SIDECAR_IDLE_TIMEOUT = "0";
    const { service, launched } = await loadServiceWithMock();

    await service.captureHtml("<p>keep-warm</p>", options);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(launched[0].close).not.toHaveBeenCalled();
  });
});
