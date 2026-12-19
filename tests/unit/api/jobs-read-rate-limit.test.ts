/**
 * #5623: `GET /api/v1/jobs/:jobId` carried its own 300/min route limit, which
 * @fastify/rate-limit applies instead of the global one. Raising
 * RATE_LIMIT_PER_MIN therefore did nothing for the SSE stream's polling
 * fallback, and normal UI polling behind one NAT address could get 429s. Reads
 * now use the global limiter; cancellation is a write and keeps its limit.
 */
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const JOB = {
  userId: "user-1",
  type: "image.resize",
  settings: {},
  status: "completed",
  progress: { percent: 100 },
  error: null,
  createdAt: new Date(0),
};

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("drizzle-orm", () => ({
    eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
  }));
  vi.doMock("../../../apps/api/src/db/index.js", () => ({
    db: {
      select: () => ({
        from: () => ({
          where: () => Promise.resolve([JOB]),
        }),
      }),
    },
    schema: {
      jobs: {
        id: "jobs.id",
        userId: "jobs.userId",
        type: "jobs.type",
        settings: "jobs.settings",
        status: "jobs.status",
        progress: "jobs.progress",
        error: "jobs.error",
        createdAt: "jobs.createdAt",
      },
    },
  }));
  vi.doMock("../../../apps/api/src/jobs/batch-alias.js", () => ({
    batchAliasTarget: () => null,
  }));
  vi.doMock("../../../apps/api/src/jobs/cancel.js", () => ({
    requestCancel: async () => true,
  }));
  vi.doMock("../../../apps/api/src/lib/errors.js", () => ({
    stripInternalPaths: (message: string) => message,
  }));
  vi.doMock("../../../apps/api/src/permissions.js", () => ({
    hasEffectivePermission: async () => true,
  }));
  vi.doMock("../../../apps/api/src/plugins/auth.js", () => ({
    requireAuth: () => ({ id: "user-1", username: "alice", role: "admin" }),
  }));
  vi.doMock("../../../apps/api/src/routes/progress.js", () => ({
    canReadJob: async () => true,
  }));

  const [{ registerJobRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/jobs.js"),
    import("../../../apps/api/src/lib/rate-limit-max.js"),
  ]);

  const app = Fastify({ logger: false });
  // Mirrors index.ts: the global limiter is the only read ceiling once the
  // route-level override is gone.
  await app.register(rateLimit, {
    max: rateLimitMax(perMinute),
    timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
  });
  registerJobRoutes(app);
  await app.ready();
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("job status reads under RATE_LIMIT_PER_MIN (#5623)", () => {
  it("lets a 320-request polling burst through when the operator raises the limit", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/jobs/job-1" });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ jobId: "job-1", status: "completed" });
      }
    } finally {
      await app.close();
    }
  });

  it("answers an abusive rate with 429 from the global limiter", async () => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/jobs/job-1" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url: "/api/v1/jobs/job-1" });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
