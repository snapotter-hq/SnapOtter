import {
  type AiBundlePromptedProperties,
  type AiBundleRequestedProperties,
  type AnalyticsConfig,
  APP_VERSION,
  type AutomationPromptProperties,
  type BatchProcessedProperties,
  type EditorExportedProperties,
  type EditorToolUsedProperties,
  type FeedbackPromptDismissedProperties,
  type FeedbackPromptShownProperties,
  type FileAddedProperties,
  type HomeFileDroppedProperties,
  type HomeToolSuggestionClickedProperties,
  httpStatusTag,
  isSafeMessageError,
  type PipelineSavedProperties,
  type PipelineStepAddedProperties,
  type PipelineTemplateSelectedProperties,
  POSTHOG_IP_PLACEHOLDER,
  type ResultDownloadedProperties,
  type ResultSavedProperties,
  resolvePostHogClientHosts,
  SafeError,
  type SearchProperties,
  type StarterJobClickedProperties,
  type ToolClientErrorProperties,
  type ToolOpenedProperties,
  type ToolRunDegradedProperties,
  type ToolStartedProperties,
  type ToolSuggestionClickedProperties,
} from "@snapotter/shared";
import { appUrl } from "./app-url";
import { discardEarlyErrors, flushEarlyErrors } from "./early-errors";

type PostHogInstance = import("posthog-js").PostHog;

let posthog: PostHogInstance | null = null;
let initialized = false;
let enabled = false; // live runtime flag; gates track() and ErrorBoundary capture
// The latest setting this tab was given. A start in flight rechecks it after
// every await, so an opt-out that lands mid-start wins (#2197).
let wanted = false;
let starting: Promise<void> | null = null;
// optOut() closes Sentry; the config is kept so a re-enable can restart it.
let sentryConfig: AnalyticsConfig | null = null;
let sentryRunning = false;
// posthog.init threw (as opposed to the chunk failing to load), reported to
// Sentry once per tab (#2217).
let posthogInitFailure: unknown = null;
let posthogInitReported = false;
// The instance has answered on or off at least once. Until then a missing
// client means "not known yet", not "opted out" (#2196).
let decided = false;
// Whether this tab might have a web Sentry DSN. Starts true because an off
// answer blanks the DSN and tells us nothing, and a Settings opt-in reaches
// optIn() before the enabled config with the real DSN does. An enabled answer
// with no DSN rules it out. Keeping this separate is what lets a re-enable
// buffer during the refetch instead of dropping telemetry (#4032).
let sentryPossible = true;
// Handled errors and tags recorded before Sentry is ready (#4032). Bounded so
// a page that never learns the setting cannot grow them without limit.
const MAX_PENDING_HANDLED_ERRORS = 25;
const pendingHandledErrors: Array<{ error: Error; tags?: Record<string, string> }> = [];
const pendingTags = new Map<string, string>();
// Client events fired before analytics is configured (or while posthog-js is
// starting) wait here and flush once the SDK is live. Cleared on opt-out or a
// disabled/PostHog-less instance so nothing from an opted-out tab is replayed.
const MAX_PENDING_EVENTS = 100;
const pendingEvents: Array<{ event: string; properties: Record<string, unknown> }> = [];
// Whether the current instance config has a PostHog key. A Sentry-only bake
// must not hold events for a sink that will never exist.
let hasPostHogKey = false;

function dropPendingEvents(): void {
  pendingEvents.length = 0;
}

function flushPendingEvents(): void {
  if (!enabled || !posthog || pendingEvents.length === 0) return;
  for (const { event, properties } of pendingEvents.splice(0)) {
    try {
      posthog.capture(event, properties);
    } catch {
      // never throw
    }
  }
}

// Each key list is pinned to the event's shared properties interface: the
// argument type rejects a key the interface does not declare and one it declares
// but this list omits, so the PII boundary cannot drift from the event shape in
// either direction (#2352). The lists stay literal, because a change here is a
// boundary change that deserves a reviewed line.
function allowedKeys<T>(keys: Record<keyof T, 1>): ReadonlySet<string> {
  return new Set(Object.keys(keys));
}

// Only these keys may leave the browser per event, and only as primitives.
const ALLOWED: Record<string, ReadonlySet<string>> = {
  tool_opened: allowedKeys<ToolOpenedProperties>({
    tool_id: 1,
    category: 1,
    modality: 1,
  }),
  file_added: allowedKeys<FileAddedProperties>({ tool_id: 1, file_count: 1 }),
  tool_started: allowedKeys<ToolStartedProperties>({
    tool_id: 1,
    is_batch: 1,
    file_count: 1,
  }),
  tool_client_error: allowedKeys<ToolClientErrorProperties>({
    error_name: 1,
    tool_id: 1,
    phase: 1,
  }),
  result_downloaded: allowedKeys<ResultDownloadedProperties>({ tool_id: 1 }),
  result_saved: allowedKeys<ResultSavedProperties>({ tool_id: 1 }),
  search: allowedKeys<SearchProperties>({ results_count: 1, clicked_tool_id: 1 }),
  ai_bundle_prompted: allowedKeys<AiBundlePromptedProperties>({ bundle_id: 1, tool_id: 1 }),
  ai_bundle_requested: allowedKeys<AiBundleRequestedProperties>({ bundle_id: 1, tool_id: 1 }),
  batch_processed: allowedKeys<BatchProcessedProperties>({
    tool_id: 1,
    file_count: 1,
    status: 1,
    reason: 1,
    total_bytes: 1,
    failed_count: 1,
  }),
  editor_opened: new Set<string>([]),
  editor_tool_used: allowedKeys<EditorToolUsedProperties>({ editor_tool: 1 }),
  editor_exported: allowedKeys<EditorExportedProperties>({
    output_format: 1,
    status: 1,
    reason: 1,
  }),
  pipeline_opened: new Set<string>([]),
  pipeline_step_added: allowedKeys<PipelineStepAddedProperties>({ tool_id: 1 }),
  pipeline_saved: allowedKeys<PipelineSavedProperties>({ step_count: 1 }),
  pipeline_template_selected: allowedKeys<PipelineTemplateSelectedProperties>({ template_id: 1 }),
  starter_job_clicked: allowedKeys<StarterJobClickedProperties>({ tool_id: 1 }),
  sponsor_clicked: new Set<string>([]),
  tool_suggestion_clicked: allowedKeys<ToolSuggestionClickedProperties>({
    source_tool_id: 1,
    target_tool_id: 1,
  }),
  home_file_dropped: allowedKeys<HomeFileDroppedProperties>({
    file_count: 1,
    input_format: 1,
    suggestion_count: 1,
  }),
  home_tool_suggestion_clicked: allowedKeys<HomeToolSuggestionClickedProperties>({
    tool_id: 1,
    intent: 1,
    file_count: 1,
  }),
  automation_prompt_shown: allowedKeys<AutomationPromptProperties>({ step_count: 1 }),
  automation_prompt_accepted: allowedKeys<AutomationPromptProperties>({ step_count: 1 }),
  feedback_prompt_shown: allowedKeys<FeedbackPromptShownProperties>({
    source: 1,
    survey_id: 1,
    prompt_variant: 1,
  }),
  feedback_prompt_dismissed: allowedKeys<FeedbackPromptDismissedProperties>({
    source: 1,
    survey_id: 1,
    prompt_variant: 1,
    dismiss_kind: 1,
  }),
  tool_run_degraded: allowedKeys<ToolRunDegradedProperties>({
    tool_id: 1,
    is_batch: 1,
    trigger: 1,
    had_evidence: 1,
  }),
};

// Read-only view for the drift test in tests/unit/web/. It keeps its own mirror
// and compares exactly, so a key added on either side fails even when no event
// emits it (#2352).
export const CLIENT_ANALYTICS_ALLOWLIST: Readonly<Record<string, ReadonlySet<string>>> = ALLOWED;

function sanitize(event: string, properties?: Record<string, unknown>): Record<string, unknown> {
  const allow = ALLOWED[event];
  if (!allow || !properties) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(properties)) {
    const t = typeof v;
    if (allow.has(k) && (t === "string" || t === "number" || t === "boolean")) out[k] = v;
  }
  return out;
}

// posthog-js reads these from the page URL and attaches them to every event as
// top-level properties, and as $session_entry_* / $initial_* copies. The list
// mirrors its CAMPAIGN_PARAMS. They are deleted, not masked, because an
// instance has no attribution worth keeping (#1124).
const CAMPAIGN_KEYS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gad_source",
  "mc_cid",
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "twclid",
  "li_fat_id",
  "igshid",
  "ttclid",
  "rdt_cid",
  "epik",
  "qclid",
  "sccid",
  "irclid",
  "_kx",
  "oppref",
  "bfcid",
]);
const SDK_COPY_PREFIX = /^\$(session_entry|initial)_/;
// Properties built from a full stored URL, which keep their query string.
// navigationURL and url ride inside nested $web_vitals_*_event objects
// (navigationURL at the top level and LCP attribution.url).
const URL_PROPERTIES = new Set([
  "$current_url",
  "$referrer",
  "$session_entry_url",
  "$session_entry_referrer",
  "$initial_current_url",
  "$initial_referrer",
  "navigationURL",
  "url",
]);

const stripUrl = (u: unknown) => (typeof u === "string" ? u.replace(/[?#].*$/, "") : u);

/**
 * Strip URLs and campaign parameters from every property path posthog-js
 * writes to, top-level or nested ($web_vitals_*_event, $set, $set_once).
 */
function scrubProperties(props: Record<string, unknown>, depth = 0): void {
  for (const key of Object.keys(props)) {
    if (CAMPAIGN_KEYS.has(key.replace(SDK_COPY_PREFIX, ""))) {
      delete props[key];
      continue;
    }
    const value = props[key];
    if (URL_PROPERTIES.has(key)) {
      props[key] = stripUrl(value);
      continue;
    }
    if (depth >= 4 || !value || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          scrubProperties(item as Record<string, unknown>, depth + 1);
        }
      }
    } else {
      scrubProperties(value as Record<string, unknown>, depth + 1);
    }
  }
}

// SDK events the self-hosted app keeps. posthog-js and project remote config
// can also emit autocapture, exceptions, conversations, surveys, opt-in, and
// identify events; none of those belong in an instance's product telemetry,
// so before_send drops every other `$`-prefixed event (#6640 follow-up).
const ALLOWED_SDK_EVENTS = new Set(["$pageview", "$pageleave", "$web_vitals"]);

export function initAnalytics(config: AnalyticsConfig): Promise<void> {
  decided = true;
  hasPostHogKey = config.enabled && !!config.posthogApiKey;
  if (!config.enabled) {
    dropPendingEvents();
    discardPendingSentry();
    return Promise.resolve();
  }
  wanted = true;
  if (initialized) {
    // A web-DSN-less instance can never replay the boot buffer; drop it.
    sentryPossible = !!config.sentryDsnWeb;
    if (!sentryPossible) discardPendingSentry();
    if (!hasPostHogKey) dropPendingEvents();
    return Promise.resolve();
  }
  // The instance allows telemetry, so this tab does: Sentry's beforeSend
  // reads this. Set here, for a new start and for an answer that joins one in
  // flight, since an opt-out in between cleared it. PostHog starting is a
  // separate question; tying the two made a PostHog that failed to load
  // silence Sentry too (#2217). track() checks for a live PostHog itself.
  enabled = true;
  sentryPossible = !!config.sentryDsnWeb;
  if (!sentryPossible) discardPendingSentry();
  // One start at a time: refetches build a new config object each time, so
  // without this two starts could both reach posthog.init and Sentry.init.
  starting ??= startAnalytics(config).finally(() => {
    starting = null;
  });
  return starting;
}

async function startAnalytics(config: AnalyticsConfig): Promise<void> {
  // Before any await, so an opt-out mid-start can't leave optIn() without it.
  if (config.sentryDsnWeb) sentryConfig = config;
  if (!config.posthogApiKey) {
    // Web-DSN-only bake: no PostHog key, so skip the PostHog SDK entirely
    // (mirrors the API guard) instead of feeding it an empty key.
    initialized = true;
    dropPendingEvents();
  } else {
    let chunkLoaded = false;
    try {
      const posthogJs = (await import("posthog-js")).default;
      chunkLoaded = true;
      if (!wanted) return; // opted out while the SDK loaded
      // In proxy mode api_host is this instance's own /ingest (first-party, so
      // ad blockers don't drop events) and ui_host points at real PostHog;
      // otherwise both fall back to talking to PostHog directly.
      // Guard window for the node test env; proxy mode only runs in the browser,
      // where window.location.origin always exists.
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const { apiHost, uiHost } = resolvePostHogClientHosts({
        posthogHost: config.posthogHost,
        posthogProxyPath: config.posthogProxyPath
          ? appUrl(config.posthogProxyPath)
          : config.posthogProxyPath,
        origin,
      });
      posthog =
        posthogJs.init(config.posthogApiKey, {
          api_host: apiHost,
          ...(uiHost ? { ui_host: uiHost } : {}),
          autocapture: false,
          // Send each event when it's captured. Batching holds events for up
          // to 3 s and flushes the batch by timer or sendBeacon on page hide
          // whether or not the tab opted out meanwhile, and posthog-js has no
          // public way to drop it (#2216). SnapOtter sends few events, so one
          // request each costs little.
          request_batching: false,
          // The app uses no feature flags, and posthog-js polls /flags every
          // 5 minutes regardless of opt-out, sending the anonymous id and the
          // raw first URL and referrer outside before_send (#2216).
          advanced_disable_feature_flags: true,
          // Unset, posthog-js obeys the PostHog project's server-side capture
          // toggles, which stay on for the public sites, so a self-hosted
          // instance would report every click and dead click (#1022). Set them
          // explicitly so the client decides: heatmaps and dead clicks off, and
          // capture_performance limited to web vitals (documented in TELEMETRY.md),
          // not network timing.
          capture_heatmaps: false,
          capture_dead_clicks: false,
          capture_performance: { web_vitals: true, network_timing: false },
          // Unset, the project's remote config can turn on exception capture,
          // which would send crashes to PostHog as well as Sentry (#2285).
          capture_exceptions: false,
          // Local default for console-log capture. Remote config can still
          // switch the logs extension on, so gateRequestsOnOptOut drops every
          // logs batch (#4145).
          logs: { captureConsoleLogs: false },
          // The app has its own feedback flow. Remote config must not inject
          // PostHog surveys, product tours, or the conversations widget into
          // self-hosted instances (their bootstrap events were reaching every project).
          disable_conversations: true,
          disable_product_tours: true,
          disable_surveys: true,
          // Fire $pageview on SPA history changes, not just the initial hard
          // load, so react-router route changes (tool pages, editor, automate,
          // files) are captured. capture_pageleave gives accurate time-on-page.
          capture_pageview: "history_change",
          capture_pageleave: true,
          disable_session_recording: true,
          persistence: "localStorage",
          person_profiles: "identified_only",
          // Last-line PII boundary at the SDK, independent of track()'s per-call
          // sanitize(): strip any query string / fragment from URL properties.
          // SnapOtter routes carry no PII, but pageview, survey, and other
          // SDK-generated events never pass through track()'s allowlist, so the
          // invariant is enforced here too.
          before_send: (event) => {
            // The same runtime gate Sentry's beforeSend has: once the tab is
            // opted out, nothing is captured, including the events posthog-js
            // makes on its own ($pageview, $pageleave, web vitals), even if
            // opt_out_capturing() itself failed (#2216).
            if (!enabled) return null;
            const eventName = (event as { event?: unknown } | null)?.event;
            if (
              typeof eventName === "string" &&
              eventName.startsWith("$") &&
              !ALLOWED_SDK_EVENTS.has(eventName)
            ) {
              return null;
            }
            const props = event?.properties;
            if (props) {
              // Stamped here, not only as a super property: register() runs
              // after an await, and a $pageview captured before it carried no
              // version (#4215), instance_id, or deploy_mode. Clear any
              // caller-supplied deploy_mode first so an unknown config cannot
              // inherit a spoofed value.
              props.app_version = APP_VERSION;
              if (config.instanceId) props.instance_id = config.instanceId;
              delete props.deploy_mode;
              if (config.deployMode) props.deploy_mode = config.deployMode;
              // posthog-js also places $set / $set_once on the event itself,
              // so scrub the whole event, not only its properties bag.
              scrubProperties(event as unknown as Record<string, unknown>);
              // Without the proxy the connection IP is the visitor's own, and
              // PostHog stores it whenever the project keeps client IPs. Through
              // /ingest it's the instance's IP, left alone so the project's
              // discard setting can still geolocate the event first (#4583).
              if (!config.posthogProxyPath) props.$ip = POSTHOG_IP_PLACEHOLDER;
            }
            return event;
          },
        }) ?? null;
      initialized = true;
    } catch (err) {
      // Left uninitialized, so the next answer that says on tries again.
      console.warn("[analytics] PostHog init failed:", err);
      // A chunk that won't load is the network or an ad blocker; posthog.init
      // throwing is ours, so Sentry should hear about it.
      if (chunkLoaded) posthogInitFailure = err;
    }
  }

  if (posthog) {
    gateRequestsOnOptOut(posthog);
    // Clear any persisted opt-out from a previous disabled period. opt_out_capturing()
    // writes a localStorage flag that survives reloads, so without this a browser that
    // once opted out would stay silent even after the instance re-enables analytics.
    // captureEventName: false suppresses posthog-js's default $opt_in event, which
    // otherwise fires once per page load here (pure noise: analytics is on by
    // default with an admin opt-out, so there is no per-user consent to record).
    try {
      posthog.opt_in_capturing({ captureEventName: false });
    } catch (err) {
      // A persisted opt-out left in place keeps PostHog silent; say so.
      console.warn("[analytics] PostHog opt-in failed:", err);
    }
    // Super properties on every event. instance_id is an event PROPERTY (not an
    // identify() call), so events stay anonymous and person-less while enabling
    // fleet rollups ("how many distinct instances use tool X") via a HogQL
    // uniq(). Omitted when empty so we never register a blank value.
    try {
      const superProps: Record<string, string> = {
        app_version: APP_VERSION,
      };
      if (config.instanceId) superProps.instance_id = config.instanceId;
      if (config.deployMode) superProps.deploy_mode = config.deployMode;
      // Registered even if an opt-out landed meanwhile: it only stores them
      // locally, and a re-enable resumes this same instance, which needs them.
      posthog.register(superProps);
    } catch (err) {
      // Events go without the rollup properties; Sentry must still start.
      console.warn("[analytics] PostHog super properties failed:", err);
    }
  }
  // Events recorded before the config arrived (tool_opened, pipeline_opened,
  // early feedback) flush now that the SDK and its super properties are live.
  flushPendingEvents();

  // startSentry() itself stops short if the tab was opted out by now.
  if (sentryConfig) await startSentry(sentryConfig);
  if (posthogInitFailure && !posthogInitReported && wanted) {
    // Once per tab: a failing init retries on every focus refetch.
    posthogInitReported = true;
    void captureHandledError(
      new SafeError("PostHog failed to start", { kind: "bug", cause: posthogInitFailure }),
    );
  }

  // No web DSN means Sentry will never start, so stop listening and drop the
  // buffer. startSentry() replays it on success; a failed start keeps it for
  // the next answer that says on (#2196).
  if (!sentryConfig) discardEarlyErrors();
}

/**
 * Start the web Sentry client, unless the tab was opted out while its code
 * loaded. Also restarts it on a re-enable, since optOut() closes it (#2197).
 */
async function startSentry(config: AnalyticsConfig): Promise<void> {
  try {
    const Sentry = await import("@sentry/react");
    const { buildWebBeforeSend, DENY_URLS, IGNORE_ERRORS } = await import("@/lib/sentry-scrub");
    const release =
      import.meta.env.VITE_SENTRY_RELEASE || (await import("@snapotter/shared")).APP_VERSION;
    if (!wanted || sentryRunning) return;
    // A closed client still lets breadcrumbs pile up on the shared scopes, so
    // a restart after an opt-out would send the opted-out trail with its first
    // event. Start from an empty one.
    Sentry.getIsolationScope().clearBreadcrumbs();
    Sentry.getCurrentScope().clearBreadcrumbs();
    // buildWebBeforeSend is typed on loose Record shapes so sentry-scrub.ts
    // never imports @sentry/react (this module loads the SDK lazily); cast
    // at this one boundary to the SDK callback type.
    type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;
    Sentry.init({
      dsn: config.sentryDsnWeb,
      release,
      environment: "production",
      sendDefaultPii: false,
      sendClientReports: false,
      // Errors only: no tracing options, and release-health sessions are
      // dropped by removing the session integration below.
      integrations: (defaults) => defaults.filter((i) => i.name !== "BrowserSession"),
      ignoreErrors: IGNORE_ERRORS,
      denyUrls: DENY_URLS,
      // Capture the breadcrumb trail (default 100). beforeSend (sentry-scrub.ts)
      // sanitizes each breadcrumb before send: urls/paths redacted, data dropped.
      beforeSend: buildWebBeforeSend(() => enabled) as unknown as SentryOptions["beforeSend"],
      ...(config.deployMode ? { initialScope: { tags: { deploy_mode: config.deployMode } } } : {}),
    });
    sentryRunning = true;
    // Everything recorded while the client was missing goes out now, tags
    // first so the replayed errors carry them (#4032, #2196).
    flushPendingSentry(Sentry);
    await flushEarlyErrors();
  } catch (err) {
    console.warn("[analytics] Sentry init failed:", err);
  }
}

type SentryModule = typeof import("@sentry/react");

/**
 * Set an allowlisted Sentry tag (route / tool_id / locale / error_class /
 * status_code, see sentry-scrub.ts TAG_ALLOWLIST) so web errors become
 * filterable by which tool and route the user was on. Tags set before the
 * client exists wait for it and flush with the rest (#4032); lazy so this
 * module keeps no static @sentry/react import.
 */
export function setSentryTag(key: string, value: string): void {
  if (!decided) {
    pendingTags.set(key, value);
    return;
  }
  if (!enabled) return;
  if (!sentryConfig) {
    if (sentryPossible) pendingTags.set(key, value);
    return;
  }
  if (!sentryRunning) {
    pendingTags.set(key, value);
    return;
  }
  void import("@sentry/react")
    .then((Sentry) => {
      if (Sentry.getClient()) Sentry.setTag(key, value);
    })
    .catch((error) => {
      // A chunk that won't load is the network or an ad blocker; say so
      // instead of losing the tag without a trace (#4044).
      console.warn("[analytics] Could not tag Sentry:", error);
    });
}

/**
 * Capture a handled (non-crash) error and return its Sentry event id so UI
 * copy can reference it, or null when telemetry is off (analytics disabled,
 * no web DSN baked, or opted out). Errors recorded before the setting is known
 * or before Sentry finishes starting are buffered and replayed then, so a
 * boot-time failure is not lost (#4032). Only allowlisted tags survive the
 * scrubber (see sentry-scrub.ts TAG_ALLOWLIST), and the error must carry an
 * authored SafeError message or beforeSend reduces it to its type. A SafeError's
 * `statusCode` goes on as the `status_code` tag, so its message can stay
 * constant (#1351); a caller's own valid `status_code` wins. Errors captured
 * any other way (render crashes, early errors) don't get it. Lazy import so this
 * module keeps no static @sentry/react dependency.
 */
export async function captureHandledError(
  error: Error,
  tags?: Record<string, string>,
): Promise<string | null> {
  if (!decided) {
    bufferHandledError(error, tags);
    return null;
  }
  if (!enabled) return null;
  if (!sentryConfig) {
    // A re-enable reaches optIn() before the enabled config arrives, so do
    // not treat "no DSN read yet" as "no Sentry" (#4032).
    if (sentryPossible) bufferHandledError(error, tags);
    return null;
  }
  if (!sentryRunning) {
    bufferHandledError(error, tags);
    return null;
  }
  try {
    const Sentry = await import("@sentry/react");
    if (!Sentry.getClient()) return null;
    return sendHandledError(Sentry, error, tags);
  } catch {
    return null;
  }
}

function bufferHandledError(error: Error, tags?: Record<string, string>): void {
  if (pendingHandledErrors.length >= MAX_PENDING_HANDLED_ERRORS) return;
  pendingHandledErrors.push({ error, tags: tags ? { ...tags } : undefined });
}

function sendHandledError(
  Sentry: SentryModule,
  error: Error,
  tags?: Record<string, string>,
): string | null {
  // A caller's own status wins; one the scrubber would drop doesn't, so it
  // can't cost the report the SafeError's real status.
  const status =
    httpStatusTag(tags?.status_code) ??
    (isSafeMessageError(error) ? httpStatusTag(error.statusCode) : undefined);
  const allTags = status ? { ...tags, status_code: status } : tags;
  return Sentry.withScope((scope) => {
    if (allTags) scope.setTags(allTags);
    return Sentry.captureException(error);
  });
}

/** Replay tags and handled errors held while Sentry was unavailable. */
function flushPendingSentry(Sentry: SentryModule): void {
  // One bad tag or event must not cost the rest of the boot buffer.
  for (const [key, value] of pendingTags) {
    try {
      Sentry.setTag(key, value);
    } catch (err) {
      console.warn("[analytics] Could not apply a buffered Sentry tag:", err);
    }
  }
  pendingTags.clear();
  for (const { error, tags } of pendingHandledErrors.splice(0)) {
    try {
      sendHandledError(Sentry, error, tags);
    } catch (err) {
      console.warn("[analytics] Could not replay a buffered handled error:", err);
    }
  }
}

/** Opting out, or an instance with no web DSN, must never replay these. */
function discardPendingSentry(): void {
  pendingHandledErrors.length = 0;
  pendingTags.clear();
}

export function track(event: string, properties?: Record<string, unknown>): void {
  // Sanitize at the call boundary whether the event is sent now or buffered,
  // so raw free text never waits in memory.
  const clean = sanitize(event, properties);
  if (enabled && posthog) {
    try {
      posthog.capture(event, clean);
    } catch {
      // never throw
    }
    return;
  }
  // A disabled tab or a Sentry-only bake has no PostHog sink; never hold events.
  if (decided && (!enabled || !hasPostHogKey)) return;
  if (pendingEvents.length < MAX_PENDING_EVENTS) {
    pendingEvents.push({ event, properties: clean });
  }
}

export function getDistinctId(): string | null {
  if (!enabled || !posthog) return null;
  try {
    return posthog.get_distinct_id();
  } catch {
    return null;
  }
}

/** PostHog product analytics is live: telemetry on and a PostHog key baked. */
export function isAnalyticsActive(): boolean {
  return enabled && !!posthog;
}

/**
 * Telemetry of any kind may leave this tab. False after the instance-wide
 * opt-out. Unlike isAnalyticsActive(), this is true on an instance baked with
 * a Sentry DSN and no PostHog key, where Sentry is live on its own (#1115).
 */
export function isTelemetryEnabled(): boolean {
  return enabled;
}

/**
 * Apply the instance's analytics setting as the server reports it: start
 * telemetry when it's on, stop all of it when it's off (or unknown) after
 * this tab started. Stopping keys on telemetry as a whole, so a Sentry-only
 * instance stops too (#1115).
 */
export async function applyInstanceAnalytics(config: AnalyticsConfig | null): Promise<void> {
  if (config) decided = true;
  if (config?.enabled) {
    // The enabled answer carries the authoritative DSN state; remember it
    // before optIn() can run without the config (#4032).
    sentryPossible = !!config.sentryDsnWeb;
    hasPostHogKey = !!config.posthogApiKey;
    // A tab that started and was then opted out resumes; any other starts.
    if (initialized && !enabled) optIn();
    // Sentry failed to start earlier (a chunk that didn't load, say): retry.
    else if (initialized && sentryConfig && !sentryRunning) await startSentry(sentryConfig);
    else await initAnalytics(config);
    return;
  }
  // Off, including a start still in flight (#2197).
  if (enabled || starting) optOut();
  // Off from the start: nothing buffered may ever leave this tab. A null
  // setting is unknown (the first fetch failed), not off, so the buffer stays
  // for a later answer to decide (#2196).
  else if (config) {
    hasPostHogKey = false;
    dropPendingEvents();
    discardEarlyErrors();
    discardPendingSentry();
  }
}

/**
 * Where a render crash should go right now: buffer while the setting or the
 * DSN state is unknown and while Sentry is starting, send once it is up, or
 * drop when this tab may not report. `sentryPossible` keeps a re-enable from
 * treating an unfetched DSN as an opt-out (#2196, #4032).
 */
export function getRenderErrorDestination(): "buffer" | "send" | "drop" {
  if (!decided) return "buffer";
  if (!enabled) return "drop";
  if (!sentryConfig) return sentryPossible ? "buffer" : "drop";
  return sentryRunning ? "send" : "buffer";
}

// posthog-js queues a failed send in its retry queue and re-sends it on a timer
// and on `online`, skipping consent and before_send (#2284). Every send, retries
// included, goes through _send_request, so the gate sits there.
//
// It also closes console-log egress. posthog-js has no init option that stops
// the project's remote config from turning the logs extension on, and its
// flush checks only isDisabled, so records queued before an opt-out can still
// go out. SnapOtter sends no console output to PostHog, so every batch keyed
// "logs" is dropped whatever the remote config says (#4145).
function gateRequestsOnOptOut(instance: PostHogInstance): void {
  // Test doubles of the SDK may not carry the method; the egress test catches a real miss.
  if (typeof instance._send_request !== "function") return;
  const send = instance._send_request.bind(instance);
  instance._send_request = (options) => {
    if (!enabled || (options as { batchKey?: string }).batchKey === "logs") {
      // The logs sender waits on its callback (90 s timeout, then retry-later)
      // and keeps the records queued while it does. A 4xx is the SDK's fatal
      // answer: the batch leaves the queue and is not retried (#4185).
      if (options.fireCallbackOnDrop) options.callback?.({ statusCode: 400 });
      return;
    }
    send(options);
  };
  gateRetryQueueOnOptOut(instance);
}

// From 1.438 the batch sender and the retry queue call a module-level request
// function, so neither goes through _send_request. A failed batch re-sent after
// an opt-out would reach the host, so the same gate sits on the retry queue's
// entry point. Every event send passes it: the first attempt, each retry, and
// the queue's own flush. Dropping with a 4xx makes the SDK discard the batch
// instead of enqueueing another retry.
//
// The production bundle mangles the private field that holds the queue
// (_retryQueue), but not the retriableRequest method, so the queue is found by
// that method. If a future release renames it, the retry egress test fails.
type RetryQueueLike = {
  retriableRequest: (options: SendOptions, transportOverride?: unknown) => void;
};
type SendOptions = { callback?: (response: { statusCode: number }) => void };

function gateRetryQueueOnOptOut(instance: PostHogInstance): void {
  const queue = Object.values(instance).find(
    (value): value is RetryQueueLike =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as RetryQueueLike).retriableRequest === "function",
  );
  if (!queue) return;
  const retriable = queue.retriableRequest.bind(queue);
  queue.retriableRequest = (options, transportOverride) => {
    if (!enabled) {
      options.callback?.({ statusCode: 400 });
      return;
    }
    retriable(options, transportOverride);
  };
}

/** Hard runtime opt-out: stop PostHog and Sentry in this tab without a reload. */
export function optOut(): void {
  decided = true;
  enabled = false;
  wanted = false;
  // Errors and events buffered so far belong to this opted-out tab; drop them (#2197).
  dropPendingEvents();
  discardEarlyErrors();
  discardPendingSentry();
  try {
    posthog?.opt_out_capturing();
  } catch (err) {
    // before_send still drops everything new; say why capture wasn't stopped.
    console.warn("[analytics] PostHog opt-out failed:", err);
  }
  sentryRunning = false;
  void import("@sentry/react")
    .then((Sentry) => {
      Sentry.getClient()?.close();
    })
    .catch(() => {});
}

/**
 * Reverse a prior optOut() in this tab without a reload: resume PostHog
 * capture, and start Sentry again, since optOut() closed it (#2197).
 */
export function optIn(): void {
  decided = true;
  enabled = true;
  wanted = true;
  // The settings dialog calls this before the config refetch lands. Hold
  // events during that window; a PostHog-less answer drops them on arrival.
  hasPostHogKey = true;
  try {
    // captureEventName: false: resuming capture is not a per-user consent signal
    // in this product, so don't emit a noisy $opt_in event (see initAnalytics).
    posthog?.opt_in_capturing({ captureEventName: false });
  } catch (err) {
    console.warn("[analytics] PostHog opt-in failed:", err);
  }
  if (sentryConfig && !sentryRunning) void startSentry(sentryConfig);
}
