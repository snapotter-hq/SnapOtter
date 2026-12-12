/**
 * #5623: `GET /api/v1/files/:id/preview` carried its own 60/min route limit,
 * which @fastify/rate-limit applies instead of the global one. Raising
 * RATE_LIMIT_PER_MIN therefore did nothing for it. It now uses the global
 * limiter. No separate cap is needed: a generated preview is cached on disk
 * and served with immutable headers, so only the first request for a file
 * pays for the document or media encode.
 */
import { Readable } from "node:stream";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const FILE = {
  id: "file-1",
  userId: "user-1",
  originalName: "report.pdf",
  storedName: "stored.pdf",
  mimeType: "application/pdf",
  size: 128,
  width: null,
  height: null,
  version: 1,
  parentId: null,
  toolChain: [],
  createdAt: new Date(0),
};

async function buildApp(perMinute: number) {
  vi.resetModules();

  vi.doMock("drizzle-orm", () => ({
    and: (...args: unknown[]) => ({ op: "and", args }),
    eq: (col: unknown, val: unknown) => ({ op: "eq", col, val }),
    isNull: (col: unknown) => ({ op: "isNull", col }),
  }));
  vi.doMock("../../../apps/api/src/config.js", () => ({
    env: {
      FILES_STORAGE_PATH: "/tmp/snapotter-preview-rate-limit",
      PREVIEW_TIMEOUT_S: 120,
      LIBREOFFICE_TIMEOUT_S: 120,
    },
  }));
  vi.doMock("../../../apps/api/src/db/index.js", () => ({
    db: {
      select: () => ({
        from: () => ({
          where: () => Promise.resolve([FILE]),
        }),
      }),
    },
    schema: {
      userFiles: {
        id: "user_files.id",
        userId: "user_files.user_id",
        storedName: "user_files.stored_name",
        deletedAt: "user_files.deleted_at",
      },
    },
  }));
  vi.doMock("@snapotter/doc-engine", () => ({
    convertDocument: async () => {},
    sofficeAvailable: async () => true,
  }));
  vi.doMock("@snapotter/media-engine", () => ({
    runFfmpeg: async () => {},
    softwareEncoder: () => "libx264",
  }));
  vi.doMock("../../../apps/api/src/lib/file-storage.js", () => ({
    getStoredFilePath: () => "/tmp/stored.pdf",
    isStorageServiceFault: () => false,
    streamStoredFile: async () => Readable.from([Buffer.from("pdf-bytes")]),
  }));
  vi.doMock("../../../apps/api/src/permissions.js", () => ({
    hasEffectivePermission: async () => true,
    requirePermission: async () => ({ id: "user-1", username: "alice", role: "user" }),
  }));
  vi.doMock("../../../apps/api/src/plugins/auth.js", () => ({
    requireAuth: () => ({ id: "user-1", username: "alice", role: "user" }),
  }));

  const [{ filePreviewRoutes }, { rateLimitMax }] = await Promise.all([
    import("../../../apps/api/src/routes/file-preview.js"),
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
  await filePreviewRoutes(app);
  await app.ready();
  return app;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("file preview reads under RATE_LIMIT_PER_MIN (#5623)", () => {
  it("lets a 320-request burst through when the operator raises the limit", async () => {
    const app = await buildApp(100_000);
    try {
      for (let request = 0; request < 320; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/files/file-1/preview" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["content-type"]).toBe("application/pdf");
      }
    } finally {
      await app.close();
    }
  });

  it("answers an abusive rate with 429 from the global limiter", async () => {
    const app = await buildApp(5);
    try {
      for (let request = 0; request < 5; request++) {
        const res = await app.inject({ method: "GET", url: "/api/v1/files/file-1/preview" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("5");
      }

      const limited = await app.inject({ method: "GET", url: "/api/v1/files/file-1/preview" });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["x-ratelimit-limit"]).toBe("5");
    } finally {
      await app.close();
    }
  });
});
