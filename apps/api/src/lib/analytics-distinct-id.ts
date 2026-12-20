import type { FastifyRequest } from "fastify";

// posthog-js generates UUID-shaped distinct ids, and tests or clients may send
// a short identifier. Anything outside this shape (arrays, control characters,
// huge strings, free text) is dropped so a header can never become an
// unbounded PostHog property.
const SAFE_DISTINCT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function analyticsDistinctId(request: Pick<FastifyRequest, "headers">): string | undefined {
  const raw = request.headers["x-posthog-distinct-id"];
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return SAFE_DISTINCT_ID.test(value) ? value : undefined;
}
