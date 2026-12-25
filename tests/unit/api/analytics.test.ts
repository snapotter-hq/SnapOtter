import { APP_VERSION } from "@snapotter/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const bakedConfig = vi.hoisted(() => ({
  enabled: false,
  posthogApiKey: "",
  posthogHost: "",
  sentryDsn: "",
  sentryDsnWeb: "",
  posthogSampleRate: 1.0,
}));

const mockCapture = vi.hoisted(() => vi.fn());
const mockShutdown = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const MockPostHog = vi.hoisted(() =>
  vi.fn().mockImplementation(function MockPostHog() {
    return {
      capture: mockCapture,
      shutdown: mockShutdown,
    };
  }),
);

const mockLogWarn = vi.hoisted(() => vi.fn());

const mockSentryCapture = vi.hoisted(() => vi.fn());
const mockSentryClose = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockSentryInit = vi.hoisted(() => vi.fn());
// The captureException shim routes through reportError, which captures
// inside Sentry.withScope; the mock must invoke the callback.
const mockSentryWithScope = vi.hoisted(() =>
  vi.fn((cb: (scope: unknown) => unknown) =>
    cb({ setTag: () => {}, setLevel: () => {}, setFingerprint: () => {} }),
  ),
);

vi.mock("@snapotter/shared", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return {
    ...actual,
    ANALYTICS_BAKED: bakedConfig,
  };
});

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(instanceRows),
      }),
    }),
  },
  pool: {},
  closeDb: async () => {},
  schema: {
    settings: { key: "key" },
  },
}));

const instanceRows = vi.hoisted(() => [] as Array<{ value: string }>);

vi.mock("drizzle-orm", () => ({
  eq: () => "mocked-eq",
}));

vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: { warn: mockLogWarn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../../apps/api/src/lib/deploy-mode.js", () => ({
  deployMode: () => "embedded",
}));

vi.mock("posthog-node", () => ({
  PostHog: MockPostHog,
}));

vi.mock("@sentry/node", () => ({
  init: mockSentryInit,
  captureException: mockSentryCapture,
  close: mockSentryClose,
  withScope: mockSentryWithScope,
}));

type AnalyticsModule = typeof import("../../../apps/api/src/lib/analytics.js");
let mod: AnalyticsModule;

beforeEach(async () => {
  instanceRows.length = 0;
  bakedConfig.enabled = false;
  bakedConfig.posthogApiKey = "";
  bakedConfig.posthogHost = "";
  bakedConfig.sentryDsn = "";
  bakedConfig.sentryDsnWeb = "";
  bakedConfig.posthogSampleRate = 1.0;

  mockCapture.mockClear();
  mockShutdown.mockClear();
  MockPostHog.mockClear();
  mockSentryCapture.mockClear();
  mockSentryClose.mockClear();
  mockSentryInit.mockClear();
  mockSentryWithScope.mockClear();
  mockLogWarn.mockClear();

  vi.resetModules();
  mod = await import("../../../apps/api/src/lib/analytics.js");
});

describe("initAnalytics", () => {
  it("does nothing when ANALYTICS_BAKED.enabled is false", async () => {
    bakedConfig.enabled = false;
    await expect(mod.initAnalytics()).resolves.toBeUndefined();
    expect(MockPostHog).not.toHaveBeenCalled();
  });

  it("does nothing when enabled is true but posthogApiKey is empty", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "";
    await expect(mod.initAnalytics()).resolves.toBeUndefined();
    expect(MockPostHog).not.toHaveBeenCalled();
  });

  it("initializes posthog when enabled with API key", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogHost = "https://test.posthog.com";
    await mod.initAnalytics();

    expect(MockPostHog).toHaveBeenCalledWith("phc_test_key", {
      host: "https://test.posthog.com",
      flushAt: 20,
      flushInterval: 30000,
    });
  });

  it("says so in the log when PostHog fails to start, and still doesn't throw (#2221)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    const failure = new Error("posthog constructor blew up");
    MockPostHog.mockImplementationOnce(function FailingPostHog() {
      throw failure;
    });

    await expect(mod.initAnalytics()).resolves.toBeUndefined();

    expect(mockLogWarn).toHaveBeenCalledOnce();
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      expect.stringContaining("PostHog"),
    );
    // No client, so feedback is declined rather than silently dropped (#2198).
    expect(mod.hasFeedbackSink()).toBe(false);
  });

  it("logs nothing when PostHog starts", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    expect(mockLogWarn).not.toHaveBeenCalled();
  });

  it("does not initialize sentry (moved to preload)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.sentryDsn = "https://test@sentry.io/123";
    await mod.initAnalytics();
    expect(mockSentryInit).not.toHaveBeenCalled();
  });
});

describe("captureException", () => {
  it("does nothing when sentryModule is null", async () => {
    await expect(mod.captureException(new Error("test"))).resolves.toBeUndefined();
  });

  it("captures when sentry is initialized", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.sentryDsn = "https://test@sentry.io/123";
    await mod.initAnalytics();

    const err = new Error("test error");
    await mod.captureException(err);
    expect(mockSentryCapture).toHaveBeenCalledWith(err);
  });
});

describe("shutdownAnalytics", () => {
  it("resolves without error when no clients initialized", async () => {
    await expect(mod.shutdownAnalytics()).resolves.toBeUndefined();
  });

  it("shuts down posthog with a bounded timeout when initialized (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();
    await mod.shutdownAnalytics();
    expect(mockShutdown).toHaveBeenCalledTimes(1);
    expect(mod.ANALYTICS_SHUTDOWN_TIMEOUT_MS).toBe(2_000);
    expect(mockShutdown).toHaveBeenCalledWith(mod.ANALYTICS_SHUTDOWN_TIMEOUT_MS);
    expect(mod.__getClientForTests()).toBeNull();
    expect(mod.hasFeedbackSink()).toBe(false);
  });

  it("does not close sentry (moved to preload)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.sentryDsn = "https://test@sentry.io/123";
    await mod.initAnalytics();
    await mod.shutdownAnalytics();
    expect(mockSentryClose).not.toHaveBeenCalled();
  });

  it("clears the client and warns instead of throwing when posthog.shutdown rejects (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    const failure = new Error("posthog shutdown rejected");
    mockShutdown.mockRejectedValueOnce(failure);

    await expect(mod.shutdownAnalytics()).resolves.toBeUndefined();
    expect(mod.__getClientForTests()).toBeNull();
    expect(mod.hasFeedbackSink()).toBe(false);
    expect(mockLogWarn).toHaveBeenCalledOnce();
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      expect.stringContaining("PostHog"),
    );

    // Calling shutdown again after a failed shutdown is a no-op.
    await expect(mod.shutdownAnalytics()).resolves.toBeUndefined();
    expect(mockShutdown).toHaveBeenCalledTimes(1);
  });

  it("clears the client and warns instead of throwing when posthog.shutdown throws synchronously (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    const failure = new Error("posthog shutdown threw synchronously");
    mockShutdown.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(mod.shutdownAnalytics()).resolves.toBeUndefined();
    expect(mod.__getClientForTests()).toBeNull();
    expect(mod.hasFeedbackSink()).toBe(false);
    expect(mockLogWarn).toHaveBeenCalledOnce();
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      expect.stringContaining("PostHog"),
    );
  });

  it("deduplicates concurrent shutdownAnalytics calls and drops the client before awaiting (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    let resolveShutdown!: () => void;
    mockShutdown.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveShutdown = resolve;
        }),
    );

    let firstSettled = false;
    let secondSettled = false;
    const first = mod.shutdownAnalytics().then(() => {
      firstSettled = true;
    });
    // Client is cleared immediately so no new events or feedback target a closing client.
    expect(mod.__getClientForTests()).toBeNull();
    expect(mod.hasFeedbackSink()).toBe(false);
    await mod.trackEvent("tool_used", { tool_id: "resize" });
    expect(mockCapture).not.toHaveBeenCalled();

    const second = mod.shutdownAnalytics().then(() => {
      secondSettled = true;
    });

    await Promise.resolve();
    expect(mockShutdown).toHaveBeenCalledTimes(1);
    expect(firstSettled).toBe(false);
    expect(secondSettled).toBe(false);

    resolveShutdown();
    await Promise.all([first, second]);
    expect(firstSettled).toBe(true);
    expect(secondSettled).toBe(true);
    expect(mockShutdown).toHaveBeenCalledTimes(1);
  });

  it("resolves all concurrent shutdownAnalytics callers cleanly if posthog.shutdown rejects (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    const failure = new Error("shutdown timed out");
    let rejectShutdown!: (err: Error) => void;
    mockShutdown.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectShutdown = reject;
        }),
    );

    const first = mod.shutdownAnalytics();
    const second = mod.shutdownAnalytics();
    rejectShutdown(failure);

    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(mockShutdown).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.objectContaining({ err: failure }),
      expect.stringContaining("PostHog"),
    );
    expect(mod.__getClientForTests()).toBeNull();
  });

  it("does not clobber a newly initialized client when an earlier shutdown finishes (#6743)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    let resolveFirstShutdown!: () => void;
    mockShutdown.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirstShutdown = resolve;
        }),
    );

    const firstShutdown = mod.shutdownAnalytics();
    await mod.initAnalytics();
    const secondClient = mod.__getClientForTests();
    expect(secondClient).not.toBeNull();

    resolveFirstShutdown();
    await firstShutdown;
    expect(mod.__getClientForTests()).toBe(secondClient);

    await mod.shutdownAnalytics();
    expect(mockShutdown).toHaveBeenCalledTimes(2);
    expect(mod.__getClientForTests()).toBeNull();
  });
});

describe("trackEvent", () => {
  it("does nothing when posthogClient is null", async () => {
    await expect(mod.trackEvent("test_event", { key: "value" })).resolves.toBeUndefined();
  });

  it("does nothing when ANALYTICS_BAKED.enabled is false", async () => {
    bakedConfig.enabled = false;
    await expect(mod.trackEvent("test_event", { key: "value" })).resolves.toBeUndefined();
  });

  it("does nothing when posthogSampleRate is 0", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 0;
    await mod.initAnalytics();

    await mod.trackEvent("test_event", { key: "value" });
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("captures despite sampleRate 0 when ignoreSampleRate is set (once-per-boot census)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 0;
    await mod.initAnalytics();

    await mod.trackEvent("instance_started", { arch: "arm64" }, "did-boot", {
      ignoreSampleRate: true,
    });
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "did-boot",
      event: "instance_started",
      properties: {
        arch: "arm64",
        app_version: APP_VERSION,
        deploy_mode: "embedded",
        $ip: "0.0.0.0",
      },
    });
  });

  it("captures event with only allow-listed properties when enabled", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 1.0;
    await mod.initAnalytics();

    await mod.trackEvent("tool_used", {
      tool_id: "resize",
      status: "completed",
      error_message: "secret detail",
    });
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "unknown",
      event: "tool_used",
      // error_message is free-text and never allow-listed.
      properties: {
        tool_id: "resize",
        status: "completed",
        app_version: APP_VERSION,
        deploy_mode: "embedded",
        $ip: "0.0.0.0",
      },
    });
  });

  // #4215: failures could not be split by release because server events
  // carried no version.
  it.each([
    ["tool_used", { tool_id: "resize", status: "failed" }],
    ["pipeline_executed", { step_count: 2, status: "completed" }],
    ["ai_bundle_action", { bundle_id: "ocr", action: "installed" }],
    ["instance_started", { arch: "arm64" }],
    ["auth_login", { method: "local" }],
  ])("stamps app_version on %s", async (event, props) => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.trackEvent(event, props, "did-1", { ignoreSampleRate: true });
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture.mock.calls[0][0].properties.app_version).toBe(APP_VERSION);
  });

  it("stamps instance_id as a property even when a browser distinctId is supplied", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    instanceRows.push({ value: "inst-123" });
    await mod.initAnalytics();

    await mod.trackEvent("tool_used", { tool_id: "resize" }, "browser-456");
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "browser-456",
      event: "tool_used",
      properties: {
        tool_id: "resize",
        app_version: APP_VERSION,
        deploy_mode: "embedded",
        instance_id: "inst-123",
        $ip: "0.0.0.0",
      },
    });
  });

  it("does not let a caller override app_version", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.trackEvent("tool_used", { tool_id: "resize", app_version: "9.9.9" });
    expect(mockCapture.mock.calls[0][0].properties.app_version).toBe(APP_VERSION);
  });

  it.each([
    "tool_used",
    "pipeline_executed",
    "ai_bundle_action",
    "auth_login",
    "totally_new_event",
  ])("stamps deploy_mode on %s and ignores a caller value", async (event) => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.trackEvent(event, { deploy_mode: "native", tool_id: "resize" }, "did-1", {
      ignoreSampleRate: true,
    });
    expect(mockCapture.mock.calls[0][0].properties.deploy_mode).toBe("embedded");
  });

  it("sends nothing, version included, once analytics is switched off", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();
    bakedConfig.enabled = false;

    await mod.trackEvent("tool_used", { tool_id: "resize" });
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it("adds only deploy_mode and the IP placeholder to an event that is not allow-listed", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.trackEvent("totally_new_event", { x: 1 });
    expect(mockCapture.mock.calls[0][0].properties).toEqual({
      deploy_mode: "embedded",
      $ip: "0.0.0.0",
    });
  });

  it("pins $ip to the placeholder so PostHog never stores the instance's IP (#4583)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 1.0;
    await mod.initAnalytics();

    // A caller-supplied $ip is not allow-listed, so it can't replace the placeholder.
    await mod.trackEvent("tool_used", { tool_id: "resize", $ip: "203.0.113.7" });
    const properties = mockCapture.mock.calls.at(-1)?.[0].properties;
    expect(properties.$ip).toBe("0.0.0.0");
  });

  it("uses provided distinctId when given", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 1.0;
    await mod.initAnalytics();

    await mod.trackEvent("tool_used", { tool: "crop" }, "custom-id-123");
    expect(mockCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: "custom-id-123",
      }),
    );
  });

  it("does not throw when capture throws internally", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    bakedConfig.posthogSampleRate = 1.0;
    await mod.initAnalytics();

    mockCapture.mockImplementationOnce(() => {
      throw new Error("capture failed");
    });

    await expect(mod.trackEvent("test_event", { key: "value" })).resolves.toBeUndefined();
  });
});

describe("hasFeedbackSink (#2198)", () => {
  it("is false before analytics starts", () => {
    expect(mod.hasFeedbackSink()).toBe(false);
  });

  it("is false on a Sentry-only bake: enabled, but no PostHog key", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "";
    bakedConfig.sentryDsn = "https://test@sentry.io/123";
    await mod.initAnalytics();

    expect(mod.hasFeedbackSink()).toBe(false);
  });

  it("is true once a PostHog client exists", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    expect(mod.hasFeedbackSink()).toBe(true);
  });

  it("is false again after analytics shuts down", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();
    await mod.shutdownAnalytics();

    expect(mod.hasFeedbackSink()).toBe(false);
  });
});

describe("captureFeedback", () => {
  it("captures feedback_submitted with explicit feedback properties", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.captureFeedback(
      {
        source: "admin_installer",
        survey_id: "admin-install-v1",
        prompt_variant: "settings-card-v1",
        sentiment: "issue",
        feedback_type: "bug",
        message: "Docs need a complete S3 example.",
        contact_ok: true,
        contact_email: "admin@example.com",
        contact_name: "Pat",
        company: "Example Co",
        install_method: "docker_compose",
        usage_type: "team_internal",
        friction_area: "environment_variables",
        important_areas: ["pdf_docs", "batch_workflows"],
        error_category: "processing_error",
      },
      "distinct-feedback",
    );

    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "distinct-feedback",
      event: "feedback_submitted",
      properties: expect.objectContaining({
        feedback_version: 1,
        source: "admin_installer",
        survey_id: "admin-install-v1",
        prompt_variant: "settings-card-v1",
        contact_ok: true,
        contact_email: "admin@example.com",
        install_method: "docker_compose",
        usage_type: "team_internal",
        friction_area: "environment_variables",
        important_areas: ["pdf_docs", "batch_workflows"],
        error_category: "processing_error",
      }),
    });
  });

  it("pins $ip to the placeholder on feedback, which can carry a consented email (#4583)", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    instanceRows.push({ value: "inst-feedback" });
    await mod.initAnalytics();

    await mod.captureFeedback({
      source: "global",
      contact_ok: true,
      contact_email: "admin@example.com",
      message: "A message",
    });

    const properties = mockCapture.mock.calls.at(-1)?.[0].properties;
    expect(properties.$ip).toBe("0.0.0.0");
    expect(properties.instance_id).toBe("inst-feedback");
    expect(properties.deploy_mode).toBe("embedded");
  });

  it("routes an onboarding survey to its own event, not feedback_submitted", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.captureFeedback(
      {
        source: "onboarding",
        survey_id: "onboarding-usage-v1",
        contact_ok: false,
        usage_type: "personal",
        prior_tool: "command_line",
        selfhost_motivation: "privacy_control",
        discovery_source: "github",
      },
      "distinct-onboarding",
    );

    expect(mockCapture).toHaveBeenCalledWith(
      expect.objectContaining({
        distinctId: "distinct-onboarding",
        event: "onboarding_survey_submitted",
        properties: expect.objectContaining({
          usage_type: "personal",
          prior_tool: "command_line",
          selfhost_motivation: "privacy_control",
          discovery_source: "github",
        }),
      }),
    );
  });

  it("keeps genuine feedback sources on the feedback_submitted event", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.captureFeedback({ source: "global", contact_ok: false, message: "A message" });

    expect(mockCapture).toHaveBeenCalledWith(
      expect.objectContaining({ event: "feedback_submitted" }),
    );
  });

  it("drops an empty important_areas array instead of forwarding it", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.captureFeedback(
      {
        source: "onboarding",
        survey_id: "onboarding-usage-v1",
        prompt_variant: "onboarding-overlay-v1",
        contact_ok: false,
        usage_type: "personal",
        important_areas: [],
      },
      "distinct-empty-areas",
    );

    const properties = mockCapture.mock.calls.at(-1)?.[0].properties;
    expect(properties).not.toHaveProperty("important_areas");
  });

  it("forwards search_query for a search_miss request", async () => {
    bakedConfig.enabled = true;
    bakedConfig.posthogApiKey = "phc_test_key";
    await mod.initAnalytics();

    await mod.captureFeedback(
      {
        source: "search_miss",
        survey_id: "search-miss-v1",
        prompt_variant: "search-empty-v1",
        feedback_type: "feature_request",
        search_query: "convert to dicom",
        contact_ok: false,
      },
      "distinct-search-miss",
    );

    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: "distinct-search-miss",
      event: "feedback_submitted",
      properties: expect.objectContaining({
        source: "search_miss",
        survey_id: "search-miss-v1",
        prompt_variant: "search-empty-v1",
        feedback_type: "feature_request",
        search_query: "convert to dicom",
      }),
    });
  });

  it("does nothing when analytics is disabled", async () => {
    bakedConfig.enabled = false;

    await mod.captureFeedback({
      source: "global",
      contact_ok: false,
      message: "A message",
    });

    expect(mockCapture).not.toHaveBeenCalled();
  });
});
