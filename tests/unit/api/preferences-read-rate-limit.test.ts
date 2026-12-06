/**
 * #5623: `GET /api/v1/preferences` carried its own 300/min route limit, which
 * @fastify/rate-limit applies instead of the global one. Raising
 * RATE_LIMIT_PER_MIN therefore did nothing for this read. It now uses the
 * global limiter; the PUT keeps its write limit.
 */
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("drizzle-orm", () => ({
    eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  }));
  vi.doMock("../../../apps/api/src/db/index.js", () => ({
    db: {
      select: () => ({
        from: () => ({
          where: () => Promise.resolve([{ key: "defaultHome", value: { value: "files" } }]),
        }),
      }),
    },
    schema: {
      userPreferences: {
        userId: "user_preferences.user_id",
        key: "user_preferences.key",
        value: "user_preferences.value",
      },
    },
  }));
  vi.doMock("../../../apps/api/src/plugins/auth.js", () => ({
    requireAuth: () => ({ id: "user-1", username: "alice", role: "user" }),
  }));

  const [{ preferencesRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/preferences.js"),
    import("../../../apps/api/src/lib/rate-limit-max.js"),
  ]);

  const app = Fastify({ logger: false });
  await app.register(rateLimit, {
    max: rateLimitMax(perMinute),
    timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
  });
  await preferencesRoutes(app);
  await app.ready();
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("preferences reads under RATE_LIMIT_PER_MIN (#5623)", () => {
  it("lets a 320-request burst through when the operator raises the limit", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/preferences" });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ preferences: { defaultHome: "files" } });
      }
    } finally {
      await app.close();
    }
  });

  it("answers an abusive rate with 429 from the global limiter", async () => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/preferences" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url: "/api/v1/preferences" });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
