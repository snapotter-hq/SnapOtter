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
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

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
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(config.authEnabled).toBe(false);
    expect(config.anonymousRole).toBe("user");
    expect(config.anonymousPermissions).toContain("tools:use");
    expect(config.anonymousPermissions).not.toContain("settings:write");
    expect(config.libraryEnabled).toBe(false);
    expect(config.pipelinesEnabled).toBe(false);
    expect(config.apiKeysEnabled).toBe(false);
    expect(config.jobHistoryEnabled).toBe(false);
    expect(config.toolPresetsEnabled).toBe(false);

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
      pipelinesEnabled: boolean;
      apiKeysEnabled: boolean;
      jobHistoryEnabled: boolean;
      toolPresetsEnabled: boolean;
    };
    expect(config.anonymousRole).toBe("admin");
    expect(config.anonymousPermissions).toContain("settings:write");
    expect(config.libraryEnabled).toBe(true);
    expect(config.pipelinesEnabled).toBe(true);
    expect(config.apiKeysEnabled).toBe(true);
    expect(config.jobHistoryEnabled).toBe(true);
    expect(config.toolPresetsEnabled).toBe(true);

    const filesRes = await app.inject({ method: "GET", url: "/api/v1/files" });
    expect(filesRes.statusCode).toBe(200);
  });

  it("refuses the file library for a restricted anonymous role when auth is off", async () => {
    await becomeAnonymous("user");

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

  it("refuses result sharing for a restricted anonymous role when auth is off", async () => {
    await becomeAnonymous("user");

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/result-shares",
      payload: { jobId: randomUUID(), filename: "result.png", expiresIn: "24h" },
    });
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).code).toBe("FORBIDDEN");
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

describe("shared pipelines, API keys, and job control are off on a restricted anonymous role", () => {
  it("refuses every saved-pipeline route and schedule route with PIPELINES_DISABLED", async () => {
    await becomeAnonymous("user");
    const pipelineId = randomUUID();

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
    ]) {
      const res = await app.inject(request);
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(JSON.parse(res.body).code, `${request.method} ${request.url}`).toBe(
        "PIPELINES_DISABLED",
      );
    }
  });

  it("refuses every tool preset route with TOOL_PRESETS_DISABLED", async () => {
    await becomeAnonymous("user");
    const presetId = randomUUID();

    for (const request of [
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
    ]) {
      const res = await app.inject(request);
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(JSON.parse(res.body).code, `${request.method} ${request.url}`).toBe(
        "TOOL_PRESETS_DISABLED",
      );
    }
  });

  it("refuses API key list, create, and delete with API_KEYS_DISABLED", async () => {
    await becomeAnonymous("user");

    for (const request of [
      { method: "GET" as const, url: "/api/v1/api-keys" },
      { method: "POST" as const, url: "/api/v1/api-keys", payload: { name: "shared" } },
      { method: "DELETE" as const, url: `/api/v1/api-keys/${randomUUID()}` },
    ]) {
      const res = await app.inject(request);
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(JSON.parse(res.body).code, `${request.method} ${request.url}`).toBe(
        "API_KEYS_DISABLED",
      );
    }
  });

  it("refuses list, status, restore, inputs, and cancel for a job another visitor started, leaving it untouched", async () => {
    await becomeAnonymous("user");

    const { body, contentType } = createMultipartPayload([
      { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
      { name: "settings", content: JSON.stringify({ width: 64 }) },
    ]);
    const started = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/resize",
      headers: { "content-type": contentType },
      body,
    });
    expect(started.statusCode).toBe(200);
    const { jobId, downloadUrl } = JSON.parse(started.body) as {
      jobId: string;
      downloadUrl: string;
    };
    const [startedRow] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(startedRow?.inputRefs?.length ?? 0).toBeGreaterThan(0);

    // A fresh anonymous request has no session or cookie, standing in for a
    // second visitor who knows the first visitor's job id.
    for (const request of [
      { method: "GET" as const, url: "/api/v1/jobs" },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/restore` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/inputs/0` },
      { method: "GET" as const, url: `/api/v1/jobs/${jobId}/progress` },
      { method: "POST" as const, url: `/api/v1/jobs/${jobId}/cancel` },
    ]) {
      const res = await app.inject(request);
      expect(res.statusCode, `${request.method} ${request.url}`).toBe(403);
      expect(JSON.parse(res.body).code, `${request.method} ${request.url}`).toBe(
        "JOB_CONTROL_DISABLED",
      );
    }

    // The current run's own output download stays open by its unguessable id.
    const downloadRes = await app.inject({ method: "GET", url: downloadUrl });
    expect(downloadRes.statusCode).toBe(200);

    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(row?.status).toBe("completed");
  });

  it("lets a restricted no-login visitor watch only the job it started, with its progress capability", async () => {
    await becomeAnonymous("user");
    const originalSyncWait = env.SYNC_WAIT_MS;
    env.SYNC_WAIT_MS = 1;
    let startedJobId: string | null = null;
    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
        { name: "settings", content: JSON.stringify({ width: 64 }) },
      ]);
      const started = await app.inject({
        method: "POST",
        url: "/api/v1/tools/image/resize",
        headers: { "content-type": contentType },
        body,
      });
      expect(started.statusCode, started.body).toBe(202);
      const accepted = JSON.parse(started.body) as { jobId: string; progressUrl: string };
      startedJobId = accepted.jobId;
      expect(accepted.progressUrl).toMatch(/^\/api\/v1\/jobs\/.+\/progress\?token=[A-Za-z0-9_-]+$/);

      const ownStream = await app.inject({ method: "GET", url: accepted.progressUrl });
      expect(ownStream.statusCode).toBe(200);
      expect(ownStream.body).toContain(`"jobId":"${accepted.jobId}"`);

      const bareStream = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${accepted.jobId}/progress`,
      });
      expect(bareStream.statusCode).toBe(403);
      expect(JSON.parse(bareStream.body).code).toBe("JOB_CONTROL_DISABLED");

      const tampered = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${accepted.jobId}/progress?token=${"a".repeat(43)}`,
      });
      expect(tampered.statusCode).toBe(403);
      expect(JSON.parse(tampered.body).code).toBe("JOB_CONTROL_DISABLED");

      const token = new URL(accepted.progressUrl, "http://x").searchParams.get("token");
      const crossJob = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${randomUUID()}/progress?token=${token}`,
      });
      expect(crossJob.statusCode).toBe(403);
      expect(JSON.parse(crossJob.body).code).toBe("JOB_CONTROL_DISABLED");
    } finally {
      env.SYNC_WAIT_MS = originalSyncWait;
      if (startedJobId) {
        await db.delete(schema.jobs).where(eq(schema.jobs.id, startedJobId));
      }
    }
  });
});

describe("unrestricted no-login and auth-enabled instances keep shared surfaces", () => {
  it("keeps pipelines, API keys, and job history working for the admin anonymous role", async () => {
    await becomeAnonymous("admin");
    const pipelineName = `admin-pipeline-${randomUUID().slice(0, 8)}`;
    const jobId = `admin-anon-job-${randomUUID()}`;
    const uploadKey = `uploads/${jobId}/input.png`;
    const sampleBytes = Buffer.from("admin-anonymous-input");
    await putObject(uploadKey, sampleBytes);
    await db.insert(schema.jobs).values({
      id: jobId,
      userId: "anonymous",
      type: "single",
      status: "completed",
      inputRefs: [uploadKey],
      progress: {
        percent: 100,
        result: { downloadUrl: `/api/v1/download/${jobId}/output.png` },
      },
      completedAt: new Date(),
    });

    try {
      const saveRes = await app.inject({
        method: "POST",
        url: "/api/v1/pipeline/save",
        payload: {
          name: pipelineName,
          steps: [{ toolId: "resize", settings: { width: 64 } }],
        },
      });
      expect(saveRes.statusCode, saveRes.body).toBe(201);
      const saved = JSON.parse(saveRes.body) as { id: string; name: string };

      const listRes = await app.inject({ method: "GET", url: "/api/v1/pipeline/list" });
      expect(listRes.statusCode).toBe(200);
      expect(
        (JSON.parse(listRes.body) as { pipelines: Array<{ id: string }> }).pipelines.some(
          (pipeline) => pipeline.id === saved.id,
        ),
      ).toBe(true);

      const keysRes = await app.inject({ method: "GET", url: "/api/v1/api-keys" });
      expect(keysRes.statusCode).toBe(200);

      const jobsRes = await app.inject({ method: "GET", url: "/api/v1/jobs" });
      expect(jobsRes.statusCode).toBe(200);
      expect(
        (JSON.parse(jobsRes.body) as { jobs: Array<{ jobId: string }> }).jobs.some(
          (job) => job.jobId === jobId,
        ),
      ).toBe(true);
      const restoreRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/restore`,
      });
      expect(restoreRes.statusCode).toBe(200);
      const inputRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/inputs/0`,
      });
      expect(inputRes.statusCode).toBe(200);
      expect(inputRes.rawPayload).toEqual(sampleBytes);
      const statusRes = await app.inject({ method: "GET", url: `/api/v1/jobs/${jobId}` });
      expect(statusRes.statusCode).toBe(200);
      const cancelRes = await app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/cancel`,
      });
      expect(cancelRes.statusCode).toBe(200);
    } finally {
      await db.delete(schema.pipelines).where(eq(schema.pipelines.name, pipelineName));
      await db.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
      await deletePrefix(`uploads/${jobId}/`).catch(() => {});
    }
  });

  it("keeps tool presets working for the admin anonymous role", async () => {
    await becomeAnonymous("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tool-presets",
      payload: {
        toolId: "resize",
        name: `admin-preset-${randomUUID().slice(0, 8)}`,
        settings: { width: 64 },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const preset = JSON.parse(created.body).preset as { id: string };

    try {
      const list = await app.inject({
        method: "GET",
        url: "/api/v1/tool-presets?toolId=resize",
      });
      expect(list.statusCode).toBe(200);
      expect(
        (JSON.parse(list.body) as { presets: Array<{ id: string }> }).presets.some(
          (row) => row.id === preset.id,
        ),
      ).toBe(true);

      const renamed = await app.inject({
        method: "PATCH",
        url: `/api/v1/tool-presets/${preset.id}`,
        payload: { name: "renamed" },
      });
      expect(renamed.statusCode).toBe(200);

      const deleted = await app.inject({
        method: "DELETE",
        url: `/api/v1/tool-presets/${preset.id}`,
      });
      expect(deleted.statusCode).toBe(200);
    } finally {
      await db.delete(schema.toolPresets).where(eq(schema.toolPresets.id, preset.id));
    }
  });

  it("keeps pipelines, API keys, and job history working when auth is enabled", async () => {
    env.AUTH_ENABLED = true;
    const token = await loginAsAdmin(app);
    const authHeaders = { authorization: `Bearer ${token}` };
    const pipelineName = `auth-pipeline-${randomUUID().slice(0, 8)}`;
    const jobId = `auth-job-${randomUUID()}`;
    const uploadKey = `uploads/${jobId}/input.png`;
    const sampleBytes = Buffer.from("auth-enabled-input");
    await putObject(uploadKey, sampleBytes);
    await db.insert(schema.jobs).values({
      id: jobId,
      userId: null,
      type: "single",
      status: "completed",
      inputRefs: [uploadKey],
      progress: {
        percent: 100,
        result: { downloadUrl: `/api/v1/download/${jobId}/output.png` },
      },
      completedAt: new Date(),
    });

    try {
      const configRes = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
      const config = JSON.parse(configRes.body) as {
        pipelinesEnabled: boolean;
        apiKeysEnabled: boolean;
        jobHistoryEnabled: boolean;
      };
      expect(config.pipelinesEnabled).toBe(true);
      expect(config.apiKeysEnabled).toBe(true);
      expect(config.jobHistoryEnabled).toBe(true);

      const saveRes = await app.inject({
        method: "POST",
        url: "/api/v1/pipeline/save",
        headers: authHeaders,
        payload: {
          name: pipelineName,
          steps: [{ toolId: "resize", settings: { width: 64 } }],
        },
      });
      expect(saveRes.statusCode, saveRes.body).toBe(201);

      const listRes = await app.inject({
        method: "GET",
        url: "/api/v1/pipeline/list",
        headers: authHeaders,
      });
      expect(listRes.statusCode).toBe(200);

      const keysRes = await app.inject({
        method: "GET",
        url: "/api/v1/api-keys",
        headers: authHeaders,
      });
      expect(keysRes.statusCode).toBe(200);

      const jobsRes = await app.inject({
        method: "GET",
        url: "/api/v1/jobs",
        headers: authHeaders,
      });
      expect(jobsRes.statusCode).toBe(200);
      expect(
        (JSON.parse(jobsRes.body) as { jobs: Array<{ jobId: string }> }).jobs.some(
          (job) => job.jobId === jobId,
        ),
      ).toBe(true);
      const restoreRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/restore`,
        headers: authHeaders,
      });
      expect(restoreRes.statusCode).toBe(200);
      const inputRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/inputs/0`,
        headers: authHeaders,
      });
      expect(inputRes.statusCode).toBe(200);
      expect(inputRes.rawPayload).toEqual(sampleBytes);
      const statusRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}`,
        headers: authHeaders,
      });
      expect(statusRes.statusCode).toBe(200);
      const cancelRes = await app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/cancel`,
        headers: authHeaders,
      });
      expect(cancelRes.statusCode).toBe(200);
    } finally {
      await db.delete(schema.pipelines).where(eq(schema.pipelines.name, pipelineName));
      await db.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
      await deletePrefix(`uploads/${jobId}/`).catch(() => {});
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

  it("still runs a tool and records it against the anonymous row", async () => {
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
