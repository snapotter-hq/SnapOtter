/**
 * #4359: the audit-log page cap was hardcoded at 100 with no env override, and
 * it clamped silently. The cap now comes from AUDIT_LOG_MAX_LIMIT (default 100,
 * 0 = unlimited) and a request over it gets a 400 that names the bound.
 *
 * The route is loaded with a configured cap of 3, deliberately not the default,
 * so a route that ignores AUDIT_LOG_MAX_LIMIT fails the same assertions.
 */
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  limitSpy: vi.fn(),
  offsetSpy: vi.fn(),
}));

vi.mock("../../../apps/api/src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/config.js")>();
  return { env: { ...actual.env, AUDIT_LOG_MAX_LIMIT: 3 } };
});

// The permission gate is covered in denied-route-single-send and the integration
// suite, so this test only needs a caller that gets through it.
vi.mock("../../../apps/api/src/permissions.js", () => ({
  requirePermission: () => () => Promise.resolve({ id: "admin-1", role: "admin" }),
}));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: (fields?: unknown) => ({
      from: () => ({
        where: () =>
          fields && typeof fields === "object" && "count" in fields
            ? Promise.resolve([{ count: 0 }])
            : {
                orderBy: () => ({
                  limit: (n: number) => {
                    mocks.limitSpy(n);
                    return {
                      offset: (o: number) => {
                        mocks.offsetSpy(o);
                        return Promise.resolve([]);
                      },
                    };
                  },
                }),
              },
      }),
    }),
  },
  pool: {},
  closeDb: async () => {},
  schema: {
    auditLog: {
      action: "audit_log.action",
      ipAddress: "audit_log.ip_address",
      createdAt: "audit_log.created_at",
    },
  },
}));

import { loadEnv } from "../../../apps/api/src/lib/env.js";
import {
  auditLogQuerySchema,
  auditLogRoutes,
  buildAuditLogQuerySchema,
} from "../../../apps/api/src/routes/audit-log.js";

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.clearAllMocks();
});

describe("AUDIT_LOG_MAX_LIMIT", () => {
  it("defaults to 100", () => {
    expect(loadEnv({}).AUDIT_LOG_MAX_LIMIT).toBe(100);
  });

  it("parses an override from the environment", () => {
    expect(loadEnv({ AUDIT_LOG_MAX_LIMIT: "250" }).AUDIT_LOG_MAX_LIMIT).toBe(250);
  });

  it("caps the query schema at the configured value, not 100", () => {
    expect(auditLogQuerySchema.parse({ limit: "3" }).limit).toBe(3);
    expect(auditLogQuerySchema.safeParse({ limit: "4" }).success).toBe(false);
  });

  it("lowers the default page size when the configured cap is below 50", () => {
    expect(buildAuditLogQuerySchema(3).parse({}).limit).toBe(3);
  });

  it("lifts the cap when set to 0", () => {
    expect(buildAuditLogQuerySchema(0).safeParse({ limit: "10000" }).success).toBe(true);
  });

  it("returns 400 naming the configured cap", async () => {
    app = Fastify();
    await auditLogRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/audit-log?limit=4",
    });

    expect(res.statusCode).toBe(400);
    const body = res.json() as { details: string };
    expect(body.details).toContain("limit:");
    expect(body.details).toContain("at most 3");
    expect(mocks.limitSpy).not.toHaveBeenCalled();
    expect(mocks.offsetSpy).not.toHaveBeenCalled();
  });

  it("still pages a request inside the configured cap", async () => {
    app = Fastify();
    await auditLogRoutes(app);
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/audit-log?page=2&limit=2",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ page: 2, limit: 2, total: 0, entries: [] });
    expect(mocks.limitSpy).toHaveBeenCalledWith(2);
    expect(mocks.offsetSpy).toHaveBeenCalledWith(2);
  });
});
