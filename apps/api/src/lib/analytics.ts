import {
  ANALYTICS_BAKED,
  ANALYTICS_EVENTS,
  APP_VERSION,
  type FeedbackDiscoverySource,
  type FeedbackErrorCategory,
  type FeedbackFrictionArea,
  type FeedbackImportantArea,
  type FeedbackInstallMethod,
  type FeedbackPriorTool,
  type FeedbackSelfHostMotivation,
  type FeedbackSentiment,
  type FeedbackSource,
  type FeedbackSurveyId,
  type FeedbackType,
  type FeedbackUsageType,
  POSTHOG_IP_PLACEHOLDER,
} from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { PostHog } from "posthog-node";
import { db, schema } from "../db/index.js";
import { sanitizeEventProperties } from "./analytics-allowlist.js";
import { analyticsEnabled, bakedEnabled, onAnalyticsDisabled } from "./analytics-gate.js";
import { deployMode } from "./deploy-mode.js";
import { logger } from "./logger.js";

let posthogClient: PostHog | null = null;
let pendingShutdown: Promise<void> | null = null;

// Cap PostHog's shutdown flush so an unreachable host cannot stall engine stop
// for the SDK's 30s default timeout (3 retries x 3s = 9s offline, or longer on
// a hanging connection) (#6743).
export const ANALYTICS_SHUTDOWN_TIMEOUT_MS = 2_000;

export interface FeedbackEventProperties {
  source: FeedbackSource;
  survey_id?: FeedbackSurveyId;
  prompt_variant?: string;
  sentiment?: FeedbackSentiment;
  feedback_type?: FeedbackType;
  message?: string;
  contact_ok: boolean;
  contact_email?: string;
  contact_name?: string;
  company?: string;
  tool_id?: string;
  search_query?: string;
  job_status?: "completed" | "failed";
  install_method?: FeedbackInstallMethod;
  usage_type?: FeedbackUsageType;
  important_areas?: FeedbackImportantArea[];
  friction_area?: FeedbackFrictionArea;
  // Onboarding survey (telemetry-blind) answers: what they used before, why they
  // self-host, and how they found SnapOtter. See analytics/feedback.ts.
  prior_tool?: FeedbackPriorTool;
  selfhost_motivation?: FeedbackSelfHostMotivation;
  discovery_source?: FeedbackDiscoverySource;
  error_category?: FeedbackErrorCategory;
}

// The feedback properties cleanFeedbackProperties copies as strings. Exported
// so the telemetry dictionary drift test checks each event row against the real
// property set instead of a hand-maintained list.
export const FEEDBACK_STRING_PROPERTIES = [
  "survey_id",
  "prompt_variant",
  "sentiment",
  "feedback_type",
  "message",
  "contact_email",
  "contact_name",
  "company",
  "tool_id",
  "search_query",
  "job_status",
  "install_method",
  "usage_type",
  "friction_area",
  "prior_tool",
  "selfhost_motivation",
  "discovery_source",
  "error_category",
] as const satisfies readonly (keyof FeedbackEventProperties)[];

export const FEEDBACK_BASE_PROPERTIES = [
  "feedback_version",
  "app_version",
  "source",
  "contact_ok",
  "important_areas",
] as const;

export async function initAnalytics(): Promise<void> {
  if (!bakedEnabled()) return;

  if (ANALYTICS_BAKED.posthogApiKey) {
    try {
      const { PostHog } = await import("posthog-node");
      posthogClient = new PostHog(ANALYTICS_BAKED.posthogApiKey, {
        host: ANALYTICS_BAKED.posthogHost,
        flushAt: 20,
        flushInterval: 30000,
      });
      onAnalyticsDisabled(discardQueuedTelemetry);
    } catch (err) {
      // Telemetry must never stop the server, so this doesn't rethrow. It does
      // say so: without a client every feedback submit is declined (#2198),
      // and nothing else on the server would explain why (#2221).
      logger.warn({ err }, "PostHog failed to start; product events and feedback are off");
    }
  }
}

export async function captureException(error: unknown): Promise<void> {
  // Deprecated shim: route through the classified path. New code calls
  // reportError directly with a source.
  const { reportError } = await import("./error-report.js");
  await reportError(error, { source: "boot" });
}

export async function shutdownAnalytics(): Promise<void> {
  const client = posthogClient;
  if (!client) return pendingShutdown ?? undefined;
  posthogClient = null;
  const shutdownTask = (async () => {
    try {
      await client.shutdown(ANALYTICS_SHUTDOWN_TIMEOUT_MS);
    } catch (err) {
      // Telemetry must never block or fail server shutdown.
      logger.warn({ err }, "PostHog failed to shut down cleanly");
    }
  })();
  pendingShutdown = shutdownTask;
  try {
    await shutdownTask;
  } finally {
    if (pendingShutdown === shutdownTask) {
      pendingShutdown = null;
    }
  }
}

// Persisted queue keys used by posthog-node (PostHogPersistedProperty.Queue,
// AiQueue, AiCaptureQueue). The enum is not exported from the package root.
const QUEUED_EVENT_KEYS = ["queue", "ai_queue", "ai_capture_queue"] as const;
// The values are the enum's string values; the cast only bridges the typed setter.
type PersistedKey = Parameters<PostHog["setPersistedProperty"]>[0];

/**
 * Drop events that were captured while analytics was on but have not been sent.
 * The PostHog client flushes its queue without re-checking the opt-out, so an
 * event queued at boot would still leave after the admin turns analytics off (#4269).
 * New events are already stopped by trackEvent's gate.
 */
export function discardQueuedTelemetry(): void {
  if (!posthogClient) return;
  for (const key of QUEUED_EVENT_KEYS) {
    posthogClient.setPersistedProperty(key as PersistedKey, null);
  }
}

/** Test seam: the client that initAnalytics created, or null. */
export function __getClientForTests(): PostHog | null {
  return posthogClient;
}

let cachedInstanceId: string | null = null;

async function getInstanceId(): Promise<string | null> {
  if (cachedInstanceId) return cachedInstanceId;
  const [row] = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, "instance_id"));
  const value = row?.value ?? null;
  if (value) cachedInstanceId = value;
  return value;
}

export async function trackEvent(
  event: string,
  properties: Record<string, unknown>,
  distinctId?: string,
  // ignoreSampleRate bypasses the volume sample for low-frequency, high-value
  // events (e.g. the once-per-boot instance_started census). It does NOT bypass
  // the opt-out gate or the property allowlist below.
  options?: { ignoreSampleRate?: boolean },
): Promise<void> {
  try {
    if (!analyticsEnabled() || !posthogClient) return;
    if (!options?.ignoreSampleRate && ANALYTICS_BAKED.posthogSampleRate < 1.0) {
      if (
        ANALYTICS_BAKED.posthogSampleRate <= 0.0 ||
        Math.random() >= ANALYTICS_BAKED.posthogSampleRate
      ) {
        return;
      }
    }
    const instanceId = await getInstanceId();
    posthogClient.capture({
      distinctId: distinctId ?? instanceId ?? "unknown",
      event,
      // After the gates above, so opted-out instances send nothing. Spread last
      // so a call site can't claim another release (#4215). instance_id and
      // deploy_mode stay after the allowlist so fleet rollups and per-install-
      // type splits work for every server event, and a call site can never
      // point an event at another instance or another install type. $ip goes
      // after the allowlist, which would drop it: without it PostHog stores the
      // instance's public IP whenever the project keeps client IPs (#4583).
      properties: {
        ...sanitizeEventProperties(event, { ...properties, app_version: APP_VERSION }),
        ...(instanceId && { instance_id: instanceId }),
        deploy_mode: deployMode(),
        $ip: POSTHOG_IP_PLACEHOLDER,
      },
    });
  } catch {
    // analytics must never throw
  }
}

/**
 * Read a PostHog feature flag's payload for this instance. Null when analytics
 * is off (no request is made) or the lookup fails. `$feature_flag_called`
 * events are not sent: the read is not product usage.
 */
export async function getFlagPayload(key: string): Promise<unknown> {
  try {
    if (!analyticsEnabled() || !posthogClient) return null;
    const payload = await posthogClient.getFeatureFlagPayload(
      key,
      (await getInstanceId()) ?? "unknown",
      undefined,
      { personProperties: { app_version: APP_VERSION }, sendFeatureFlagEvents: false },
    );
    return payload ?? null;
  } catch {
    return null;
  }
}

function cleanFeedbackProperties(properties: FeedbackEventProperties): Record<string, unknown> {
  const out: Record<string, unknown> = {
    feedback_version: 1,
    app_version: APP_VERSION,
    source: properties.source,
    contact_ok: properties.contact_ok,
  };

  const copyString = (from: keyof FeedbackEventProperties, to = from) => {
    const value = properties[from];
    if (typeof value === "string" && value.length > 0) out[to] = value;
  };

  for (const key of FEEDBACK_STRING_PROPERTIES) copyString(key);

  if (properties.important_areas?.length) {
    out.important_areas = properties.important_areas;
  }

  return out;
}

/**
 * Whether feedback has anywhere to go. It lives only in PostHog events, so an
 * instance with analytics on but no PostHog client (a Sentry-only bake) would
 * accept feedback and drop it. The feedback route answers `accepted: false`
 * there, which gives the user the GitHub and email handoff instead (#2198).
 */
export function hasFeedbackSink(): boolean {
  return posthogClient !== null;
}

export async function captureFeedback(
  properties: FeedbackEventProperties,
  distinctId?: string,
): Promise<void> {
  try {
    if (!analyticsEnabled() || !posthogClient) return;
    // The onboarding usage survey is a profiling questionnaire, not feedback, so
    // it gets its own event name and feedback_submitted stays genuine feedback.
    const event =
      properties.source === "onboarding"
        ? ANALYTICS_EVENTS.ONBOARDING_SURVEY_SUBMITTED
        : ANALYTICS_EVENTS.FEEDBACK_SUBMITTED;
    const instanceId = await getInstanceId();
    posthogClient.capture({
      distinctId: distinctId ?? instanceId ?? "unknown",
      event,
      properties: {
        ...cleanFeedbackProperties(properties),
        ...(instanceId && { instance_id: instanceId }),
        deploy_mode: deployMode(),
        $ip: POSTHOG_IP_PLACEHOLDER,
      },
    });
  } catch {
    // feedback capture must never throw
  }
}
