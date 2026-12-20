import { ANALYTICS_EVENTS } from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { trackEvent } from "../lib/analytics.js";
import { DESKTOP_HOST_FACT_KEYS, desktopHostProperties } from "../lib/desktop-host-info.js";
import { isDesktopMode } from "../lib/desktop-mode.js";

const DESKTOP_HOST_FACT_KEY_SET = new Set<string>(DESKTOP_HOST_FACT_KEYS);

// The desktop events the shell can report over this local route. Closed set so
// a buggy or compromised page cannot invent server events; the property
// allowlist in analytics-allowlist.ts filters every field after this.
const DESKTOP_EVENTS = [
  ANALYTICS_EVENTS.DESKTOP_SETUP_STARTED,
  ANALYTICS_EVENTS.DESKTOP_SETUP_COMPLETED,
  ANALYTICS_EVENTS.DESKTOP_SETUP_FAILED,
  ANALYTICS_EVENTS.DESKTOP_PREREQ_ACTION,
  ANALYTICS_EVENTS.DESKTOP_UPDATE_CHECKED,
  ANALYTICS_EVENTS.DESKTOP_UPDATE_ACTION,
] as const;

const desktopEventBodySchema = z.object({
  event: z.enum(DESKTOP_EVENTS),
  properties: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Local loopback ingestion for the desktop shell's lifecycle events. Only
 * answers in desktop mode (and the desktop token guard wraps every route), so
 * a self-hosted server never exposes it. The host facts come from the validated
 * launch environment, not the request body, and trackEvent keeps the analytics
 * opt-out, allowlist, app_version, deploy_mode, and $ip placeholder exactly as
 * for every other server event.
 */
export async function desktopTelemetryRoutes(app: FastifyInstance): Promise<void> {
  // No per-route limit: this loopback, desktop-token route inherits the global
  // limiter and is not part of the public API reference.
  app.post("/api/v1/desktop/events", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isDesktopMode()) {
      return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    }
    const parsed = desktopEventBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Invalid desktop event", code: "VALIDATION_ERROR" });
    }
    // Host facts come only from the validated launch environment. Strip any
    // same-named keys from the request body so a build without a fact (a dev
    // build has no install_format) cannot have one supplied by the caller.
    const bodyProperties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed.data.properties)) {
      if (!DESKTOP_HOST_FACT_KEY_SET.has(key)) bodyProperties[key] = value;
    }
    void trackEvent(
      parsed.data.event,
      { ...bodyProperties, ...desktopHostProperties() },
      undefined,
      { ignoreSampleRate: true },
    );
    // Always 200 once valid, including while analytics is off: the shell
    // clears its local queue so an opted-out install sends nothing later.
    return reply.send({ ok: true });
  });
  app.log.info("Desktop telemetry routes registered");
}
