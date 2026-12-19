/**
 * #5418: `GET /api/v1/settings` and `GET /api/v1/settings/:key` carried their
 * own 300/min route limit, which @fastify/rate-limit applies instead of the
 * global one. Raising RATE_LIMIT_PER_MIN therefore did nothing for these
 * reads, and normal page loads behind one NAT address got 429s. Reads now use
 * the global limiter, so the operator's setting is the only read ceiling and
 * 0 still means unlimited through rateLimitMax().
 */
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROWS = [{ key: "defaultTheme", value: "dark", updatedAt: new Date(0) }];

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("drizzle-orm", () => ({
    and: (...args: unknown[]) => ({ op: "and", args }),
    eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      op: "sql",
      strings: [...strings],
      values,
    }),
  }));
  vi.doMock("../../../apps/api/src/config.js", () => ({
    env: {
      DATA_ENCRYPTION_KEY: "",
      DATA_ENCRYPTION_KEY_PREVIOUS: "",
      OIDC_ENABLED: false,
      SAML_ENABLED: false,
      RATE_LIMIT_PER_MIN: perMinute,
    },
  }));
  vi.doMock("../../../apps/api/src/db/index.js", () => ({
    db: {
      select: () => ({
        // GET /settings awaits the builder directly; GET /settings/:key adds .where().
        from: () => Object.assign(Promise.resolve(ROWS), { where: () => Promise.resolve(ROWS) }),
      }),
    },
    schema: { settings: { key: "settings.key", value: "settings.value" } },
  }));
  vi.doMock("../../../apps/api/src/permissions.js", () => ({
    requirePermission: () => async () => ({ id: "admin-1", username: "admin", role: "admin" }),
    getEffectivePermissions: async () => ["settings:read", "settings:write"],
    isFullEffectiveAdmin: async () => true,
  }));
  vi.doMock("../../../apps/api/src/lib/audit.js", () => ({
    auditFromRequest: () => async () => {},
  }));

  const [{ settingsRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/settings.js"),
    import("../../../apps/api/src/lib/rate-limit-max.js"),
  ]);

  const app = Fastify({ logger: false });
  // Mirrors index.ts: the global limiter is the only read ceiling once the
  // route-level overrides are gone.
  await app.register(rateLimit, {
    max: rateLimitMax(perMinute),
    timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
  });
  await settingsRoutes(app);
  await app.ready();
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("settings reads under RATE_LIMIT_PER_MIN (#5418)", () => {
  it("lets a 320-request burst through when the operator raises the limit", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
        expect(res.statusCode).toBe(200);
      }
    } finally {
      await app.close();
    }
  });

  it("keeps the per-key route working for a burst and still 404s an unknown key", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/settings/defaultTheme" });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ key: "defaultTheme", value: "dark" });
      }

      const missing = await app.inject({ method: "GET", url: "/api/v1/settings/notARealKey" });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("answers an abusive rate with 429 from the global limiter", async () => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url: "/api/v1/settings" });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
