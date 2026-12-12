/**
 * POST /api/auth/login answers two independent 429s (#4429):
 *
 * 1. @fastify/rate-limit, `LOGIN_ATTEMPT_LIMIT` requests per minute per client
 *    IP. It counts every request, not just failures, and stops a single client
 *    from probing any username. Before #4429 its reply reused the plugin's
 *    generic "Rate limit exceeded" text, which looked like the per-username
 *    lockout even though the two have different thresholds and different keys.
 * 2. The per-username throttle (LOGIN_THROTTLE_MAX_FAILURES), which answers
 *    `LOGIN_THROTTLED` and is covered by tests/integration/platform/login-throttle.test.ts.
 *
 * This file pins that the env value drives the per-IP max, that its reply says
 * it is the per-IP limit, and that the per-IP limit still fires for a username
 * that has no failures of its own.
 */
import { describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  AUTH_ENABLED: false,
  ANONYMOUS_ROLE: "admin",
  DEFAULT_USERNAME: "admin",
  DEFAULT_PASSWORD: "Adminpass1",
  SKIP_MUST_CHANGE_PASSWORD: true,
  SESSION_DURATION_HOURS: 168,
  RATE_LIMIT_PER_MIN: 1000,
  LOGIN_ATTEMPT_LIMIT: 3,
  API_KEYS_RATE_LIMIT_PER_MIN: 0,
  MAX_USERS: 50,
  EXTERNAL_URL: "",
}));

vi.mock("../../../apps/api/src/config.js", () => ({ env }));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    // No loginAttemptLimit row, so the route falls back to the env value.
    select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }),
    delete: () => ({ where: () => Promise.resolve() }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  },
  pool: {},
  closeDb: async () => {},
  schema: {
    users: { id: {}, username: {}, role: {} },
    sessions: { id: {}, userId: {} },
    settings: { key: {} },
    apiKeys: { id: {}, userId: {}, keyPrefix: {} },
    teams: { id: {}, name: {} },
    roles: { name: {} },
    auditLog: {},
  },
}));

vi.mock("../../../apps/api/src/lib/audit.js", () => ({
  auditLog: vi.fn(),
  auditFromRequest: () => vi.fn(),
  sanitizeAuditInput: (value: string) => value,
}));

import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { authRoutes } from "../../../apps/api/src/plugins/auth.js";
import { registerErrorHandler } from "../../../apps/api/src/plugins/error-handler.js";

async function buildApp() {
  const app = Fastify({ logger: false });
  // Same order as index.ts: the limiter first, then the error handler and the
  // route whose config.rateLimit it reads.
  await app.register(rateLimit, { max: 1000, timeWindow: "1 minute" });
  registerErrorHandler(app);
  await authRoutes(app);
  await app.ready();
  return app;
}

function login(app: Awaited<ReturnType<typeof buildApp>>, username: string) {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password: "ProbePass1" },
  });
}

describe("the per-IP login limiter (#4429)", () => {
  it("honors LOGIN_ATTEMPT_LIMIT and names the per-IP limit in its 429 body", async () => {
    const app = await buildApp();

    // AUTH_ENABLED=false answers 403 inside the handler, so a 403 proves the
    // request got past the limiter. With LOGIN_ATTEMPT_LIMIT=3 exactly three
    // requests may pass before the fourth is refused.
    for (let i = 0; i < 3; i++) {
      const res = await login(app, `probe-${i}`);
      expect(res.statusCode).toBe(403);
    }

    const limited = await login(app, "probe-fresh");
    expect(limited.statusCode).toBe(429);

    const body = JSON.parse(limited.body);
    expect(body.code).toBe("RATE_LIMITED");
    expect(body.error).toMatch(/IP address/);
    expect(Number.isInteger(body.retryAfter)).toBe(true);
    expect(body.retryAfter).toBeGreaterThanOrEqual(1);
    // This limiter's own one-minute window, not the 900-second username window.
    expect(body.retryAfter).toBeLessThanOrEqual(60);
    expect(limited.headers["retry-after"]).toBe(String(body.retryAfter));

    // The limiter keys on the client, not the username: a fresh username that
    // has never failed is refused too, which is the abuse protection #4429
    // must not remove.
    const another = await login(app, "probe-other-user");
    expect(another.statusCode).toBe(429);
    expect(JSON.parse(another.body).code).toBe("RATE_LIMITED");

    await app.close();
  });
});
