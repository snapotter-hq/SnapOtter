import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { ensureAnonymousUser } from "../../../apps/api/src/plugins/auth.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

/**
 * AUTH_ENABLED=optional (#132): a visitor uses the app as the configured
 * anonymous user with no login screen, a visible sign-in entry upgrades the
 * same browser to a real account, and logging out drops back to anonymous
 * instead of locking the app.
 */

const PNG = readFixture(fixtures.image.base.png200);

const original = {
  auth: env.AUTH_ENABLED,
  mode: env.AUTH_MODE,
  role: env.ANONYMOUS_ROLE,
};

let testApp: TestApp;
let app: TestApp["app"];

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
});

afterEach(async () => {
  env.AUTH_ENABLED = original.auth;
  env.AUTH_MODE = original.mode;
  env.ANONYMOUS_ROLE = original.role;
  await ensureAnonymousUser();
});

afterAll(async () => {
  await testApp.cleanup();
});

async function becomeOptional(role = "user"): Promise<void> {
  env.AUTH_ENABLED = true;
  env.AUTH_MODE = "optional";
  env.ANONYMOUS_ROLE = role;
  await ensureAnonymousUser();
}

describe("optional mode is visible to the web app", () => {
  it("reports authEnabled, authOptional, the anonymous role, and no shared library", async () => {
    await becomeOptional("user");

    const res = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
    expect(res.statusCode).toBe(200);
    const config = JSON.parse(res.body) as {
      authEnabled: boolean;
      authOptional: boolean;
      anonymousRole: string;
      anonymousPermissions: string[];
      libraryEnabled: boolean;
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
    };
    expect(config.authEnabled).toBe(true);
    expect(config.authOptional).toBe(true);
    expect(config.anonymousRole).toBe("user");
    expect(config.anonymousPermissions).toContain("tools:use");
    expect(config.anonymousPermissions).not.toContain("settings:write");
    expect(config.libraryEnabled).toBe(false);
    // Optional auth is still an auth-enabled instance: #6115 only withholds
    // shared surfaces on AUTH_ENABLED=false.
    expect(config.pipelinesEnabled).toBe(true);
    expect(config.apiKeysEnabled).toBe(true);
    expect(config.jobHistoryEnabled).toBe(true);
  });

  it("keeps the anonymous-admin library behavior when ANONYMOUS_ROLE is admin", async () => {
    await becomeOptional("admin");

    const res = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
    const config = JSON.parse(res.body) as { libraryEnabled: boolean };
    expect(config.libraryEnabled).toBe(true);
  });
});

describe("anonymous access without a session", () => {
  it("runs the anonymous role's permissions with no token", async () => {
    await becomeOptional("user");

    const read = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(read.statusCode).toBe(200);

    const write = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { defaultToolView: "fullscreen" },
    });
    expect(write.statusCode).toBe(403);
  });

  it("refuses the shared library for a restricted anonymous role", async () => {
    await becomeOptional("user");

    const res = await app.inject({ method: "GET", url: "/api/v1/files" });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).code).toBe("FILE_LIBRARY_DISABLED");
  });

  it("runs a tool and records it against the anonymous row", async () => {
    await becomeOptional("user");

    const { body, contentType } = createMultipart(64);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body) as { jobId: string; downloadUrl: string };
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, result.jobId));
    expect(job?.userId).toBe("anonymous");
  });

  it("still answers 401 from the session endpoint until someone signs in", async () => {
    await becomeOptional("user");
    const res = await app.inject({ method: "GET", url: "/api/auth/session" });
    expect(res.statusCode).toBe(401);
  });
});

describe("signing in upgrades the same browser", () => {
  it("moves from anonymous to the admin session and its permissions", async () => {
    await becomeOptional("user");

    const before = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(before.statusCode).toBe(200);

    const token = await loginAsAdmin(app);

    const sessionRes = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(sessionRes.statusCode).toBe(200);
    const session = JSON.parse(sessionRes.body) as {
      user: { username: string; role: string; permissions: string[] };
    };
    expect(session.user.username).toBe("admin");
    expect(session.user.role).toBe("admin");
    expect(session.user.permissions).toContain("settings:write");

    const write = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { authorization: `Bearer ${token}` },
      payload: { defaultToolView: "fullscreen" },
    });
    expect(write.statusCode).toBe(200);
  });

  it("drops back to anonymous access after logout instead of locking the app", async () => {
    await becomeOptional("user");
    const token = await loginAsAdmin(app);

    const out = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out.statusCode).toBe(200);

    const expired = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(expired.statusCode).toBe(401);

    // The same browser still reaches the API as the anonymous user.
    const anonymous = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(anonymous.statusCode).toBe(200);
  });

  it("falls back to anonymous for an expired or unknown session token", async () => {
    await becomeOptional("user");

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { authorization: "Bearer not-a-session" },
    });
    expect(res.statusCode).toBe(200);
  });
});

function createMultipart(width: number): { body: Buffer; contentType: string } {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    { name: "settings", content: JSON.stringify({ width }) },
  ]);
  return { body, contentType };
}
