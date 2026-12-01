import { expect } from "vitest";

/**
 * Oracle for adversarial uploads where the right outcome is either a clean
 * rejection or a processed result that carries no active content.
 *
 * A bare `expect([200, 400, 422]).toContain(status)` accepts a 200 with an
 * empty body and a 200 that echoes the payload back, so it cannot tell a
 * safe result from an unsafe one. This oracle requires:
 *   - 200: a non-empty body with no active-content markers.
 *   - 400 or 422: a JSON body with an `error` field. Stack traces and HTML
 *     error pages are not accepted.
 *   - Anything else (5xx, 3xx, 404): fails. A server fault is never a
 *     handled outcome.
 */
export interface HandledResponse {
  statusCode: number;
  rawPayload: Buffer | Uint8Array | string;
}

const ACTIVE_CONTENT =
  /<script|<foreignobject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i;

function asBuffer(payload: HandledResponse["rawPayload"]): Buffer {
  if (typeof payload === "string") return Buffer.from(payload, "utf8");
  return Buffer.from(payload);
}

export function expectHandledOutcome(res: HandledResponse): void {
  const body = asBuffer(res.rawPayload);
  if (res.statusCode === 200) {
    expect(body.length, "200 response must carry a result body").toBeGreaterThan(0);
    expect(
      ACTIVE_CONTENT.test(body.toString("latin1")),
      "processed output must not carry active content",
    ).toBe(false);
    return;
  }
  if (res.statusCode === 400 || res.statusCode === 422) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      throw new Error(
        `${res.statusCode} response must be JSON, got: ${body.toString("utf8").slice(0, 200)}`,
      );
    }
    expect(parsed, "rejection must carry an error field").toHaveProperty("error");
    return;
  }
  throw new Error(`unexpected status ${res.statusCode}: a server fault is not a handled outcome`);
}

/**
 * For inputs that must be refused: a 200 is a failure even when its body is
 * clean, because the upload should never have been processed.
 */
export function expectRejectedOutcome(res: HandledResponse, allowed: readonly number[]): void {
  expect(allowed, "rejection oracle needs at least one allowed status").not.toHaveLength(0);
  expect(allowed).toContain(res.statusCode);
  const body = asBuffer(res.rawPayload);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    throw new Error(
      `${res.statusCode} response must be JSON, got: ${body.toString("utf8").slice(0, 200)}`,
    );
  }
  expect(parsed, "rejection must carry an error field").toHaveProperty("error");
}
