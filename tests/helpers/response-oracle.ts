import { expect } from "vitest";

/**
 * Oracle for an API response whose status may legitimately be one of a few
 * values. A bare `expect([202, 409]).toContain(status)` accepts any 409, so a
 * route that answers 409 for every request still passes. This oracle requires
 * each allowed status to carry its own contract:
 *   - 409 must either declare FEATURE_NOT_INSTALLED or FEATURE_INCOMPATIBLE
 *     (the feature is absent on this host) or be a normal JSON conflict body.
 *   - 501 must declare FEATURE_INCOMPATIBLE or ENGINE_UNAVAILABLE (an installed
 *     feature or engine cannot run on this host).
 *   - 503 must be ENGINE_UNAVAILABLE (a binary or encoder is absent).
 *   - 4xx must be a JSON body with an `error` field.
 *   - 200 and 202 must carry a non-empty body with no active content.
 * Any other status fails, including a 500 that happens to be listed.
 */
export interface OutcomeResponse {
  statusCode: number;
  /** A Fastify inject response carries the bytes here. */
  rawPayload?: Buffer | Uint8Array | string;
  /** A response settled off the job queue (settle-job.ts) carries only the body text. */
  body?: string;
}

const ACTIVE_CONTENT =
  /<script|<foreignobject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|vbscript:|data:text\/html/i;

function bodyOf(res: OutcomeResponse): Buffer {
  const payload = res.rawPayload ?? res.body;
  if (payload === undefined) throw new Error(`${res.statusCode} response carries no body`);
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
  if (res.statusCode === 409) {
    const json = parseJson(bodyOf(res), 409);
    if (json.code === "FEATURE_NOT_INSTALLED" || json.code === "FEATURE_INCOMPATIBLE") return;
    // Fall through to the normal 4xx body check: 409 also serves conflicts.
  }
  if (res.statusCode === 501) {
    // Installed but incompatible with this host, or an engine missing.
    expectDeclaredCode(res, ["FEATURE_INCOMPATIBLE", "ENGINE_UNAVAILABLE"]);
    return;
  }
  if (res.statusCode === 503) {
    expectDeclaredCode(res, ["ENGINE_UNAVAILABLE"]);
    return;
  }
  if (res.statusCode === 202) {
    // An accepted job answers with its id, so a 202 must say which job it queued.
    const json = parseJson(bodyOf(res), 202);
    expect(json.jobId, "202 must carry the queued job id").toEqual(expect.any(String));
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

/** The part of Vitest's test context this helper needs. */
export interface SkipContext {
  skip: (note?: string) => void;
}

const ABSENCE_CODES = new Set([
  "FEATURE_NOT_INSTALLED",
  "FEATURE_INCOMPATIBLE",
  "ENGINE_UNAVAILABLE",
]);

/**
 * expectOutcome for a test whose processing path needs a feature or engine. When
 * the response says that absence is declared (409, 501, or 503 with an absence
 * code), the test is reported as skipped with that code as the reason, not as
 * passed.
 * Vitest's context.skip() throws, so the assertions after this call never run
 * against an absent feature.
 */
export function expectOutcomeOrSkip(
  res: OutcomeResponse,
  allowed: readonly number[],
  context: SkipContext,
): void {
  if (
    (res.statusCode === 409 || res.statusCode === 501 || res.statusCode === 503) &&
    allowed.includes(res.statusCode)
  ) {
    const payload = bodyOf(res).toString("utf8");
    let code: unknown;
    try {
      code = (JSON.parse(payload) as { code?: unknown }).code;
    } catch {
      code = undefined;
    }
    if (typeof code === "string" && ABSENCE_CODES.has(code)) {
      context.skip(`${res.statusCode} ${code}: this host lacks the feature or engine`);
    }
  }
  expectOutcome(res, allowed);
}
