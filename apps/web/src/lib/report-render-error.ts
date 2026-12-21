import { ANALYTICS_EVENTS, type ToolClientErrorProperties } from "@snapotter/shared";
import type { ErrorInfo } from "react";
import { getRenderErrorDestination, isAnalyticsActive, track } from "@/lib/analytics";
import {
  isAbortedByLeaving,
  isChunkLoadFailure,
  isReloadingFor,
  LEAVING_WINDOW_MS,
} from "@/lib/chunk-reload";
import { bufferRenderError } from "@/lib/early-errors";
import { toolIdFromPathname } from "@/lib/tool-id-from-pathname";

/**
 * The one place render crashes turn into telemetry. Both boundaries that can
 * catch one (ours and react-router's) report through here, so the analytics
 * opt-out gate cannot drift between them.
 */
export function reportRenderError(error: unknown, errorInfo?: ErrorInfo): void {
  console.error("Uncaught render error:", error, errorInfo?.componentStack);
  // The page is already reloading to recover; nothing crashed for good (#4668).
  if (isReloadingFor(error)) return;
  if (isAbortedByLeaving(error)) {
    // An import the browser aborted on the way out is not a crash (#1480).
    // A document that unloads never runs this timer; one still here after
    // the window stayed (the leave was cancelled), so the failure was real.
    setTimeout(() => sendRenderError(error, errorInfo), LEAVING_WINDOW_MS);
    return;
  }
  sendRenderError(error, errorInfo);
}

function sendRenderError(error: unknown, errorInfo?: ErrorInfo): void {
  // Mirror the crash class only (no PII). track() and Sentry are best-effort:
  // a Sentry-only instance reports to Sentry without an analytics event, and a
  // PostHog-only instance reports to analytics without a Sentry client
  // (#1115). While the config is still loading track() buffers the event.
  const destination = getRenderErrorDestination();
  if (isAnalyticsActive() || destination === "buffer") {
    // The route says which tool crashed; off a tool route the id is simply absent (#4216).
    const toolId = toolIdFromPathname(
      typeof window !== "undefined" ? window.location?.pathname : undefined,
    );
    const props: ToolClientErrorProperties = {
      error_name: error instanceof Error ? error.name : typeof error,
      phase: isChunkLoadFailure(error) ? "chunk-load" : "render",
    };
    if (toolId) props.tool_id = toolId;
    track(ANALYTICS_EVENTS.TOOL_CLIENT_ERROR, { ...props });
  }
  // A chunk that never arrived (server unreachable or restarting, or the tab
  // outlived an upgrade and its one reload was spent) still counts as a crash
  // the user saw, but it isn't a bug in our code for Sentry (#4668).
  if (isChunkLoadFailure(error)) return;
  if (destination === "drop") return; // runtime opt-out or no web Sentry DSN
  if (destination === "buffer") {
    // First paint beats the analytics config fetch, and React 19 doesn't
    // re-dispatch boundary errors to window "error"; the early buffer replays
    // this once Sentry is up, or throws it away on an opt-out (#2196).
    bufferRenderError(error, errorInfo);
    return;
  }
  void import("@sentry/react")
    .then((Sentry) => {
      // errorInfo is absent for loader and middleware errors.
      if (errorInfo) Sentry.captureReactException(error, errorInfo);
      else Sentry.captureException(error);
    })
    .catch((importErr) => {
      // Likely when the crash itself was a failed chunk load; say so locally.
      console.warn("Could not load Sentry to report a render error:", importErr);
    });
}
