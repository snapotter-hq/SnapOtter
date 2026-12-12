import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { ensureAnonymousUser } from "../../../apps/api/src/plugins/auth.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import { buildTestApp, createMultipartPayload, type TestApp } from "../test-server.js";

/**
 * AUTH_ENABLED=false used to mean "every visitor is admin". #778 turns the
 * anonymous role into configuration: a restricted role runs tools with no
 * settings writes and no shared library, while the admin default stays
 * byte-for-byte compatible with the old mode.
 */

const PNG = readFixture(fixtures.image.base.png200);

const original = { auth: env.AUTH_ENABLED, role: env.ANONYMOUS_ROLE };

let testApp: TestApp;
let app: TestApp["app"];

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
});

afterEach(async () => {
  env.AUTH_ENABLED = original.auth;
  env.ANONYMOUS_ROLE = original.role;
  await ensureAnonymousUser();
});

afterAll(async () => {
  await testApp.cleanup();
});

async function becomeAnonymous(role: string): Promise<void> {
  env.AUTH_ENABLED = false;
  env.ANONYMOUS_ROLE = role;
  await ensureAnonymousUser();
}

describe("anonymous role from config", () => {
  it("seeds the anonymous row with the configured role instead of admin", async () => {
    await becomeAnonymous("user");

    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, "anonymous"));
    expect(row?.role).toBe("user");
  });

  it("updates an existing anonymous row when the role changes", async () => {
    await becomeAnonymous("admin");
    await becomeAnonymous("editor");

    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, "anonymous"));
    expect(row?.role).toBe("editor");
  });

  it("reports the role and its real permissions in the public config and the session", async () => {
    await becomeAnonymous("user");

    const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
    expect(configRes.statusCode).toBe(200);
    const config = JSON.parse(configRes.body) as {
      authEnabled: boolean;
      anonymousRole: string;
      anonymousPermissions: string[];
      libraryEnabled: boolean;
    };
    expect(config.authEnabled).toBe(false);
    expect(config.anonymousRole).toBe("user");
    expect(config.anonymousPermissions).toContain("tools:use");
    expect(config.anonymousPermissions).not.toContain("settings:write");
    expect(config.libraryEnabled).toBe(false);

    const sessionRes = await app.inject({ method: "GET", url: "/api/auth/session" });
    expect(sessionRes.statusCode).toBe(200);
    const session = JSON.parse(sessionRes.body) as {
      user: { role: string; permissions: string[] };
    };
    expect(session.user.role).toBe("user");
    expect(session.user.permissions).toContain("files:own");
    expect(session.user.permissions).not.toContain("settings:write");
  });

  it("keeps the admin default: config still reports the library and admin permissions", async () => {
    await becomeAnonymous("admin");

    const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
    const config = JSON.parse(configRes.body) as {
      anonymousRole: string;
      anonymousPermissions: string[];
      libraryEnabled: boolean;
    };
    expect(config.anonymousRole).toBe("admin");
    expect(config.anonymousPermissions).toContain("settings:write");
    expect(config.libraryEnabled).toBe(true);

    const filesRes = await app.inject({ method: "GET", url: "/api/v1/files" });
    expect(filesRes.statusCode).toBe(200);
  });
});

describe("settings API follows the anonymous role's permission", () => {
  it("lets the user role read settings and refuses the write", async () => {
    await becomeAnonymous("user");

    const readRes = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(readRes.statusCode).toBe(200);

    const writeRes = await app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      payload: { defaultToolView: "fullscreen" },
    });
    expect(writeRes.statusCode).toBe(403);
  });

  it("refuses settings reads for a role without settings:read", async () => {
    const roleName = `no-settings-${randomUUID().slice(0, 8)}`;
    await db.insert(schema.roles).values({
      id: randomUUID(),
      name: roleName,
      permissions: ["tools:use", "files:own"],
      isBuiltin: false,
    });

    try {
      await becomeAnonymous(roleName);

      const readRes = await app.inject({ method: "GET", url: "/api/v1/settings" });
      expect(readRes.statusCode).toBe(403);
    } finally {
      env.AUTH_ENABLED = original.auth;
      env.ANONYMOUS_ROLE = original.role;
      await ensureAnonymousUser();
      await db.delete(schema.roles).where(eq(schema.roles.name, roleName));
    }
  });
});

describe("file library is off on a restricted anonymous role", () => {
  it("refuses list, download, and save-result before resolving a file", async () => {
    await becomeAnonymous("user");

    const listRes = await app.inject({ method: "GET", url: "/api/v1/files" });
    expect(listRes.statusCode).toBe(403);
    expect(JSON.parse(listRes.body).code).toBe("FILE_LIBRARY_DISABLED");

    const downloadRes = await app.inject({
      method: "GET",
      url: `/api/v1/files/${randomUUID()}/download`,
    });
    expect(downloadRes.statusCode).toBe(403);
    expect(JSON.parse(downloadRes.body).code).toBe("FILE_LIBRARY_DISABLED");

    const saveRes = await app.inject({
      method: "POST",
      url: "/api/v1/files/save-result",
      payload: {},
    });
    expect(saveRes.statusCode).toBe(403);
    expect(JSON.parse(saveRes.body).code).toBe("FILE_LIBRARY_DISABLED");
  });

  it("still stages tool input through /api/v1/upload and runs the tool", async () => {
    await becomeAnonymous("user");

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 64 }) },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType },
      body,
    });
    expect(res.statusCode).toBe(200);
    const result = JSON.parse(res.body) as { jobId: string; downloadUrl: string };
    expect(result.downloadUrl).toBeDefined();

    // The anonymous row is a real FK target, and the run is recorded against it.
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, result.jobId));
    expect(job?.userId).toBe("anonymous");

    const downloadRes = await app.inject({ method: "GET", url: result.downloadUrl });
    expect(downloadRes.statusCode).toBe(200);
  });
});
