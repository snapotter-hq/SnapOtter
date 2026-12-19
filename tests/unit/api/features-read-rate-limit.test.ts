/**
 * #5630: `GET /api/v1/features` carried its own 300/min route limit, which
 * @fastify/rate-limit applies instead of the global one. Raising
 * RATE_LIMIT_PER_MIN therefore did nothing for the feature gate read the web
 * app makes on load, so a shared NAT address hit 429s. Reads now use the
 * global limiter; the admin writes keep their limits.
 */
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const BUNDLES = [{ id: "ocr", status: "not_installed" }];

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("../../../apps/api/src/config.js", () => ({
    env: { INSTALL_MAX_MS: 0, INSTALL_STALL_MS: 0, RATE_LIMIT_PER_MIN: perMinute },
  }));
  vi.doMock("../../../apps/api/src/permissions.js", () => ({
    requirePermission: () => async () => ({ id: "admin-1", username: "admin", role: "admin" }),
  }));
  vi.doMock("../../../apps/api/src/plugins/auth.js", () => ({
    requireAuth: () => ({ id: "user-1", username: "alice", role: "admin" }),
  }));
  vi.doMock("../../../apps/api/src/routes/progress.js", () => ({
    cancelSingleJobGuarded: vi.fn(async () => true),
    refreshFeatureInstallStream: vi.fn(async () => {}),
    releaseFeatureInstallStream: vi.fn(async () => {}),
    reserveFeatureInstallStream: vi.fn(async () => {}),
    updateSingleFileProgress: vi.fn(),
  }));
  vi.doMock("../../../apps/api/src/lib/feature-status.js", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("../../../apps/api/src/lib/feature-status.js")>();
    return { ...actual, getFeatureStates: () => BUNDLES };
  });
  vi.doMock("@snapotter/ai", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@snapotter/ai")>();
    return {
      ...actual,
      gpuMayBeAvailable: () => false,
      resolveMaxCpuUpscaleMp: () => 4,
    };
  });

  const [{ registerFeatureRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/features.js"),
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
  await registerFeatureRoutes(app);
  await app.ready();
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("feature gate reads under RATE_LIMIT_PER_MIN (#5630)", () => {
  it("lets a 320-request load burst through when the operator raises the limit", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/features" });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toMatchObject({ bundles: BUNDLES, upscaleCpuMaxMp: 4 });
      }
    } finally {
      await app.close();
    }
  });

  it("answers an abusive rate with 429 from the global limiter", async () => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/features" });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url: "/api/v1/features" });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
