// @vitest-environment node
import { type AnalyticsConfig, APP_VERSION } from "@snapotter/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mockInit = vi.fn(() => ({
  capture: mockCapture,
  startSessionRecording: vi.fn(),
  opt_in_capturing: mockOptInCapturing,
  opt_out_capturing: vi.fn(),
  has_opted_out_capturing: vi.fn(() => false),
  reset: vi.fn(),
  register: vi.fn(),
  get_distinct_id: vi.fn(() => "test-distinct-id"),
  persistence: { disabled: false },
}));
const mockCapture = vi.fn();
const mockOptInCapturing = vi.fn();

vi.mock("posthog-js", () => ({
  __esModule: true,
  default: { init: mockInit },
}));

// The slice of the Sentry init options and scrubbed event these tests read. The
// hooks are typed as always returning an event; tests that expect a drop assert
// toBeNull() on the result.
interface ScrubbedEvent {
  user?: unknown;
  message?: unknown;
  request?: unknown;
  breadcrumbs?: unknown;
  exception: {
    values: {
      value: string;
      stacktrace: { frames: { filename: string; abs_path: string; lineno: number }[] };
    }[];
  };
  debug_meta: { images: { code_file: string; debug_id: string }[] };
}
interface SentryInitOptions {
  beforeSend?: (event: unknown) => ScrubbedEvent;
  beforeBreadcrumb?: (breadcrumb: unknown) => unknown;
}

const mockSentryInit = vi.fn<(options: SentryInitOptions) => void>();
const mockBrowserTracingIntegration = vi.fn(() => ({ name: "BrowserTracing" }));
vi.mock("@sentry/react", () => ({
  init: mockSentryInit,
  browserTracingIntegration: mockBrowserTracingIntegration,
  getIsolationScope: () => ({ clearBreadcrumbs: vi.fn() }),
  getCurrentScope: () => ({ clearBreadcrumbs: vi.fn() }),
}));

const noop = () => {};
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))),
  );
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", noop);
});
afterAll(() => {
  process.removeListener("unhandledRejection", noop);
  vi.restoreAllMocks();
});

const enabledConfig: AnalyticsConfig = {
  enabled: true,
  posthogApiKey: "phc_test",
  posthogHost: "https://ph.test",
  posthogProxyPath: "",
  feedbackSink: true,
  sentryDsn: "https://sentry.test/123",
  sentryDsnWeb: "https://sentry.test/web/456",
  posthogSampleRate: 1,
  instanceId: "inst-1",
};

const disabledConfig: AnalyticsConfig = {
  enabled: false,
  posthogApiKey: "key",
  posthogHost: "https://ph.test",
  posthogProxyPath: "",
  feedbackSink: false,
  sentryDsn: "",
  sentryDsnWeb: "",
  posthogSampleRate: 1,
  instanceId: "inst-1",
};

type AnalyticsModule = typeof import("../../../apps/web/src/lib/analytics");

// The frontend analytics module has internal state (initialized flag, posthog instance)
// that persists across calls. We reset modules before each test to get a fresh module.
let mod: AnalyticsModule;

beforeEach(async () => {
  mockInit.mockClear();
  mockCapture.mockClear();
  mockOptInCapturing.mockClear();
  mockSentryInit.mockClear();
  vi.resetModules();
  mod = await import("../../../apps/web/src/lib/analytics");
});

describe("analytics lib (baked model)", () => {
  describe("initAnalytics", () => {
    it("skips initialization when config.enabled is false", async () => {
      await mod.initAnalytics(disabledConfig);
      expect(mockInit).not.toHaveBeenCalled();
    });

    it("calls posthog.init when config.enabled is true", async () => {
      await mod.initAnalytics(enabledConfig);
      expect(mockInit).toHaveBeenCalledOnce();
      expect(mockInit).toHaveBeenCalledWith(
        "phc_test",
        expect.objectContaining({
          api_host: "https://ph.test",
          autocapture: false,
        }),
      );
      // posthog-js ignores the deprecated ip option, so it must not look like a control (#4583).
      const [, options] = mockInit.mock.calls[0] as unknown as [string, Record<string, unknown>];
      expect(options).not.toHaveProperty("ip");
    });

    it("initializes Sentry with the web DSN when sentryDsnWeb is provided", async () => {
      await mod.initAnalytics(enabledConfig);
      expect(mockSentryInit).toHaveBeenCalledOnce();
      expect(mockSentryInit).toHaveBeenCalledWith(
        expect.objectContaining({
          dsn: "https://sentry.test/web/456",
          sendDefaultPii: false,
        }),
      );
    });

    it("skips Sentry when sentryDsnWeb is empty", async () => {
      await mod.initAnalytics({ ...enabledConfig, sentryDsnWeb: "" });
      expect(mockSentryInit).not.toHaveBeenCalled();
    });

    it("swallows Sentry init errors and logs a warning", async () => {
      const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockSentryInit.mockImplementationOnce(() => {
        throw new Error("Sentry init boom");
      });
      await mod.initAnalytics(enabledConfig);
      expect(consoleSpy).toHaveBeenCalledWith("[analytics] Sentry init failed:", expect.any(Error));
      consoleSpy.mockRestore();
    });

    it("does not double-initialize on repeated calls", async () => {
      await mod.initAnalytics(enabledConfig);
      await mod.initAnalytics(enabledConfig);
      expect(mockInit).toHaveBeenCalledOnce();
    });
  });

  describe("track", () => {
    it("forwards only allow-listed primitive properties for a known event", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("tool_opened", { tool_id: "resize", category: "image", secret: "leak" });
      // Allow-listed keys pass through; anything else is dropped at the boundary.
      expect(mockCapture).toHaveBeenCalledWith("tool_opened", {
        tool_id: "resize",
        category: "image",
      });
    });

    it("sends an empty property bag when none are provided", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("tool_opened");
      expect(mockCapture).toHaveBeenCalledWith("tool_opened", {});
    });

    it("forwards the tool_run_degraded dimensions (#750)", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("tool_run_degraded", {
        tool_id: "trim-video",
        is_batch: false,
        trigger: "socket",
        had_evidence: true,
        message: "leak",
      });
      expect(mockCapture).toHaveBeenCalledWith("tool_run_degraded", {
        tool_id: "trim-video",
        is_batch: false,
        trigger: "socket",
        had_evidence: true,
      });
    });

    it("forwards the batch_processed reason and total_bytes (#1161)", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("batch_processed", {
        tool_id: "resize",
        file_count: 40,
        status: "failed",
        reason: "http-503",
        total_bytes: 123_456,
        filenames: "leak",
      });
      expect(mockCapture).toHaveBeenCalledWith("batch_processed", {
        tool_id: "resize",
        file_count: 40,
        status: "failed",
        reason: "http-503",
        total_bytes: 123_456,
      });
    });

    // The export dialog reports how each attempt ended; without these keys on the
    // allowlist every export would arrive with output_format alone (#2174).
    it("forwards the editor_exported status and reason (#2174)", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("editor_exported", {
        output_format: "avif",
        status: "failed",
        reason: "server-convert",
        width: 4000,
      });
      expect(mockCapture).toHaveBeenCalledWith("editor_exported", {
        output_format: "avif",
        status: "failed",
        reason: "server-convert",
      });
    });

    it("drops all properties for an unknown event", async () => {
      await mod.initAnalytics(enabledConfig);
      mod.track("not_allow_listed", { tool_id: "resize" });
      expect(mockCapture).toHaveBeenCalledWith("not_allow_listed", {});
    });

    it("does not throw before initialization", () => {
      expect(() => mod.track("pre_init_event")).not.toThrow();
    });

    it("buffers events fired before init and flushes them once analytics starts", async () => {
      mod.track("tool_opened", { tool_id: "resize", filename: "secret.png" });
      expect(mockCapture).not.toHaveBeenCalled();

      await mod.initAnalytics(enabledConfig);

      expect(mockCapture).toHaveBeenCalledWith("tool_opened", { tool_id: "resize" });
    });

    it("drops buffered events when the instance turns out to be disabled", async () => {
      mod.track("tool_opened", { tool_id: "resize" });
      await mod.initAnalytics(disabledConfig);

      expect(mockCapture).not.toHaveBeenCalled();
      mod.track("tool_opened", { tool_id: "crop" });
      expect(mockCapture).not.toHaveBeenCalled();
    });

    it("drops buffered events when the tab opts out before the SDK starts", async () => {
      mod.track("tool_opened", { tool_id: "resize" });
      mod.optOut();
      await mod.initAnalytics(enabledConfig);

      expect(mockCapture).not.toHaveBeenCalled();
    });

    it("buffers events while a re-enable refetches the config", async () => {
      await mod.initAnalytics(disabledConfig);
      mod.optIn();
      mod.track("tool_opened", { tool_id: "resize" });

      await mod.applyInstanceAnalytics(enabledConfig);

      expect(mockCapture).toHaveBeenCalledWith("tool_opened", { tool_id: "resize" });
    });

    it("drops buffered events on a Sentry-only bake with no PostHog key", async () => {
      const sentryOnly = { ...enabledConfig, posthogApiKey: "" };
      mod.track("tool_opened", { tool_id: "resize" });
      await mod.initAnalytics(sentryOnly);
      mod.track("tool_opened", { tool_id: "crop" });

      expect(mockCapture).not.toHaveBeenCalled();
    });

    it("swallows exceptions from posthog.capture", async () => {
      await mod.initAnalytics(enabledConfig);
      mockCapture.mockImplementationOnce(() => {
        throw new Error("capture boom");
      });
      expect(() => mod.track("should_not_throw")).not.toThrow();
    });

    it("is silent when config was disabled", async () => {
      await mod.initAnalytics(disabledConfig);
      mod.track("blocked_event");
      expect(mockCapture).not.toHaveBeenCalled();
    });
  });

  describe("getDistinctId", () => {
    it("returns null before initialization", () => {
      expect(mod.getDistinctId()).toBeNull();
    });

    it("returns distinct ID after initialization", async () => {
      await mod.initAnalytics(enabledConfig);
      expect(mod.getDistinctId()).toBe("test-distinct-id");
    });
  });

  describe("opt-in capturing", () => {
    // opt_in_capturing() clears a stale persisted opt-out flag, but posthog-js
    // emits a noisy $opt_in event on every call by default. We fire it once per
    // page load, so it must suppress that event (captureEventName: false).
    it("suppresses the $opt_in event when clearing a stale opt-out on init", async () => {
      await mod.initAnalytics(enabledConfig);
      expect(mockOptInCapturing).toHaveBeenCalledWith({ captureEventName: false });
    });

    it("suppresses the $opt_in event when resuming capture via optIn()", async () => {
      await mod.initAnalytics(enabledConfig);
      mockOptInCapturing.mockClear();
      mod.optIn();
      expect(mockOptInCapturing).toHaveBeenCalledWith({ captureEventName: false });
    });
  });

  describe("Sentry beforeSend callback", () => {
    async function getBeforeSend() {
      mockSentryInit.mockClear();
      await mod.initAnalytics(enabledConfig);
      const sentryCall = mockSentryInit.mock.calls.find((call) => call[0]?.beforeSend);
      return sentryCall ? sentryCall[0].beforeSend : null;
    }

    it("strips identity and free-text channels from exception events", async () => {
      const beforeSend = await getBeforeSend();
      if (!beforeSend) return;

      const event = {
        user: { email: "test@example.com", username: "user1", id: "42" },
        message: "boom at /tmp/workspace/image.jpg",
        request: { url: "https://app/secret" },
        breadcrumbs: [{ message: "/Users/test/file.png" }],
        exception: {
          values: [
            {
              type: "TypeError",
              value: "Failed to load /tmp/workspace/image.jpg",
              stacktrace: {
                frames: [
                  {
                    filename: "/Users/test/project/file.png",
                    abs_path: "/home/user/data/files/photo.jpeg",
                  },
                ],
              },
            },
          ],
        },
      };

      const result = beforeSend(event);
      // Identity and free-text channels are removed wholesale.
      expect(result.user).toBeUndefined();
      expect(result.message).toBeUndefined();
      expect(result.request).toBeUndefined();
      // Breadcrumbs are kept for debugging but sanitized (paths/urls redacted).
      expect(result.breadcrumbs).toEqual([{ message: "<path>" }]);
      // The exception message is replaced by its type so no free text leaves.
      expect(result.exception.values[0].value).toBe("TypeError");
      // Filesystem paths collapse to the basename (directory and any username
      // stripped); abs_path is scrubbed the same way rather than dropped.
      expect(result.exception.values[0].stacktrace.frames[0].filename).toBe("file.png");
      expect(result.exception.values[0].stacktrace.frames[0].abs_path).toBe("photo.jpeg");
    });

    it("handles event without user or exception fields", async () => {
      const beforeSend = await getBeforeSend();
      if (!beforeSend) return;

      const result = beforeSend({});
      expect(result).toBeDefined();
    });

    it("replaces the exception message with its type when there is no stacktrace", async () => {
      const beforeSend = await getBeforeSend();
      if (!beforeSend) return;

      const event = {
        exception: { values: [{ type: "RangeError", value: "plain error at /tmp/x.png" }] },
      };
      const result = beforeSend(event);
      expect(result).toBeDefined();
      expect(result.exception.values[0].value).toBe("RangeError");
    });
  });
});

describe("privacy invariants (#1022)", () => {
  it("pins heatmap, dead-click and performance capture so project toggles cannot re-enable them", async () => {
    await mod.initAnalytics(enabledConfig);
    expect(mockInit).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        capture_heatmaps: false,
        capture_dead_clicks: false,
        capture_performance: { web_vitals: true, network_timing: false },
      }),
    );
  });

  it("sets exception, console-log, conversations and survey capture locally so project remote config cannot enable them (#2285)", async () => {
    await mod.initAnalytics(enabledConfig);
    expect(mockInit).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        capture_exceptions: false,
        logs: { captureConsoleLogs: false },
        disable_conversations: true,
        disable_product_tours: true,
        disable_surveys: true,
      }),
    );
  });

  it("stamps instance_id, app_version and deploy_mode on every event, the first pageview included", async () => {
    await mod.initAnalytics({ ...enabledConfig, deployMode: "desktop" });
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      properties: {
        $current_url: "https://x.test/login",
        deploy_mode: "caller-cannot-override",
      },
    });
    expect(result.properties.instance_id).toBe("inst-1");
    expect(result.properties.app_version).toBe(APP_VERSION);
    expect(result.properties.deploy_mode).toBe("desktop");
  });

  it("clears a caller-supplied deploy_mode when the instance config has none", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      event: "tool_opened",
      properties: { tool_id: "resize", deploy_mode: "spoofed" },
    });
    expect(result.properties).not.toHaveProperty("deploy_mode");
  });

  it("drops SDK extension events but keeps $pageview, $pageleave and $web_vitals", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } | null },
    ];
    for (const event of [
      "$conversations_loaded",
      "$exception",
      "$autocapture",
      "$dead_click",
      "$rageclick",
      "$opt_in",
      "$identify",
      "$set",
    ]) {
      expect(options.before_send({ event, properties: {} }), event).toBeNull();
    }
    for (const event of ["$pageview", "$pageleave", "$web_vitals", "tool_opened"]) {
      expect(options.before_send({ event, properties: {} }), event).not.toBeNull();
    }
  });

  it("strips nested web-vitals navigation URLs and identifies $set copies", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      {
        before_send: (e: unknown) => {
          properties: Record<string, unknown>;
          $set_once?: Record<string, unknown>;
        };
      },
    ];
    const result = options.before_send({
      properties: {
        $web_vitals_LCP_event: {
          $current_url: "https://x.test/a?q=1",
          navigationURL: "https://x.test/a?section=image#top",
          attribution: { url: "https://x.test/poster.webp?v=5#frag" },
        },
        $set: {
          $current_url: "https://x.test/b?utm_source=newsletter",
          utm_source: "newsletter",
        },
        $set_once: { $initial_referrer: "https://ref.test/?gclid=abc" },
      },
      $set_once: { $initial_current_url: "https://x.test/c?gclid=abc", oppref: "x" },
    });
    expect(
      (result.properties.$web_vitals_LCP_event as { navigationURL: string }).navigationURL,
    ).toBe("https://x.test/a");
    expect(
      (result.properties.$web_vitals_LCP_event as { attribution: { url: string } }).attribution.url,
    ).toBe("https://x.test/poster.webp");
    expect(result.properties.$set).toEqual({ $current_url: "https://x.test/b" });
    expect(result.properties.$set_once).toEqual({ $initial_referrer: "https://ref.test/" });
    expect(result.$set_once).toEqual({
      $initial_current_url: "https://x.test/c",
    });
  });

  describe("log egress gate (#4145)", () => {
    // Remote config can switch the SDK's logs extension on, and its queued
    // records can flush after an opt-out. Both leave through _send_request,
    // so that is where console-log egress is closed.
    async function initWithSendSpy() {
      const rawSend = vi.fn();
      mockInit.mockReturnValueOnce({
        capture: mockCapture,
        startSessionRecording: vi.fn(),
        opt_in_capturing: mockOptInCapturing,
        opt_out_capturing: vi.fn(),
        has_opted_out_capturing: vi.fn(() => false),
        reset: vi.fn(),
        register: vi.fn(),
        get_distinct_id: vi.fn(() => "test-distinct-id"),
        persistence: { disabled: false },
        _send_request: rawSend,
      } as never);
      await mod.initAnalytics(enabledConfig);
      const instance = mockInit.mock.results[0]?.value as {
        _send_request: (o: {
          batchKey?: string;
          url: string;
          fireCallbackOnDrop?: boolean;
          callback?: (r: { statusCode: number }) => void;
        }) => void;
      };
      return { rawSend, send: instance._send_request };
    }

    it("never sends a logs batch, even while analytics is on", async () => {
      const { rawSend, send } = await initWithSendSpy();
      send({ url: "https://ph.test/i/v1/logs?token=phc_test", batchKey: "logs" });
      expect(rawSend).not.toHaveBeenCalled();
    });

    it("answers a dropped logs batch with a 4xx so the SDK discards it instead of retrying", async () => {
      const { rawSend, send } = await initWithSendSpy();
      const callback = vi.fn();
      send({
        url: "https://ph.test/i/v1/logs?token=phc_test",
        batchKey: "logs",
        fireCallbackOnDrop: true,
        callback,
      });
      expect(rawSend).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith({ statusCode: 400 });
    });

    it("answers a request dropped after an opt-out too, when the SDK asked for an answer", async () => {
      const { rawSend, send } = await initWithSendSpy();
      mod.optOut();
      const callback = vi.fn();
      send({ url: "https://ph.test/e/", fireCallbackOnDrop: true, callback });
      expect(rawSend).not.toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith({ statusCode: 400 });
    });

    it("still sends ordinary events while analytics is on", async () => {
      const { rawSend, send } = await initWithSendSpy();
      send({ url: "https://ph.test/e/", batchKey: "events" });
      send({ url: "https://ph.test/e/" });
      expect(rawSend).toHaveBeenCalledTimes(2);
    });

    it("sends nothing after an opt-out", async () => {
      const { rawSend, send } = await initWithSendSpy();
      mod.optOut();
      send({ url: "https://ph.test/e/", batchKey: "events" });
      send({ url: "https://ph.test/i/v1/logs?token=phc_test", batchKey: "logs" });
      expect(rawSend).not.toHaveBeenCalled();
    });
  });

  it("strips query and fragment from the nested $web_vitals_*_event $current_url", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      properties: {
        $current_url: "https://x.test/login?token=abc#frag",
        $web_vitals_LCP_event: {
          $current_url: "https://x.test/login?token=abc#frag",
          name: "LCP",
        },
      },
    });
    expect(result.properties.$current_url).toBe("https://x.test/login");
    expect((result.properties.$web_vitals_LCP_event as { $current_url: string }).$current_url).toBe(
      "https://x.test/login",
    );
  });

  it("strips every $web_vitals event's nested url and tolerates malformed entries", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      properties: {
        $web_vitals_LCP_event: { $current_url: "https://x.test/a?q=1" },
        $web_vitals_CLS_event: { $current_url: "https://x.test/b#f" },
        $web_vitals_FCP_event: null,
        $web_vitals_INP_event: "not-an-object",
      },
    });
    expect((result.properties.$web_vitals_LCP_event as { $current_url: string }).$current_url).toBe(
      "https://x.test/a",
    );
    expect((result.properties.$web_vitals_CLS_event as { $current_url: string }).$current_url).toBe(
      "https://x.test/b",
    );
  });

  it("removes campaign parameters that posthog-js lifts into top-level and session/initial props (#1124)", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      properties: {
        tool_id: "pdf-to-word",
        utm_source: "chatgpt.com",
        utm_medium: null,
        gclid: "abc",
        $session_entry_utm_source: "chatgpt.com",
        $session_entry_gclid: "abc",
        $initial_utm_campaign: "spring",
        $initial_fbclid: "xyz",
      },
    });
    expect(result.properties.tool_id).toBe("pdf-to-word");
    for (const key of [
      "utm_source",
      "utm_medium",
      "gclid",
      "$session_entry_utm_source",
      "$session_entry_gclid",
      "$initial_utm_campaign",
      "$initial_fbclid",
    ]) {
      expect(result.properties).not.toHaveProperty(key);
    }
  });

  it("strips query and fragment from the session-entry and initial URL/referrer properties (#1124)", async () => {
    await mod.initAnalytics(enabledConfig);
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({
      properties: {
        $session_entry_url: "https://x.test/pdf?token=abc#frag",
        $session_entry_referrer: "https://ref.test/page?q=secret",
        $initial_current_url: "https://x.test/a?b=1",
        $initial_referrer: "https://ref.test/c?d=2",
      },
    });
    expect(result.properties.$session_entry_url).toBe("https://x.test/pdf");
    expect(result.properties.$session_entry_referrer).toBe("https://ref.test/page");
    expect(result.properties.$initial_current_url).toBe("https://x.test/a");
    expect(result.properties.$initial_referrer).toBe("https://ref.test/c");
  });

  // Without the proxy the browser posts to PostHog itself, so the connection IP
  // is the visitor's. A non-empty $ip stops PostHog falling back to it (#4583).
  it("pins $ip to the placeholder when the browser talks to PostHog directly (#4583)", async () => {
    await mod.initAnalytics({ ...enabledConfig, posthogProxyPath: "" });
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({ event: "tool_opened", properties: { tool_id: "resize" } });
    expect(result.properties.$ip).toBe("0.0.0.0");
  });

  // Through /ingest PostHog only sees the instance's IP, which the project
  // discards after GeoIP, so events keep their instance-level location.
  it("leaves $ip unset when events go through the instance's /ingest proxy (#4583)", async () => {
    await mod.initAnalytics({ ...enabledConfig, posthogProxyPath: "/ingest" });
    const [, options] = mockInit.mock.calls[0] as unknown as [
      string,
      { before_send: (e: unknown) => { properties: Record<string, unknown> } },
    ];
    const result = options.before_send({ event: "tool_opened", properties: { tool_id: "resize" } });
    expect(result.properties).not.toHaveProperty("$ip");
  });
});
