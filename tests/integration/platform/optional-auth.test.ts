import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { deletePrefix, putObject } from "../../../apps/api/src/lib/object-storage.js";
import { ensureAnonymousUser } from "../../../apps/api/src/plugins/auth.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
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
      toolPresetsEnabled: boolean;
    };
    expect(config.authEnabled).toBe(true);
    expect(config.authOptional).toBe(true);
    expect(config.anonymousRole).toBe("user");
    expect(config.anonymousPermissions).toContain("tools:use");
    expect(config.anonymousPermissions).not.toContain("settings:write");
    expect(config.libraryEnabled).toBe(false);
    // Optional auth shares the anonymous identity until someone signs in, so
    // the restricted anonymous role withholds the same surfaces as auth-off
    // (#6115, #6416).
    expect(config.pipelinesEnabled).toBe(false);
    expect(config.apiKeysEnabled).toBe(false);
    expect(config.jobHistoryEnabled).toBe(false);
    expect(config.toolPresetsEnabled).toBe(false);
  });

  it("keeps the anonymous-admin surfaces when ANONYMOUS_ROLE is admin", async () => {
    await becomeOptional("admin");

    const res = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
    const config = JSON.parse(res.body) as {
      libraryEnabled: boolean;
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(config.libraryEnabled).toBe(true);
    expect(config.pipelinesEnabled).toBe(true);
    expect(config.apiKeysEnabled).toBe(true);
    expect(config.jobHistoryEnabled).toBe(true);
    expect(config.toolPresetsEnabled).toBe(true);

    for (const url of ["/api/v1/pipeline/list", "/api/v1/api-keys", "/api/v1/jobs"]) {
      const surface = await app.inject({ method: "GET", url });
      expect(surface.statusCode, url).toBe(200);
    }
  });
});

describe("shared surfaces on an optional-auth instance", () => {
  it("withholds pipelines, API keys, and job control from a restricted anonymous visitor", async () => {
    await becomeOptional("user");
    const pipelineId = randomUUID();
    const jobId = randomUUID();
    const presetId = randomUUID();

    for (const request of [
      { method: "GET" as const, url: "/api/v1/pipeline/list" },
      {
        method: "POST" as const,
        url: "/api/v1/pipeline/save",
        payload: {
          name: "shared",
          steps: [{ toolId: "resize", settings: { width: 64 } }],
        },
      },
      { method: "GET" as const, url: `/api/v1/pipeline/${pipelineId}` },
      {
        method: "PUT" as const,
        url: `/api/v1/pipeline/${pipelineId}`,
        payload: {
          name: "renamed",
          steps: [{ toolId: "resize", settings: { width: 64 } }],
        },
      },
      { method: "DELETE" as const, url: `/api/v1/pipeline/${pipelineId}` },
      { method: "GET" as const, url: "/api/v1/schedules" },
      { method: "POST" as const, url: "/api/v1/schedules", payload: { name: "shared" } },
      { method: "PATCH" as const, url: `/api/v1/schedules/${randomUUID()}`, payload: {} },
      { method: "DELETE" as const, url: `/api/v1/schedules/${randomUUID()}` },
      { method: "POST" as const, url: `/api/v1/schedules/${randomUUID()}/run` },
      { method: "GET" as const, url: "/api/v1/api-keys" },
      { method: "POST" as const, url: "/api/v1/api-keys", payload: { name: "shared" } },
      { method: "DELETE" as const, url: `/api/v1/api-keys/${randomUUID()}` },
      { method: "GET" as const, url: "/api/v1/tool-presets?toolId=resize" },
      {
        method: "POST" as const,
        url: "/api/v1/tool-presets",
        payload: { toolId: "resize", name: "shared", settings: { width: 64 } },
      },
      {
        method: "PATCH" as const,
        url: `/api/v1/tool-presets/${presetId}`,
        payload: { name: "stolen" },
      },
      { method: "DELETE" as const, url: `/api/v1/tool-presets/${presetId}` },
      { method: "GET" as const, url: "/api/v1/jobs" },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/restore` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/inputs/0` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/progress` },
      { method: "POST" as const, url: `/api/v1/jobs/${jobId}/cancel` },
    ]) {
      const res = await app.inject(request);
      const expected = request.url.includes("/api-keys")
        ? "API_KEYS_DISABLED"
        : request.url.includes("/api/v1/jobs")
          ? "JOB_CONTROL_DISABLED"
          : request.url.includes("/api/v1/tool-presets")
            ? "TOOL_PRESETS_DISABLED"
            : "PIPELINES_DISABLED";
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(JSON.parse(res.body).code, `${request.method} ${request.url}`).toBe(expected);
    }
  });

  it("keeps pipelines, API keys, and job control for a signed-in session on the same instance", async () => {
    await becomeOptional("user");
    const token = await loginAsAdmin(app);
    const headers = { authorization: `Bearer ${token}` };

    const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth", headers });
    expect(configRes.statusCode).toBe(200);
    expect(configRes.headers["cache-control"]).toBe("private, no-store");
    expect(configRes.headers.vary).toContain("Authorization");
    const config = JSON.parse(configRes.body) as {
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(config.pipelinesEnabled).toBe(true);
    expect(config.apiKeysEnabled).toBe(true);
    expect(config.jobHistoryEnabled).toBe(true);
    expect(config.toolPresetsEnabled).toBe(true);

    for (const url of ["/api/v1/pipeline/list", "/api/v1/api-keys", "/api/v1/jobs"]) {
      const res = await app.inject({ method: "GET", url, headers });
      expect(res.statusCode, url).toBe(200);
    }

    const adminPreset = await app.inject({
      method: "POST",
      url: "/api/v1/tool-presets",
      headers,
      payload: { toolId: "resize", name: "admin preset", settings: { width: 64 } },
    });
    expect(adminPreset.statusCode).toBe(201);
    const adminPresetId = (JSON.parse(adminPreset.body) as { preset: { id: string } }).preset.id;
    const adminPresetList = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=resize",
      headers,
    });
    expect(adminPresetList.statusCode).toBe(200);
    expect(
      (JSON.parse(adminPresetList.body) as { presets: Array<{ id: string }> }).presets.some(
        (row) => row.id === adminPresetId,
      ),
    ).toBe(true);
    const adminPresetDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/tool-presets/${adminPresetId}`,
      headers,
    });
    expect(adminPresetDelete.statusCode).toBe(200);

    const { token: userToken } = await createUserAndLogin(
      app,
      `optional-user-${randomUUID().slice(0, 8)}`,
      "user",
    );
    const userHeaders = { authorization: `Bearer ${userToken}` };
    const userConfigRes = await app.inject({
      method: "GET",
      url: "/api/v1/config/auth",
      headers: userHeaders,
    });
    const userConfig = JSON.parse(userConfigRes.body) as {
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(userConfig.pipelinesEnabled).toBe(true);
    expect(userConfig.apiKeysEnabled).toBe(true);
    expect(userConfig.jobHistoryEnabled).toBe(true);
    expect(userConfig.toolPresetsEnabled).toBe(true);
    for (const url of ["/api/v1/pipeline/list", "/api/v1/api-keys", "/api/v1/jobs"]) {
      const res = await app.inject({ method: "GET", url, headers: userHeaders });
      expect(res.statusCode, `${url} as signed-in user`).toBe(200);
    }

    const userPreset = await app.inject({
      method: "POST",
      url: "/api/v1/tool-presets",
      headers: userHeaders,
      payload: { toolId: "resize", name: "user preset", settings: { width: 64 } },
    });
    expect(userPreset.statusCode).toBe(201);
    const userPresetId = (JSON.parse(userPreset.body) as { preset: { id: string } }).preset.id;
    const userPresetList = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=resize",
      headers: userHeaders,
    });
    expect(userPresetList.statusCode).toBe(200);
    const userPresetDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/tool-presets/${userPresetId}`,
      headers: userHeaders,
    });
    expect(userPresetDelete.statusCode).toBe(200);
  });

  it("keeps the file library for a signed-in session on the same instance", async () => {
    await becomeOptional("user");
    const { token } = await createUserAndLogin(
      app,
      `optional-library-${randomUUID().slice(0, 8)}`,
      "user",
    );
    const headers = { authorization: `Bearer ${token}` };

    const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth", headers });
    expect(configRes.statusCode).toBe(200);
    expect((JSON.parse(configRes.body) as { libraryEnabled: boolean }).libraryEnabled).toBe(true);

    const listRes = await app.inject({ method: "GET", url: "/api/v1/files", headers });
    expect(listRes.statusCode).toBe(200);

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "optional-library.png", contentType: "image/png", content: PNG },
    ]);
    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/v1/files/upload",
      headers: { ...headers, "content-type": contentType },
      body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = JSON.parse(uploadRes.body) as { files: Array<{ id: string }> };
    const fileId = uploaded.files[0]?.id;
    expect(fileId).toBeTruthy();

    const previewRes = await app.inject({
      method: "GET",
      url: `/api/v1/files/${fileId}/preview`,
      headers,
    });
    // PNG has no preview encoder; the point is the library gate let the request
    // through to the type check instead of answering FILE_LIBRARY_DISABLED.
    expect(previewRes.statusCode).toBe(400);
  });

  it("refuses result sharing for the restricted anonymous visitor on the same instance", async () => {
    await becomeOptional("user");

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/result-shares",
      payload: { jobId: randomUUID(), filename: "result.png", expiresIn: "24h" },
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).code).toBe("FORBIDDEN");
  });

  it("keeps result sharing for a signed-in session on the same instance", async () => {
    await becomeOptional("user");
    const { token, userId } = await createUserAndLogin(
      app,
      `optional-sharing-${randomUUID().slice(0, 8)}`,
      "user",
    );
    const headers = { authorization: `Bearer ${token}` };
    const jobId = randomUUID();
    const outputKey = `outputs/${jobId}/result.png`;
    await db.insert(schema.jobs).values({
      id: jobId,
      userId,
      toolId: "resize",
      type: "tool",
      status: "completed",
      outputRefs: [outputKey],
      completedAt: new Date(),
    });
    await putObject(outputKey, PNG);
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/result-shares",
        headers,
        payload: { jobId, filename: "result.png", expiresIn: "24h" },
      });
      expect(res.statusCode).toBe(201);
      expect(JSON.parse(res.body).token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } finally {
      await db
        .delete(schema.resultShares)
        .where(eq(schema.resultShares.jobId, jobId))
        .catch(() => {});
      await db
        .delete(schema.jobs)
        .where(eq(schema.jobs.id, jobId))
        .catch(() => {});
      await deletePrefix(`outputs/${jobId}/`).catch(() => {});
    }
  });

  it("treats an expired or unknown token as the restricted anonymous visitor", async () => {
    await becomeOptional("user");
    const headers = { authorization: "Bearer not-a-session" };

    const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth", headers });
    expect(configRes.statusCode).toBe(200);
    const config = JSON.parse(configRes.body) as {
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(config.pipelinesEnabled).toBe(false);
    expect(config.apiKeysEnabled).toBe(false);
    expect(config.jobHistoryEnabled).toBe(false);
    expect(config.toolPresetsEnabled).toBe(false);

    const listRes = await app.inject({ method: "GET", url: "/api/v1/pipeline/list", headers });
    expect(listRes.statusCode).toBe(403);
    expect(JSON.parse(listRes.body).code).toBe("PIPELINES_DISABLED");

    const presetsRes = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=resize",
      headers,
    });
    expect(presetsRes.statusCode).toBe(403);
    expect(JSON.parse(presetsRes.body).code).toBe("TOOL_PRESETS_DISABLED");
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

    const preview = await app.inject({
      method: "GET",
      url: `/api/v1/files/${randomUUID()}/preview`,
    });
    expect(preview.statusCode).toBe(403);
    expect(JSON.parse(preview.body).code).toBe("FILE_LIBRARY_DISABLED");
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
