import { expect } from "vitest";

/**
 * Oracle for an API response whose status may legitimately be one of a few
 * values. A bare `expect([202, 501]).toContain(status)` accepts any 501, so a
 * route that answers 501 for every request still passes. This oracle requires
 * each allowed status to carry its own contract:
 *   - 501 must declare FEATURE_NOT_INSTALLED, FEATURE_INCOMPATIBLE, or
 *     ENGINE_UNAVAILABLE (the feature or engine is absent on this host).
 *   - 503 must be ENGINE_UNAVAILABLE (a binary or encoder is absent).
 *   - 4xx must be a JSON body with an `error` field.
 *   - 200 and 202 must carry a non-empty body with no active content.
 * Any other status fails, including a 500 that happens to be listed.
 */
export interface OutcomeResponse {
  statusCode: number;
  rawPayload: Buffer | Uint8Array | string;
}

const ACTIVE_CONTENT = /<script|<foreignobject|javascript:/i;

function bodyOf(res: OutcomeResponse): Buffer {
  const payload = res.rawPayload;
  return typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
}

function parseJson(body: Buffer, status: number): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(body.toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error(
      `${status} response must be a JSON object, got: ${body.toString("utf8").slice(0, 200)}`,
    );
  }
}

function expectDeclaredCode(res: OutcomeResponse, codes: readonly string[]): void {
  const json = parseJson(bodyOf(res), res.statusCode);
  expect(codes, `${res.statusCode} must declare one of ${codes.join(", ")}`).toContain(json.code);
}

export function expectOutcome(res: OutcomeResponse, allowed: readonly number[]): void {
  expect(allowed, `status ${res.statusCode} is not one of the allowed outcomes`).toContain(
    res.statusCode,
  );
  if (res.statusCode === 501) {
    // Not installed, installed but incompatible with this host, or an engine missing.
    expectDeclaredCode(res, [
      "FEATURE_NOT_INSTALLED",
      "FEATURE_INCOMPATIBLE",
      "ENGINE_UNAVAILABLE",
    ]);
    return;
  }
  if (res.statusCode === 503) {
    expectDeclaredCode(res, ["ENGINE_UNAVAILABLE"]);
    return;
  }
  if (res.statusCode === 200 || res.statusCode === 202) {
    const body = bodyOf(res);
    expect(body.length, `${res.statusCode} response must carry a body`).toBeGreaterThan(0);
    expect(
      ACTIVE_CONTENT.test(body.toString("latin1")),
      "a successful response must not carry active content",
    ).toBe(false);
    return;
  }
  if (res.statusCode >= 400 && res.statusCode < 500) {
    expect(
      parseJson(bodyOf(res), res.statusCode),
      "rejection must carry an error field",
    ).toHaveProperty("error");
    return;
  }
  throw new Error(`unexpected status ${res.statusCode}: a server fault is not an allowed outcome`);
}
