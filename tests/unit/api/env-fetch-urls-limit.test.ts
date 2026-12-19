/**
 * #4428: the fetch-urls URL count cap was a hardcoded 50 in `lib/ssrf.ts` and
 * the route schema, with no env override. The config here is deliberately not
 * the default, so a route that ignores MAX_URLS_PER_REQUEST fails the same
 * assertions.
 */
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/config.js")>();
  return { env: { ...actual.env, MAX_URLS_PER_REQUEST: 3 } };
});

// The permission gate is covered elsewhere (upload-preview-authorization).
vi.mock("../../../apps/api/src/permissions.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/permissions.js")>()),
  requireFileAccess: async (request: { user?: unknown }) =>
    request.user ?? { id: "test-user", role: "user" },
}));

// A rejected request never reaches these modules, but importing the route does.
vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    insert: () => ({ values: async () => {} }),
    delete: () => ({ where: async () => {} }),
  },
  pool: {},
  closeDb: async () => {},
  schema: { jobs: { id: "jobs.id" } },
}));
vi.mock("../../../apps/api/src/lib/object-storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../apps/api/src/lib/object-storage.js")>()),
  deletePrefix: async () => {},
  putObject: async () => {},
}));

import { loadEnv } from "../../../apps/api/src/lib/env.js";
import { registerErrorHandler } from "../../../apps/api/src/plugins/error-handler.js";
import {
  buildFetchUrlsSchema,
  registerFetchUrlsRoute,
} from "../../../apps/api/src/routes/fetch-urls.js";

const urls = (count: number) =>
  Array.from({ length: count }, (_, i) => `http://1.2.3.4:9999/img${i}.jpg`);

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("MAX_URLS_PER_REQUEST", () => {
  it("defaults to 50", () => {
    expect(loadEnv({}).MAX_URLS_PER_REQUEST).toBe(50);
  });

  it("accepts a request at the configured limit", () => {
    expect(buildFetchUrlsSchema(12).safeParse({ urls: urls(12) }).success).toBe(true);
  });

  it("names the configured limit in the validation error", () => {
    const parsed = buildFetchUrlsSchema(12).safeParse({ urls: urls(13) });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.message).toBe("Maximum 12 URLs per request");
  });

  it("lifts the cap when set to 0", () => {
    expect(buildFetchUrlsSchema(0).safeParse({ urls: urls(250) }).success).toBe(true);
  });

  it("route rejects a request over the env-configured limit", async () => {
    app = Fastify();
    registerErrorHandler(app);
    await registerFetchUrlsRoute(app);
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/fetch-urls",
      payload: { urls: urls(4) },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Maximum 3 URLs per request");
  });
});
