import { readFileSync } from "node:fs";
import path from "node:path";
import { FEATURE_BUNDLES, type FeatureBundleState, type Permission } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { matchDemoRoute } from "../../../apps/demo/src/mock-api.js";

const ALL_ADMIN_PERMISSIONS: Record<Permission, true> = {
  "tools:use": true,
  "files:own": true,
  "files:all": true,
  "apikeys:own": true,
  "apikeys:all": true,
  "pipelines:own": true,
  "pipelines:all": true,
  "settings:read": true,
  "settings:write": true,
  "users:manage": true,
  "teams:manage": true,
  "features:manage": true,
  "system:health": true,
  "audit:read": true,
  "compliance:manage": true,
  "webhooks:manage": true,
  "security:manage": true,
};
const EXPECTED_ADMIN_PERMISSIONS = Object.keys(ALL_ADMIN_PERMISSIONS) as Permission[];
const EXPECTED_EDITOR_PERMISSIONS: Permission[] = [
  "tools:use",
  "files:own",
  "files:all",
  "apikeys:own",
  "pipelines:own",
  "pipelines:all",
  "settings:read",
];
const EXPECTED_USER_PERMISSIONS: Permission[] = [
  "tools:use",
  "files:own",
  "apikeys:own",
  "pipelines:own",
  "settings:read",
];

const packageJson = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"),
) as { version: string };
const featureManifest = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "docker/feature-manifest.json"), "utf8"),
) as {
  bundles: {
    ocr: {
      targets: Record<string, { compressedSizeEstimate: number; extractedSizeEstimate: number }>;
    };
  };
};

async function readJson(response: Response): Promise<unknown> {
  return response.json();
}

describe("demo mock API", () => {
  it("derives every feature bundle from the shared catalogue", async () => {
    const response = matchDemoRoute("/api/v1/features", "GET");
    const data = (await readJson(response as Response)) as { bundles: FeatureBundleState[] };
    const shared = Object.values(FEATURE_BUNDLES);

    expect(data.bundles.length).toBeGreaterThanOrEqual(6);
    expect(data.bundles.map((bundle) => bundle.id)).toEqual(shared.map((bundle) => bundle.id));

    for (const bundle of data.bundles) {
      const expected = FEATURE_BUNDLES[bundle.id];
      expect(expected).toBeDefined();
      expect(bundle).toMatchObject({
        id: expected.id,
        name: expected.name,
        description: expected.description,
        estimatedSize: expected.estimatedSize,
        enablesTools: expected.enablesTools,
        status: "installed",
        installedVersion: "1.0.0",
        progress: null,
        error: null,
      });
      // smokeImports is internal catalogue metadata, not part of the API shape.
      expect(bundle).not.toHaveProperty("smokeImports");
    }

    expect(data.bundles.map((bundle) => bundle.id)).toEqual(
      expect.arrayContaining(["inpaint-hq", "transcription"]),
    );
  });

  it("mirrors the built-in Fast tier and exact amd64 Accurate OCR estimates", async () => {
    const response = matchDemoRoute("/api/v1/features", "GET");
    const data = (await readJson(response as Response)) as {
      bundles: Array<{
        id: string;
        status?: string;
        installedVersion?: string;
        selectedTarget?: string;
        compatibility?: string;
        missingDownloadBytes?: number | null;
        healthyGeneration?: string;
        availableQualities?: string[];
        downloadBytes?: number;
        installedBytes?: number;
      }>;
    };
    const ocr = data.bundles.find((bundle) => bundle.id === "ocr");
    const target = featureManifest.bundles.ocr.targets["linux-amd64-cpu-py312"];

    expect(ocr).toMatchObject({
      status: "installed",
      installedVersion: "1.0.0",
      selectedTarget: "linux-amd64-cpu-py312",
      compatibility: "compatible",
      missingDownloadBytes: 0,
      healthyGeneration: "1.0.0-demo",
      availableQualities: ["fast", "balanced", "best"],
      downloadBytes: target.compressedSizeEstimate,
      installedBytes: target.extractedSizeEstimate,
    });
  });

  it("reports the same app version as the current package build", async () => {
    const response = matchDemoRoute("/api/v1/health", "GET");

    expect(response?.status).toBe(200);
    await expect(readJson(response as Response)).resolves.toMatchObject({
      status: "ok",
      version: packageJson.version,
    });
  });

  it("returns the full auth configuration shape consumed by the real web app", async () => {
    const response = matchDemoRoute("/api/v1/config/auth", "GET");

    expect(response?.status).toBe(200);
    await expect(readJson(response as Response)).resolves.toEqual({
      authEnabled: true,
      oidcEnabled: false,
      oidcProviderName: null,
      samlEnabled: false,
      samlProviderName: null,
      ssoEnforced: false,
    });
  });

  it("returns an authenticated admin session so the demo skips the login screen", async () => {
    const response = matchDemoRoute("/api/auth/session", "GET");
    expect(response?.status).toBe(200);
    const data = (await readJson(response as Response)) as {
      user: { role: string; mustChangePassword: boolean; permissions: string[] };
    };
    expect(data.user.role).toBe("admin");
    expect(data.user.mustChangePassword).toBe(false);
    expect(EXPECTED_ADMIN_PERMISSIONS).toHaveLength(17);
    expect(data.user.permissions).toEqual(EXPECTED_ADMIN_PERMISSIONS);
  });

  it("seeds built-in admin, editor, and user roles with full permission parity", async () => {
    const response = matchDemoRoute("/api/v1/roles", "GET");
    expect(response?.status).toBe(200);
    const data = (await readJson(response as Response)) as {
      roles: Array<{ name: string; isBuiltin: boolean; permissions: string[] }>;
    };
    const byName = new Map(data.roles.map((r) => [r.name, r]));

    expect(byName.get("admin")?.isBuiltin).toBe(true);
    expect(byName.get("admin")?.permissions).toEqual(EXPECTED_ADMIN_PERMISSIONS);

    expect(byName.get("editor")?.isBuiltin).toBe(true);
    expect(byName.get("editor")?.permissions).toEqual(EXPECTED_EDITOR_PERMISSIONS);

    expect(byName.get("user")?.isBuiltin).toBe(true);
    expect(byName.get("user")?.permissions).toEqual(EXPECTED_USER_PERMISSIONS);
  });

  // These lock in the exact response shapes the admin settings screens read.
  // A missing array here is what produced the "can't access property filter"
  // crash: the People tab calls /auth/users, and the mock used to answer only
  // /v1/users, so `data.users` was undefined and `users.filter()` threw.

  it("serves the People list at /auth/users with a populated users array", async () => {
    const response = matchDemoRoute("/api/auth/users", "GET");
    expect(response?.status).toBe(200);
    const data = (await readJson(response as Response)) as {
      users: Array<Record<string, unknown>>;
      maxUsers: number;
    };
    expect(Array.isArray(data.users)).toBe(true);
    expect(data.users.length).toBeGreaterThan(3);
    expect(typeof data.maxUsers).toBe("number");
    for (const user of data.users) {
      expect(typeof user.username).toBe("string");
      expect(typeof user.role).toBe("string");
      expect(typeof user.team).toBe("string");
      expect(typeof user.createdAt).toBe("string");
    }
  });

  it("serves teams, roles, and api keys as real arrays", async () => {
    const teams = (await readJson(matchDemoRoute("/api/v1/teams", "GET") as Response)) as {
      teams: unknown[];
    };
    const roles = (await readJson(matchDemoRoute("/api/v1/roles", "GET") as Response)) as {
      roles: unknown[];
    };
    const keys = (await readJson(matchDemoRoute("/api/v1/api-keys", "GET") as Response)) as {
      apiKeys: unknown[];
    };
    expect(Array.isArray(teams.teams)).toBe(true);
    expect(teams.teams.length).toBeGreaterThan(0);
    expect(Array.isArray(roles.roles)).toBe(true);
    expect(roles.roles.length).toBeGreaterThan(0);
    expect(Array.isArray(keys.apiKeys)).toBe(true);
    expect(keys.apiKeys.length).toBeGreaterThan(0);
  });

  it("paginates the audit log and honours the action filter", async () => {
    const page1 = (await readJson(
      matchDemoRoute("/api/v1/audit-log?page=1&limit=25", "GET") as Response,
    )) as { entries: unknown[]; total: number };
    expect(Array.isArray(page1.entries)).toBe(true);
    expect(page1.entries.length).toBeGreaterThan(0);
    expect(page1.entries.length).toBeLessThanOrEqual(25);
    expect(page1.total).toBeGreaterThanOrEqual(page1.entries.length);

    const filtered = (await readJson(
      matchDemoRoute("/api/v1/audit-log?page=1&limit=25&action=LOGIN_SUCCESS", "GET") as Response,
    )) as { entries: Array<{ action: string }> };
    for (const entry of filtered.entries) {
      expect(entry.action).toBe("LOGIN_SUCCESS");
    }
  });

  it("returns a complete usage payload with every array the dashboard maps", async () => {
    const usage = (await readJson(
      matchDemoRoute("/api/v1/admin/usage?days=30", "GET") as Response,
    )) as Record<string, unknown>;
    for (const key of ["jobsPerDay", "topTools", "perUser", "durations", "teamStorage"]) {
      expect(Array.isArray(usage[key])).toBe(true);
      expect((usage[key] as unknown[]).length).toBeGreaterThan(0);
    }
    const storage = usage.storage as { libraryBytes: string; libraryFiles: number };
    expect(typeof storage.libraryBytes).toBe("string");
    expect(typeof storage.libraryFiles).toBe("number");
  });

  it("exposes settings and preferences objects the settings tabs read", async () => {
    const settings = (await readJson(matchDemoRoute("/api/v1/settings", "GET") as Response)) as {
      settings: Record<string, string>;
    };
    expect(settings.settings.fileUploadLimitMb).toBeTruthy();
    expect(settings.settings.passwordMinLength).toBeTruthy();
    const prefs = (await readJson(matchDemoRoute("/api/v1/preferences", "GET") as Response)) as {
      preferences: Record<string, unknown>;
    };
    expect(typeof prefs.preferences).toBe("object");
  });

  it("creates an API key and returns the one-time raw key", async () => {
    const response = matchDemoRoute(
      "/api/v1/api-keys",
      "POST",
      JSON.stringify({ name: "Demo test key" }),
    );
    expect(response?.status).toBe(200);
    const data = (await readJson(response as Response)) as { key: string; name: string };
    expect(data.name).toBe("Demo test key");
    expect(data.key.startsWith("si_")).toBe(true);
  });

  it("adds a user via /auth/register so the People tab reload shows it", async () => {
    const created = matchDemoRoute(
      "/api/auth/register",
      "POST",
      JSON.stringify({ username: "test.newbie", role: "user", team: "Design" }),
    );
    expect(created?.status).toBe(200);
    const list = (await readJson(matchDemoRoute("/api/auth/users", "GET") as Response)) as {
      users: Array<{ username: string }>;
    };
    expect(list.users.some((u) => u.username === "test.newbie")).toBe(true);
  });

  it("disables file processing with a clear demo message", async () => {
    const response = matchDemoRoute("/api/v1/tools/compress-image", "POST", "{}");
    expect(response?.status).toBe(403);
    const data = (await readJson(response as Response)) as { error: string };
    expect(data.error).toContain("demo");
  });

  it("lists sample files in the library with the shape the page reads", async () => {
    const data = (await readJson(matchDemoRoute("/api/v1/files", "GET") as Response)) as {
      files: Array<{ id: string; originalName: string; mimeType: string; size: number }>;
      total: number;
    };
    expect(Array.isArray(data.files)).toBe(true);
    expect(data.files.length).toBeGreaterThan(3);
    expect(data.total).toBe(data.files.length);
    for (const file of data.files) {
      expect(typeof file.originalName).toBe("string");
      expect(typeof file.mimeType).toBe("string");
      expect(typeof file.size).toBe("number");
    }
  });

  it("filters the file library by the search query", async () => {
    const data = (await readJson(
      matchDemoRoute("/api/v1/files?search=mp4", "GET") as Response,
    )) as { files: Array<{ originalName: string }> };
    expect(data.files.length).toBeGreaterThan(0);
    for (const file of data.files) {
      expect(file.originalName.toLowerCase()).toContain("mp4");
    }
  });

  it("serves an SVG thumbnail for a file so the grid can render it", async () => {
    const list = (await readJson(matchDemoRoute("/api/v1/files", "GET") as Response)) as {
      files: Array<{ id: string }>;
    };
    const id = list.files[0].id;
    const thumb = matchDemoRoute(`/api/v1/files/${id}/thumbnail`, "GET");
    expect(thumb?.status).toBe(200);
    expect(thumb?.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(await (thumb as Response).text()).toContain("<svg");
  });

  it("returns file details with a version history", async () => {
    const details = (await readJson(
      matchDemoRoute("/api/v1/files/file_mockup", "GET") as Response,
    )) as {
      file: { id: string };
      versions: Array<{ version: number }>;
    };
    expect(details.file.id).toBe("file_mockup");
    expect(Array.isArray(details.versions)).toBe(true);
    expect(details.versions.length).toBeGreaterThan(0);
  });

  it("deletes files from the library so the page reflects the change", async () => {
    const del = matchDemoRoute("/api/v1/files", "DELETE", JSON.stringify({ ids: ["file_assets"] }));
    expect(del?.status).toBe(200);
    const data = (await readJson(del as Response)) as { deleted: number };
    expect(data.deleted).toBe(1);
    const list = (await readJson(matchDemoRoute("/api/v1/files", "GET") as Response)) as {
      files: Array<{ id: string }>;
    };
    expect(list.files.some((f) => f.id === "file_assets")).toBe(false);
  });

  it("saves, lists, renames, and deletes tool presets for the session", async () => {
    const created = matchDemoRoute(
      "/api/v1/tool-presets",
      "POST",
      JSON.stringify({
        toolId: "resize",
        name: "Demo preset",
        settings: { width: 1200, height: 630 },
      }),
    );
    expect(created?.status).toBe(201);
    const { preset } = (await readJson(created as Response)) as {
      preset: { id: string; name: string; settings: Record<string, unknown> };
    };
    expect(preset.settings).toEqual({ width: 1200, height: 630 });

    const listed = (await readJson(
      matchDemoRoute("/api/v1/tool-presets?toolId=resize", "GET") as Response,
    )) as { presets: Array<{ id: string }> };
    expect(listed.presets.some((row) => row.id === preset.id)).toBe(true);

    const renamed = (await readJson(
      matchDemoRoute(
        `/api/v1/tool-presets/${preset.id}`,
        "PATCH",
        JSON.stringify({ name: "Renamed in demo" }),
      ) as Response,
    )) as { preset: { name: string } };
    expect(renamed.preset.name).toBe("Renamed in demo");

    const deleted = matchDemoRoute(`/api/v1/tool-presets/${preset.id}`, "DELETE");
    expect(deleted?.status).toBe(200);
    const after = (await readJson(
      matchDemoRoute("/api/v1/tool-presets?toolId=resize", "GET") as Response,
    )) as { presets: Array<{ id: string }> };
    expect(after.presets.some((row) => row.id === preset.id)).toBe(false);
  });

  it("restores what the last delete removed so the Undo toast works (#5436)", async () => {
    matchDemoRoute("/api/v1/files", "DELETE", JSON.stringify({ ids: ["file_mockup"] }));
    const restored = matchDemoRoute(
      "/api/v1/files/restore",
      "POST",
      JSON.stringify({ ids: ["file_mockup"] }),
    );
    expect(restored?.status).toBe(200);
    expect(((await readJson(restored as Response)) as { restored: number }).restored).toBe(1);
    const list = (await readJson(matchDemoRoute("/api/v1/files", "GET") as Response)) as {
      files: Array<{ id: string }>;
    };
    expect(list.files.some((f) => f.id === "file_mockup")).toBe(true);
  });

  it("serves the pipeline builder list, tools, save, and delete routes", async () => {
    const initial = await readJson(matchDemoRoute("/api/v1/pipeline/list", "GET") as Response);
    expect(initial).toEqual({ pipelines: [] });

    const toolsRes = matchDemoRoute("/api/v1/pipeline/tools", "GET") as Response;
    expect(toolsRes.status).toBe(200);
    const { toolIds } = (await readJson(toolsRes)) as { toolIds: string[] };
    expect(toolIds).toContain("resize");
    expect(toolIds).toContain("compress");
    expect(toolIds).toContain("remove-background");
    expect(toolIds).not.toContain("info");
    expect(toolIds).not.toContain("erase-object");
    expect(toolIds).not.toContain("collage");
    expect(toolIds).not.toContain("compare");

    const saveRes = matchDemoRoute(
      "/api/v1/pipeline/save",
      "POST",
      JSON.stringify({
        name: "Web ready",
        description: "Resize and compress",
        steps: [
          { toolId: "resize", settings: { width: 800 } },
          { toolId: "compress", settings: { quality: 80 } },
        ],
      }),
    ) as Response;
    expect(saveRes.status).toBe(201);
    const saved = (await readJson(saveRes)) as {
      id: string;
      name: string;
      description: string | null;
      steps: Array<{ toolId: string; settings: Record<string, unknown> }>;
      createdAt: string;
    };
    expect(saved).toMatchObject({
      name: "Web ready",
      description: "Resize and compress",
      steps: [
        { toolId: "resize", settings: { width: 800 } },
        { toolId: "compress", settings: { quality: 80 } },
      ],
    });
    expect(typeof saved.createdAt).toBe("string");

    const afterSave = (await readJson(
      matchDemoRoute("/api/v1/pipeline/list", "GET") as Response,
    )) as { pipelines: Array<{ id: string }> };
    expect(afterSave.pipelines.some((p) => p.id === saved.id)).toBe(true);

    const delRes = matchDemoRoute(`/api/v1/pipeline/${saved.id}`, "DELETE") as Response;
    expect(delRes.status).toBe(200);
    const afterDelete = (await readJson(
      matchDemoRoute("/api/v1/pipeline/list", "GET") as Response,
    )) as { pipelines: Array<{ id: string }> };
    expect(afterDelete.pipelines.some((p) => p.id === saved.id)).toBe(false);

    const missing = matchDemoRoute("/api/v1/pipeline/pipe_missing", "DELETE") as Response;
    expect(missing.status).toBe(404);
  });

  it("rejects invalid pipeline definitions and disables pipeline runs", async () => {
    const invalid = matchDemoRoute(
      "/api/v1/pipeline/save",
      "POST",
      JSON.stringify({ name: "", steps: [] }),
    ) as Response;
    expect(invalid.status).toBe(400);

    for (const route of ["/api/v1/pipeline/execute", "/api/v1/pipeline/batch"]) {
      const res = matchDemoRoute(route, "POST") as Response;
      expect(res.status).toBe(403);
      const data = (await readJson(res)) as { error: string };
      expect(data.error).toContain("demo");
    }
  });
});

/**
 * The demo boots already signed in, so primeDemoAuth rewrites a /login or
 * /change-password url to the dashboard before the app reads it. The window
 * for that is narrower than it looks: App.tsx calls createBrowserRouter at
 * module scope, which reads window.location once and keeps it, and every
 * import declaration in a module evaluates before that module's first
 * statement. A static `import { App } from "@/App"` in the demo entry
 * therefore runs before installMocks() no matter where the call sits, leaving
 * the router on /login while the address bar reads /, and the demo rendering
 * the login screen it just bounced away from.
 *
 * tests/e2e-demo/demo-preview.spec.ts catches that in the browser, and this
 * assertion pins the module-order contract directly in the unit suite (#1128).
 */
describe("demo boot order", () => {
  const mainSource = readFileSync(path.resolve(process.cwd(), "apps/demo/src/main.tsx"), "utf8");

  it("loads the app only after the mocks have rewritten the url", () => {
    expect(
      mainSource,
      'A static import of "@/App" evaluates before installMocks() can rewrite /login. ' +
        'Load it with `const { App } = await import("@/App")` after the call instead.',
    ).not.toMatch(/^\s*import\s[^;]*from\s+"@\/App"/m);

    const installed = mainSource.indexOf("installMocks()");
    const loaded = mainSource.indexOf('import("@/App")');

    expect(installed, "The demo entry no longer installs the mocks.").toBeGreaterThan(-1);
    expect(loaded, "The demo entry no longer loads the app dynamically.").toBeGreaterThan(-1);
    expect(
      loaded,
      "The app is loaded before installMocks(), so it reads the url the mocks were going to fix.",
    ).toBeGreaterThan(installed);
  });

  it("still rewrites the routes the app would otherwise render as a login screen", () => {
    const mockSource = readFileSync(
      path.resolve(process.cwd(), "apps/demo/src/mock-api.ts"),
      "utf8",
    );

    expect(
      mockSource,
      "Nothing rewrites /login any more, so the demo shows a login form it cannot use: " +
        "its own mock reports authEnabled true, which leaves /login ungated in AuthGuard.",
    ).toMatch(/window\.history\.replaceState\(null, "", "\/"\)/);
  });
});
