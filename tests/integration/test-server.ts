/**
 * Test server helper -- builds a real Fastify app with an isolated Postgres
 * database for integration tests.
 *
 * Environment variables (DATABASE_URL, WORKSPACE_PATH, FILES_STORAGE_PATH) are set per-fork in
 * tests/setup/per-fork-env.ts BEFORE this module is loaded, ensuring
 * apps/api/src/config.ts picks them up.
 *
 * Each call to `buildTestApp()` returns a fresh, fully-wired server instance
 * that can be exercised with `app.inject()` (no port binding required).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

// ---------------------------------------------------------------------------
// 1. Ensure the workspace directory exists. The Postgres database is already
//    created by per-fork-env.ts (cloned from the migrated template).
// ---------------------------------------------------------------------------
const workspacePath = process.env.WORKSPACE_PATH;
if (!workspacePath) throw new Error("WORKSPACE_PATH is unset; per-fork-env.ts must run first");
mkdirSync(workspacePath, { recursive: true });

import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import {
  getDispatcherStatus,
  shutdownDispatcher,
  shutdownDocsDispatcher,
  shutdownOcrDispatcher,
} from "@snapotter/ai";
import { APP_VERSION } from "@snapotter/shared";
import { eq } from "drizzle-orm";
// ---------------------------------------------------------------------------
// 2. Import app modules. config.ts already captured our env vars.
// ---------------------------------------------------------------------------
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll } from "vitest";
import { env } from "../../apps/api/src/config.js";
import { db, schema } from "../../apps/api/src/db/index.js";
import { runMigrations } from "../../apps/api/src/db/migrate.js";
import { startCancelListener, stopCancelListener } from "../../apps/api/src/jobs/cancel.js";
import { pingRedis } from "../../apps/api/src/jobs/connection.js";
import { closeQueueEvents, warmQueueEvents } from "../../apps/api/src/jobs/enqueue.js";
import { closeWorkers, startWorkers } from "../../apps/api/src/jobs/worker.js";
import { aiGpuHealth, publicHealthWarning } from "../../apps/api/src/lib/ai-gpu-health.js";
import { routeAiLogsToPino } from "../../apps/api/src/lib/ai-log-sink.js";
import { stripBasePath } from "../../apps/api/src/lib/base-path.js";
import { mediaHealth } from "../../apps/api/src/lib/media-health.js";
import { posthogProxyEnabled } from "../../apps/api/src/lib/posthog-proxy.js";
import { requestsInFlight } from "../../apps/api/src/lib/requests-in-flight.js";
import { parseTrustProxy } from "../../apps/api/src/lib/trust-proxy.js";
import { requirePermission } from "../../apps/api/src/permissions.js";
import {
  authMiddleware,
  authRoutes,
  ensureBuiltinRoles,
  ensureDefaultAdmin,
  ensureDefaultTeam,
} from "../../apps/api/src/plugins/auth.js";
import {
  addResponseEnvelope,
  renderRequestError,
} from "../../apps/api/src/plugins/error-handler.js";
import { registerIpAllowlist } from "../../apps/api/src/plugins/ip-allowlist.js";
import { registerMfa } from "../../apps/api/src/plugins/mfa.js";
import { oidcRoutes } from "../../apps/api/src/plugins/oidc.js";
import { registerPerUserRateLimit } from "../../apps/api/src/plugins/per-user-rate-limit.js";
import { registerPostHogProxy } from "../../apps/api/src/plugins/posthog-proxy.js";
import { registerSaml } from "../../apps/api/src/plugins/saml.js";
import { sharedSurfaceAccessMiddleware } from "../../apps/api/src/plugins/shared-surface-access.js";
import { toolAccessMiddleware } from "../../apps/api/src/plugins/tool-access.js";
import { registerUpload } from "../../apps/api/src/plugins/upload.js";
import { registerUserWorkspaceCap } from "../../apps/api/src/plugins/user-workspace-cap.js";
import { adminOpsRoutes } from "../../apps/api/src/routes/admin-ops.js";
import { analyticsRoutes } from "../../apps/api/src/routes/analytics.js";
import { apiKeyRoutes } from "../../apps/api/src/routes/api-keys.js";
import { auditLogRoutes } from "../../apps/api/src/routes/audit-log.js";
import { registerBatchRoutes } from "../../apps/api/src/routes/batch.js";
import { configRoutes } from "../../apps/api/src/routes/config.js";
import { docsRoutes } from "../../apps/api/src/routes/docs.js";
import { registerEnterpriseRoutes } from "../../apps/api/src/routes/enterprise/index.js";
import { feedbackRoutes } from "../../apps/api/src/routes/feedback.js";
import { registerFetchUrlsRoute } from "../../apps/api/src/routes/fetch-urls.js";
import { filePreviewRoutes } from "../../apps/api/src/routes/file-preview.js";
import { fileRoutes } from "../../apps/api/src/routes/files.js";
import { registerJobRoutes } from "../../apps/api/src/routes/jobs.js";
import { registerMcpRoutes } from "../../apps/api/src/routes/mcp.js";
import { registerMemeTemplates } from "../../apps/api/src/routes/meme-templates.js";
import { registerPipelineRoutes } from "../../apps/api/src/routes/pipeline.js";
import { preferencesRoutes } from "../../apps/api/src/routes/preferences.js";
import { registerProgressRoutes } from "../../apps/api/src/routes/progress.js";
import { registerRemoteSourcesRoutes } from "../../apps/api/src/routes/remote-sources.js";
import { rolesRoutes } from "../../apps/api/src/routes/roles.js";
import { scheduleRoutes } from "../../apps/api/src/routes/schedules.js";
import { settingsRoutes } from "../../apps/api/src/routes/settings.js";
import { registerShareRoutes } from "../../apps/api/src/routes/shares.js";
import { registerSignPdfHandoff } from "../../apps/api/src/routes/sign-pdf-handoff.js";
import { teamsRoutes } from "../../apps/api/src/routes/teams.js";
import { toolPresetRoutes } from "../../apps/api/src/routes/tool-presets.js";
import { registerToolRoutes } from "../../apps/api/src/routes/tools/index.js";
import { userFileRoutes } from "../../apps/api/src/routes/user-files.js";

// Run migrations (idempotent -- template already has the schema, but this
// ensures the __drizzle_migrations journal is consistent in each fork).
await runMigrations();

// ── Job spine lifecycle (once per module graph) ────────────────────
// Workers idle when unused; starting them for every integration file is cheap.
// Track live TestApp instances so cleanup() stops the spine when the last app
// in this module graph closes, before a later describe block calls
// vi.resetModules() and boots a second module graph on the same Redis queues.
let spineStarted = false;
let activeApps = 0;

async function ensureSpine(): Promise<void> {
  if (spineStarted) return;
  spineStarted = true;
  try {
    await startCancelListener();
    startWorkers();
    // Position every pool's QueueEvents consumer at the stream tail *before* the
    // first job is enqueued. Without this, the first sync-wait per fork lazily
    // creates a consumer that can miss a fast job's completion event and block
    // for the full SYNC_WAIT_MS window (the root cause of the csv-json 30s
    // timeout flake). Awaited here so it is deterministic for the first request.
    await warmQueueEvents();
  } catch (err) {
    await stopSpine().catch(() => {});
    throw err;
  }
}

async function stopSpine(): Promise<void> {
  if (!spineStarted) return;
  spineStarted = false;
  const results = await Promise.allSettled([
    closeWorkers(),
    stopCancelListener(),
    closeQueueEvents(),
  ]);
  // Workers are closed, so no job still needs a dispatcher. Left running, their
  // children outlive the fork and keep logging after the last test. Mirrors
  // index.ts; the OCR shutdown reopens admission once its managers close, so a
  // later buildTestApp() in the same file still gets OCR.
  shutdownDispatcher();
  const sidecars = await Promise.allSettled([shutdownDocsDispatcher(), shutdownOcrDispatcher()]);
  const rejected = [...results, ...sidecars].find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (rejected) {
    throw rejected.reason;
  }
}

// Module-scope afterAll: vitest registers this into any importing file's
// suite, so every fork cleans up workers and cancel listener on exit.
afterAll(async () => {
  await stopSpine();
});

// ---------------------------------------------------------------------------
// 3. Public API
// ---------------------------------------------------------------------------

/**
 * Pre-ready hooks: test files can push registrars here before calling
 * buildTestApp(). Each hook receives the Fastify instance and can register
 * extra routes (createToolRoute, etc.) before app.ready() is called.
 */
export const preReadyHooks: Array<(app: FastifyInstance) => void | Promise<void>> = [];

export interface TestApp {
  app: FastifyInstance;
  cleanup: () => Promise<void>;
}

export interface TestAppOptions {
  /**
   * Install the production response envelope (`addResponseEnvelope`): a JSON
   * error body at 400+ gets a stable `code` and `requestId`, and a 202 with a
   * `statusUrl` gets a `Location` header. On by default, matching
   * `registerErrorHandler` in `apps/api/src/index.ts`; pass `false` only for a
   * spec that must pin the un-enveloped shape (#5986).
   */
  envelope?: boolean;
}

export async function buildTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  // Start the BullMQ job spine (idempotent, once per fork)
  await ensureSpine();

  // Mirrors index.ts. On the console default, a dispatcher line that lands
  // after a file's last test fails the shard at fork teardown (#5186).
  routeAiLogsToPino();

  // Seed built-in roles, the Default team, and the default admin (all idempotent)
  await ensureBuiltinRoles();
  await ensureDefaultTeam();
  await ensureDefaultAdmin();

  // Clear the mustChangePassword flag so tests can use the admin freely
  await db
    .update(schema.users)
    .set({ mustChangePassword: false })
    .where(eq(schema.users.username, "admin"));

  const app = Fastify({
    // Rewrite before routing and auth hooks, just as the production server does.
    rewriteUrl: (request) => stripBasePath(request.url ?? "/", env.BASE_PATH),
    logger: false, // quiet during tests
    bodyLimit: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
    // Mirrors index.ts so forwarded-header behaviour (request.ip,
    // request.protocol) matches production. inject() peers on 127.0.0.1 are
    // trusted by the default policy; see tests/unit/security/trust-proxy-policy.test.ts.
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    // Mirrors index.ts: find-my-way otherwise 414s any route param over 100
    // chars, hiding prod-reachable long-parameter behavior from tests.
    routerOptions: { maxParamLength: 500 },
    // Mirrors index.ts. Without it a test that listens on a real port and
    // fetches with keep-alive can hang cleanup() for Node's 30s connection
    // sweep when app.close() lands a tick before the last response finishes.
    forceCloseConnections: true,
  });

  // Mirrors index.ts's error rendering, so a thrown error's body is the one
  // production sends instead of Fastify's default (#1243).
  app.setErrorHandler(renderRequestError);
  // The production entry point also installs the response envelope. It rewrites
  // every route-sent error body and adds a 202 Location header, so it is on by
  // default; a spec opts out with `envelope: false` when it must pin the bare
  // body (#5986). Registered here, before any route, because Fastify copies the
  // route context at registration time.
  if (options.envelope !== false) addResponseEnvelope(app);

  // Plugins
  await app.register(cors, { origin: true });

  // Multipart upload support
  await registerUpload(app);

  // Cookie support
  await app.register(cookie, { secret: "test-cookie-secret", hook: "onRequest" });

  // IP allowlist (enterprise -- guards internally, returns early if not licensed)
  try {
    await registerIpAllowlist(app);
  } catch {
    // Enterprise package not available in test env
  }

  // Auth middleware (must be registered before routes)
  await authMiddleware(app);

  // Tool access gate (mirrors index.ts: after auth, before routes)
  await toolAccessMiddleware(app);

  // Shared-owner surfaces are refused on a restricted no-login instance (#6115).
  await sharedSurfaceAccessMiddleware(app);

  // Per-user rate limiting (after auth so request.user is populated)
  try {
    await registerPerUserRateLimit(app);
  } catch {
    // Redis may not be fully available in all test scenarios
  }

  // Per-user share of temporary storage
  await registerUserWorkspaceCap(app);

  // Auth routes
  await authRoutes(app);

  // OIDC routes
  await oidcRoutes(app);

  // SAML routes (enterprise -- guards internally, returns early if not licensed)
  try {
    await registerSaml(app);
  } catch {
    // Enterprise package not available in test env
  }

  // MFA routes (TOTP enrollment, verification, disable)
  try {
    await registerMfa(app);
  } catch {
    // MFA dependencies may not be available in test env
  }

  // File upload/download routes
  await fileRoutes(app);

  // User file library routes (persistent file management with versioning)
  await userFileRoutes(app);

  // Library thumbnails plus the on-demand preview for uploaded media
  await filePreviewRoutes(app);

  // Meme template routes
  await registerMemeTemplates(app);

  // Tool routes
  await registerToolRoutes(app);

  // QR signature handoff for sign-pdf
  registerSignPdfHandoff(app);

  // Batch processing routes
  await registerBatchRoutes(app);

  // URL fetch routes
  await registerFetchUrlsRoute(app);

  // Remote input source browsing routes
  await registerRemoteSourcesRoutes(app);

  // Pipeline routes
  await registerPipelineRoutes(app);

  await scheduleRoutes(app);

  // Progress SSE routes
  await registerProgressRoutes(app);

  // Job control routes (cancel) -- shares the production handler so the
  // ownership check is exercised by integration tests, not a divergent copy.
  registerJobRoutes(app);
  registerShareRoutes(app);
  await registerMcpRoutes(app);

  // API key management routes
  await apiKeyRoutes(app);

  // Per-user preferences
  await preferencesRoutes(app);

  // Saved per-user tool presets
  await toolPresetRoutes(app);

  // Settings routes
  await settingsRoutes(app);

  // Teams routes
  await teamsRoutes(app);

  // Audit log routes
  await auditLogRoutes(app);

  // Roles management routes
  await rolesRoutes(app);

  // Admin ops routes (runtime log level, Prometheus metrics)
  await adminOpsRoutes(app);

  // Enterprise routes (license-gated features)
  await registerEnterpriseRoutes(app);

  // Analytics routes
  await analyticsRoutes(app);

  // First-party PostHog reverse proxy (mirrors index.ts so integration tests
  // exercise the real registration, not a divergent copy).
  if (posthogProxyEnabled()) {
    await registerPostHogProxy(app);
  }

  // Explicit customer feedback capture
  await feedbackRoutes(app);

  // API docs (Scalar)
  await docsRoutes(app);

  // Public health check (minimal - no internal details)
  app.get("/api/v1/health", async () => {
    const warning = publicHealthWarning();
    return {
      status: "healthy",
      version: APP_VERSION,
      ...(warning ? { warning } : {}),
    };
  });

  // Admin health check (full diagnostics)
  app.get("/api/v1/admin/health", async (request, reply) => {
    const admin = requirePermission("system:health")(request, reply);
    if (!admin) return;

    let dbOk = false;
    try {
      await db.select().from(schema.settings).limit(1);
      dbOk = true;
    } catch {
      /* db unreachable */
    }
    return {
      status: dbOk ? "healthy" : "degraded",
      version: APP_VERSION,
      uptime: `${process.uptime().toFixed(0)}s`,
      storage: { mode: env.STORAGE_MODE, available: "N/A" },
      database: dbOk ? "ok" : "error",
      queue: { active: 0, pending: 0, delayed: 0 },
      requestsInFlight: requestsInFlight(),
      // Mirrors the per-pool shape from apps/api/src/jobs/queues.ts.
      pools: {
        image: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
        media: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
        ai: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
        docs: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
        system: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
      },
      libraryStorage: "0",
      lastBackup: null,
      ai: { ...aiGpuHealth(), dispatcher: getDispatcherStatus() },
      media: mediaHealth(),
      enterprise: { active: false },
    };
  });

  // Public config endpoints (the real routes, so /config/auth is tested as shipped)
  await configRoutes(app);

  // Readiness probe (no auth)
  app.get("/api/v1/readyz", async (_request, reply) => {
    let postgres = false;
    let redis = false;
    try {
      await db.select().from(schema.settings).limit(1);
      postgres = true;
    } catch {
      /* db unreachable */
    }
    try {
      redis = await pingRedis();
    } catch {
      /* redis unreachable */
    }
    const ok = postgres && redis;
    return reply.code(ok ? 200 : 503).send({ ok, postgres, redis });
  });

  // Run pre-ready hooks (test files register extra routes here)
  for (const hook of preReadyHooks) {
    await hook(app);
  }
  preReadyHooks.length = 0;

  // Ensure Fastify is ready (all plugins loaded)
  await app.ready();

  activeApps += 1;
  let cleanedUp = false;
  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      await app.close();
    } finally {
      activeApps = Math.max(0, activeApps - 1);
      if (activeApps === 0) {
        await stopSpine();
      }
    }
    // The pg pool is a module-level singleton shared across the fork.
    // Do NOT call closeDb() here; let the fork process exit naturally.
    // Closing prematurely would break tests that run DB queries after
    // the app is closed (e.g. verifying DB state in assertions).
  };

  return { app, cleanup };
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/** Log in as the default admin and return the session token. */
export async function loginAsAdmin(app: FastifyInstance): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: "admin",
      password: "Adminpass1",
    },
  });
  const body = JSON.parse(res.body);
  if (!body.token) {
    throw new Error(`Login failed: ${res.body}`);
  }
  return body.token as string;
}

/**
 * Create (idempotently) a non-admin account with the given role and return its
 * session token together with its user id. The account is created through the
 * real admin-gated register route (`POST /api/auth/register`, permission
 * `users:manage`), so the helper proves the route shape rather than poking the
 * DB directly. The register route sets `mustChangePassword: true`, which the
 * auth middleware would otherwise turn into a 403 on every non-auth API call
 * (SKIP_MUST_CHANGE_PASSWORD defaults to false in tests), so we clear that flag
 * the same way the admin seed does.
 */
export async function createUserAndLogin(
  app: FastifyInstance,
  username: string,
  role = "user",
  password = "Userpass1",
): Promise<{ token: string; userId: string }> {
  const adminToken = await loginAsAdmin(app);

  // Create the user. A 409 means a prior call already created it -- tolerate it.
  const create = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { authorization: `Bearer ${adminToken}` },
    payload: { username, password, role },
  });
  if (create.statusCode !== 201 && create.statusCode !== 409) {
    throw new Error(`User create failed (${create.statusCode}): ${create.body}`);
  }

  // Clear the first-login password-change gate so the account can reach normal
  // permission-checked routes (idempotent if already cleared).
  await db
    .update(schema.users)
    .set({ mustChangePassword: false })
    .where(eq(schema.users.username, username));

  const [row] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.username, username));
  if (!row) {
    throw new Error(`User ${username} not found after create`);
  }

  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password },
  });
  const body = JSON.parse(res.body);
  if (!body.token) {
    throw new Error(`User login failed: ${res.body}`);
  }
  return { token: body.token as string, userId: row.id };
}

/**
 * Log in as a default non-admin `user`-role account, returning its session
 * token. Thin wrapper over {@link createUserAndLogin} kept for existing callers.
 */
export async function loginAsUser(app: FastifyInstance): Promise<string> {
  const { token } = await createUserAndLogin(app, "plainuser");
  return token;
}

/**
 * Build a multipart/form-data payload for use with `app.inject()`.
 *
 * Fastify's `inject()` doesn't natively support FormData, so we construct
 * the raw multipart body with proper boundaries manually.
 */
export function createMultipartPayload(
  fields: Array<{
    name: string;
    filename?: string;
    contentType?: string;
    content: Buffer | string;
  }>,
): { body: Buffer; contentType: string } {
  const boundary = `----TestBoundary${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const parts: Buffer[] = [];

  for (const field of fields) {
    let header = `--${boundary}\r\n`;
    if (field.filename) {
      header += `Content-Disposition: form-data; name="${field.name}"; filename="${field.filename}"\r\n`;
      header += `Content-Type: ${field.contentType || "application/octet-stream"}\r\n`;
    } else {
      header += `Content-Disposition: form-data; name="${field.name}"\r\n`;
    }
    header += "\r\n";
    parts.push(Buffer.from(header));
    parts.push(Buffer.isBuffer(field.content) ? field.content : Buffer.from(field.content));
    parts.push(Buffer.from("\r\n"));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));

  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}
