/**
 * The integration list instrument.ts hands to Sentry.init, built from the SDK
 * module it already loaded so this file never imports @sentry/node at runtime
 * (the type import is erased). Kept separate so a test can init the real SDK
 * with exactly the production list.
 */
import type * as SentryNode from "@sentry/node";
import { buildGatedSpotlight } from "./sentry-transport.js";

type SentryModule = typeof SentryNode;
type SentryIntegrations = NonNullable<Parameters<SentryModule["init"]>[0]>["integrations"];

export function buildSentryIntegrations(
  Sentry: SentryModule,
  tracingEnabled: boolean,
  isActive: () => boolean,
): SentryIntegrations {
  // Both replace the default instance of the same name (#1880). The http
  // integration buffers incoming request bodies by default ('medium', 10 KB)
  // and in Sentry 10 sendDefaultPii did not gate that, so a login password, a
  // SAML assertion, or an uploaded file's bytes rode along on events. "none"
  // stops the buffering at the source, on top of the dataCollection settings in
  // instrument.ts. RequestData then never attaches a body, cookies, the separate
  // query_string, or a client IP to `event.request`. It still attaches the full
  // url (query included) and the raw headers (Authorization included): beforeSend
  // and beforeSendTransaction in sentry-scrub.ts remove those, and span
  // attributes, on the way out.
  const ours = [
    Sentry.httpIntegration({
      sessions: false,
      maxRequestBodySize: "none",
    }),
    Sentry.requestDataIntegration({
      include: { cookies: false, data: false, query_string: false, ip: false },
    }),
    // Only does anything when SENTRY_SPOTLIGHT is set; see sentry-transport.ts.
    buildGatedSpotlight(isActive, Sentry.spotlightIntegration),
  ];
  // The default Fastify integration captures every thrown 5xx, raw and
  // unthrottled, and its event reaches Sentry instead of reportError's
  // classified one (#1645). Re-add it with a filter that never matches so it
  // keeps its route span and transaction naming, and reportError stays the only
  // error path. Sentry 11 puts it in the base defaults even with tracing off,
  // so this now applies in both modes; with tracing off the array form used to
  // leave the default in place and double-report.
  //
  // The Redis default integration is dropped only with tracing on: with no
  // sampler, the defaults never start a transaction, so it stays inert.
  return (defaults) =>
    defaults
      .filter((i) => i.name !== "Fastify" && !(tracingEnabled && i.name === "Redis"))
      .concat(ours, Sentry.fastifyIntegration({ shouldHandleError: () => false }));
}
