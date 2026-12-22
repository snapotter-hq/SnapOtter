import { randomUUID } from "node:crypto";
import { statfs } from "node:fs/promises";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { trace } from "@opentelemetry/api";
import {
  enableLazyAiDispatcher,
  enableLazyDocsDispatcher,
  getDispatcherStatus,
} from "@snapotter/ai";
import { configureSharpCache, configureSharpConcurrency } from "@snapotter/image-engine";
import { APP_VERSION, gpuDisabledByEnv, type Permission, SafeError } from "@snapotter/shared";
import { eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import sharp from "sharp";
import { env } from "./config.js";
import { closeDb, db, schema } from "./db/index.js";
import {
  assertDatabaseConfig,
  bootConnectionLabel,
  probeDatabase,
  runMigrations,
} from "./db/migrate.js";
import { startCancelListener, stopCancelListener } from "./jobs/cancel.js";
import {
  assertRedisCompatible,
  closeRedis,
  closeSharedSubscriber,
  pingRedis,
} from "./jobs/connection.js";
import { closeFlowProducer, closeQueueEvents, warmQueueEvents } from "./jobs/enqueue.js";
import {
  reconcileOrphanedJobsAtStartup,
  reconcileStrandedJobs,
} from "./jobs/job-reconciliation.js";
import { closeQueues, perPoolHealth, queueCounts } from "./jobs/queues.js";
import { syncAllScheduledPipelines } from "./jobs/scheduled-pipelines.js";
import { enqueueSystemJob, SYSTEM_JOBS, scheduleSystemJobs } from "./jobs/system-jobs.js";
import { closeWorkers, startWorkers } from "./jobs/worker.js";
import { aiGpuHealth, publicHealthWarning } from "./lib/ai-gpu-health.js";
import { routeAiLogsToPino } from "./lib/ai-log-sink.js";
import { initAnalytics, shutdownAnalytics } from "./lib/analytics.js";
import { stripBasePath } from "./lib/base-path.js";
import { shouldRunStartupCleanup } from "./lib/cleanup.js";
import { ensureCookieSecret } from "./lib/cookie-secret.js";
import { buildCsp } from "./lib/csp.js";
import { isEnterpriseFeatureEnabled } from "./lib/enterprise-feature.js";
import {
  isAuthOptional,
  isSsoBreakGlassActive,
  isSsoOnly,
  resolveSharpCacheOptions,
  resolveWorkerThreads,
  warnIfDefaultLocaleUnsupported,
  warnIfDisabledToolsUnknown,
  warnIfExternalUrlCanonicalized,
} from "./lib/env.js";
import { setSentryInstanceTag } from "./lib/error-report.js";
import { preloadBundles, reinstallPendingBundles } from "./lib/feature-preload.js";
import {
  acquireInstallLock,
  ensureAiDirs,
  getAiDir,
  getInstallLockFdForChild,
  isFeatureInstalled,
  releaseInstallLock,
  startInterruptedInstallRecovery,
  stopInterruptedInstallRecovery,
} from "./lib/feature-status.js";
import { gpuBootLine } from "./lib/gpu-boot-line.js";
import { HEALTH_PROBE_ROUTE } from "./lib/health-probe.js";
import { ensureInstanceId } from "./lib/instance-id.js";
import { trackInstanceStarted } from "./lib/instance-started.js";
import { logger } from "./lib/logger.js";
import { mediaHealth } from "./lib/media-health.js";
import { requestDuration } from "./lib/metrics.js";
import { purgeOcrRuntimeDownloads, runOcrRuntimeMaintenance } from "./lib/ocr-runtime-install.js";
import { posthogProxyEnabled } from "./lib/posthog-proxy.js";
import { rateLimitMax } from "./lib/rate-limit-max.js";
import { redactUrl } from "./lib/redact-url.js";
import { requestsInFlight, trackRequestsInFlight } from "./lib/requests-in-flight.js";
import { ensureDefaultSettings } from "./lib/settings-helpers.js";
import { assertStorageWritable } from "./lib/storage-writable.js";
import { gatherSystemProperties } from "./lib/system-info.js";
import { findOrphanedTeamMembers } from "./lib/team-orphans.js";
import { parseTrustProxy } from "./lib/trust-proxy.js";
import { waitForService } from "./lib/wait-for-service.js";
import { getPermissions, requirePermission } from "./permissions.js";
import {
  authMiddleware,
  authRoutes,
  ensureAnonymousUser,
  ensureBuiltinRoles,
  ensureDefaultAdmin,
  ensureDefaultTeam,
  getAuthUser,
} from "./plugins/auth.js";
import { registerDesktopGuard } from "./plugins/desktop-guard.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import { registerMfa } from "./plugins/mfa.js";
import { oidcRoutes } from "./plugins/oidc.js";
import { registerSaml } from "./plugins/saml.js";
import { sharedSurfaceAccessMiddleware } from "./plugins/shared-surface-access.js";
import { toolAccessMiddleware } from "./plugins/tool-access.js";
import { skipUnmatchedRequestBodies } from "./plugins/unmatched-body.js";
import { registerUpload } from "./plugins/upload.js";
import { adminOpsRoutes } from "./routes/admin-ops.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { apiKeyRoutes } from "./routes/api-keys.js";
import { auditLogRoutes } from "./routes/audit-log.js";
import { registerBatchRoutes } from "./routes/batch.js";
import { configRoutes } from "./routes/config.js";
import { desktopTelemetryRoutes } from "./routes/desktop-telemetry.js";
import { docsRoutes } from "./routes/docs.js";
import { registerEnterpriseRoutes } from "./routes/enterprise/index.js";
import { registerFeatureRoutes } from "./routes/features.js";
import { feedbackRoutes } from "./routes/feedback.js";
import { registerFetchUrlsRoute } from "./routes/fetch-urls.js";
import { filePreviewRoutes } from "./routes/file-preview.js";
import { fileRoutes } from "./routes/files.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerMemeTemplates } from "./routes/meme-templates.js";
import { registerPipelineRoutes } from "./routes/pipeline.js";
import { preferencesRoutes } from "./routes/preferences.js";
import { registerProgressRoutes } from "./routes/progress.js";
import { registerRemoteSourcesRoutes } from "./routes/remote-sources.js";
import { rolesRoutes } from "./routes/roles.js";
import { scheduleRoutes } from "./routes/schedules.js";
import { settingsRoutes } from "./routes/settings.js";
import { registerShareRoutes } from "./routes/shares.js";
import { registerSignPdfHandoff } from "./routes/sign-pdf-handoff.js";
import { teamsRoutes } from "./routes/teams.js";
import { toolPresetRoutes } from "./routes/tool-presets.js";
import { registerToolRoutes } from "./routes/tools/index.js";
import { userFileRoutes } from "./routes/user-files.js";
import { shutdownTracing } from "./tracing.js";

// Before anything can log from packages/ai, so its lines reach LOG_DIR (#1500).
routeAiLogsToPino();

const bootWorkerThreads = resolveWorkerThreads(env);
sharp.concurrency(bootWorkerThreads);
configureSharpConcurrency(bootWorkerThreads);
const bootSharpCache = resolveSharpCacheOptions(env);
sharp.cache(bootSharpCache);
configureSharpCache(bootSharpCache);

// Run before anything else, and before the retry loop below: a rejected
// DATABASE_URL / DATABASE_MIGRATION_URL pair fails the same way on every attempt,
// so retrying it would only delay the explanation by the whole startup window.
try {
  assertDatabaseConfig();
} catch (err) {
  console.error(`FATAL: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
}

// Wait briefly for Postgres to accept connections: on a fresh boot it may still
// be starting (Compose without a healthcheck gate, or a systemd unit ordered
// after Debian's no-op `postgresql.service` umbrella rather than the real
// cluster), and a short retry turns a crash-loop into a clean start.
try {
  await waitForService(() => probeDatabase(), {
    timeoutMs: env.DB_STARTUP_TIMEOUT_MS,
    intervalMs: 1_000,
    onRetry: (attempt) => {
      if (attempt === 1) {
        console.log(
          `Waiting up to ${Math.round(env.DB_STARTUP_TIMEOUT_MS / 1000)}s for Postgres to accept connections...`,
        );
      }
    },
  });
} catch (err) {
  // The label is whichever connection the boot path probes, which in split mode
  // is DATABASE_MIGRATION_URL, so point at both rather than only the one.
  console.error(
    `FATAL: Cannot connect to Postgres at ${bootConnectionLabel()}. Is the database running? (docker compose up, or check DATABASE_URL and DATABASE_MIGRATION_URL)`,
  );
  console.error(err);
  process.exit(1);
}

try {
  await runMigrations();
} catch (err) {
  // Reached Postgres but could not migrate or provision the runtime role. The
  // message already names the cause and the remedy, so print it rather than a
  // connectivity hint.
  console.error(`FATAL: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
}
console.log("Database initialized");

// Verify Redis is reachable (required for BullMQ job queues). Same brief wait as
// Postgres so an ordered-but-not-ready Redis recovers instead of crash-looping.
try {
  await waitForService(
    async () => {
      if (!(await pingRedis())) throw new Error("Redis did not answer PONG");
    },
    {
      timeoutMs: env.DB_STARTUP_TIMEOUT_MS,
      intervalMs: 1_000,
      onRetry: (attempt) => {
        if (attempt === 1) {
          console.log(
            `Waiting up to ${Math.round(env.DB_STARTUP_TIMEOUT_MS / 1000)}s for Redis to accept connections...`,
          );
        }
      },
    },
  );
} catch (err) {
  console.error(
    `FATAL: Cannot connect to Redis at ${redactUrl(env.REDIS_URL)}. Is Redis running? (docker compose up, or set REDIS_URL)`,
  );
  console.error(err);
  process.exit(1);
}

// BullMQ v5 requires Redis >= 6.2. Fail fast with an actionable message instead
// of crash-looping later on ReplyErrors from an incompatible server.
try {
  await assertRedisCompatible();
} catch (err) {
  const detected = err instanceof SafeError && err.code ? ` (detected ${err.code})` : "";
  console.error(`FATAL: ${(err as Error).message}${detected}`);
  process.exit(1);
}
console.log("Redis connected");

// Verify the local storage and log directories are writable before serving. A
// non-root container launched against a volume it cannot write (TrueNAS,
// Kubernetes runAsUser / OpenShift, or a bind mount owned by another user)
// would otherwise boot "healthy" and fail with a cryptic EACCES on the first
// file operation, or die on an unhandled transport error from the log writer.
try {
  await assertStorageWritable();
  console.log("Storage and log directories writable");
} catch (err) {
  // A permission failure carries its own remediation text. Anything else the
  // probe rethrows (EEXIST when the path is a file, ENOTDIR, ENOENT for an
  // empty LOG_DIR) is a raw errno, so print the error too, as the other FATAL
  // blocks above do.
  console.error(`FATAL: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
}

// Auto-import / detect a 1.x SQLite database on boot (before default user creation).
// The orchestrator owns detection (explicit path, "off" sentinel, or DATA_DIR probe),
// the four boot states, and the persisted marker. See db/sqlite-import.ts.
{
  const { runBootImport } = await import("./db/sqlite-import.js");
  await runBootImport({
    SQLITE_MIGRATE_PATH: env.SQLITE_MIGRATE_PATH,
    DATA_DIR: env.DATA_DIR,
    FILES_STORAGE_PATH: env.FILES_STORAGE_PATH,
  });
}

// Seed built-in roles (admin, editor, user) that legacy SQLite migrations
// inserted via data statements.  The pg baseline is DDL-only, so roles are
// seeded here at boot time.  onConflictDoNothing makes this idempotent.
await ensureBuiltinRoles();
await ensureDefaultTeam();

try {
  if (env.AUTH_ENABLED) {
    await ensureDefaultAdmin();
  }
  if (!env.AUTH_ENABLED || isAuthOptional(env)) {
    // Optional auth keeps the anonymous row too: a visitor can use the app
    // before signing in, and the sign-in entry upgrades that same browser (#132).
    await ensureAnonymousUser();
  }
} catch (err) {
  console.error(`FATAL: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
}

if (!env.AUTH_ENABLED || isAuthOptional(env)) {
  // A no-login instance is only usable when the configured anonymous role can
  // stage an input and run a tool. A typo or a role row that no longer exists
  // would otherwise leave every visitor with 403s and no explanation (#778).
  const anonymousPermissions = await getPermissions(env.ANONYMOUS_ROLE);
  const missing = ["tools:use", "files:own"].filter(
    (permission) => !anonymousPermissions.includes(permission as Permission),
  );
  if (missing.length > 0) {
    logger.warn(
      `ANONYMOUS_ROLE '${env.ANONYMOUS_ROLE}' lacks ${missing.join(", ")}; anonymous visitors cannot run tools. Give that role those permissions or use a built-in role.`,
    );
  }
}

if (isSsoOnly(env)) {
  // SSO-only mode has no local sign-in, so say at boot how recovery works
  // instead of leaving the escape hatch discoverable only from the docs (#781).
  if (isSsoBreakGlassActive(env)) {
    logger.warn(
      { breakGlassUntil: env.SSO_BREAK_GLASS_UNTIL },
      `AUTH_ENABLED=sso: local password sign-in is limited to admin accounts until ${env.SSO_BREAK_GLASS_UNTIL}. Clear SSO_BREAK_GLASS_UNTIL once the identity provider works.`,
    );
  } else {
    logger.info(
      "AUTH_ENABLED=sso: local password sign-in is disabled; users sign in through the identity provider.",
    );
  }
}

// Tag every Sentry event with the anonymized instance id so triage can tell one
// broken install from the whole fleet, and cross-reference an event to the same
// instance_id used by the PostHog server-side stream.
await setSentryInstanceTag(await ensureInstanceId(env.SNAPOTTER_INSTANCE_ID));

await ensureDefaultSettings();

if (!env.COOKIE_SECRET) {
  (env as Record<string, unknown>).COOKIE_SECRET = await ensureCookieSecret();
}

await initAnalytics();
const { primeAnalyticsGate } = await import("./lib/analytics-gate.js");
try {
  await primeAnalyticsGate();
} catch (err) {
  console.error(`FATAL: ${(err as Error).message}`);
  console.error(err);
  process.exit(1);
}
await trackInstanceStarted();

// Enterprise features (license-gated)
let enterpriseLicense: { org: string; plan: string } | null = null;
try {
  const { initEnterprise } = await import("@snapotter/enterprise");
  const result = initEnterprise(env.SNAPOTTER_LICENSE_KEY || undefined);
  if (result.valid && result.license) {
    enterpriseLicense = result.license;
  } else if (env.SNAPOTTER_LICENSE_KEY) {
    logger.warn("Invalid or expired enterprise license key");
  }
} catch {
  // Enterprise package not available
}

// S3 storage is a licensed feature (s3_storage). packages/enterprise now ships in
// every image, so STORAGE_MODE=s3 would otherwise function without any license check.
// Enforce the gate at boot so an unlicensed deploy fails fast rather than silently
// writing data to S3 it isn't entitled to use.
if (env.STORAGE_MODE === "s3") {
  const s3Licensed = await isEnterpriseFeatureEnabled("s3_storage", "boot");
  if (!s3Licensed) {
    console.error(
      "[FATAL] STORAGE_MODE=s3 requires a license that includes the s3_storage feature. " +
        "Set a valid SNAPOTTER_LICENSE_KEY (team or enterprise plan) or use STORAGE_MODE=local.",
    );
    process.exit(1);
  }
}

// Start the cooperative cancellation listener (Redis pub/sub)
await startCancelListener();
const { startAnalyticsGateListener } = await import("./lib/analytics-gate.js");
await startAnalyticsGateListener();

// Set up AI feature directories and recover from interrupted installs. Both are
// best-effort and must never block boot: ensureAiDirs swallows its own errors,
// and recovery (clearing stale locks and partial downloads) is wrapped here so a
// malformed installed.json or unreadable models dir degrades to a warning rather
// than a fatal startup crash (Sentry NODE-12).
ensureAiDirs();
let initialOcrRuntimeReconciliation: Promise<boolean> | undefined;
startInterruptedInstallRecovery({
  onRecovered: () => {
    if (!acquireInstallLock("__startup_ocr_reconcile__")) return false;
    const installLockFd = getInstallLockFdForChild();
    const reconciliation = (async () => {
      try {
        await runOcrRuntimeMaintenance("reconcile", { aiDataDir: getAiDir(), installLockFd });
        // A runtime on the remote worker says nothing about this host's
        // own download cache.
        if (isFeatureInstalled("ocr", { includeRemote: false })) {
          await purgeOcrRuntimeDownloads(getAiDir(), installLockFd);
        }
        return true;
      } catch (error) {
        logger.warn({ err: error }, "[ocr-runtime] Startup reconciliation failed; retrying");
        return false;
      } finally {
        releaseInstallLock();
      }
    })();
    initialOcrRuntimeReconciliation ??= reconciliation;
    return reconciliation;
  },
});
if (initialOcrRuntimeReconciliation) await initialOcrRuntimeReconciliation;

const app = Fastify({
  rewriteUrl: (request) => stripBasePath(request.url ?? "/", env.BASE_PATH),
  genReqId: (req) => (req.headers["x-request-id"] as string) ?? randomUUID(),
  loggerInstance: logger,
  bodyLimit: env.MAX_UPLOAD_SIZE_MB > 0 ? env.MAX_UPLOAD_SIZE_MB * 1024 * 1024 : 1073741824,
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  routerOptions: { maxParamLength: 500 },
  // Up to 5.11.0 fastify's default ("idle") closed every connection at
  // app.close(), so shutdown() returned at once. 5.11.1 made "idle" honour
  // in-flight requests, and Node's server.close() only reaps connections that
  // are idle at that instant: a keep-alive socket finishing a response a tick
  // later lingers until Node's 30s connection sweep, which is the same length
  // as SHUTDOWN_TIMEOUT_MS and would starve the worker and dispatcher
  // teardown below. Keep the pre-5.11.1 behaviour explicit.
  forceCloseConnections: true,
  // Self-hosted boots can be slow: venv bootstrap, AI-model verification, and
  // SPA static serving all touch disk, and some deployments sit on slow or
  // contended volumes. avvio's default 10s pluginTimeout fataled boot at
  // '@fastify/static' on those hosts (Sentry NODE-14). 60s tolerates slow
  // startup I/O while still surfacing a genuinely deadlocked plugin.
  pluginTimeout: 60_000,
});

// Image processing (especially AI batch) can run for tens of minutes.
// Node.js defaults to a 5-minute requestTimeout which kills long-running
// connections. Set a generous default; per-route overrides disable it entirely.
app.server.requestTimeout = 30 * 60 * 1000;
app.server.headersTimeout = 60 * 1000;

// A cosmetic default language must not take the instance down over a typo.
// Env parsing already resolved it to `en`; this makes the typo visible (#4265).
warnIfDefaultLocaleUnsupported(app.log, process.env);
// Same for DISABLED_TOOLS: unknown ids are dropped, and the boot log names them.
warnIfDisabledToolsUnknown(app.log, process.env);

// First, so a request refused by a later hook is counted and released too.
trackRequestsInFlight(app);

app.removeContentTypeParser("application/json");
app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
  try {
    const str = typeof body === "string" ? body : (body as Buffer).toString();
    done(null, str.length > 0 ? JSON.parse(str) : {});
  } catch {
    const parseErr = new Error("Malformed JSON in request body") as Error & { statusCode: number };
    parseErr.statusCode = 400;
    done(parseErr, undefined);
  }
});

// A path with no route has nothing to parse; don't buffer its body before the 404 (#2123).
skipUnmatchedRequestBodies(app);

registerErrorHandler(app);

// Plugins
await app.register(cors, {
  origin: env.CORS_ORIGIN
    ? env.CORS_ORIGIN.split(",").map((s) => s.trim())
    : process.env.NODE_ENV === "production"
      ? false
      : [/^http:\/\/localhost:\d+$/],
});

// Security headers -- applied in all environments. HSTS is ignored over plain
// HTTP so it is safe (and desirable) to send it in dev/staging too. CSP catches
// injection issues early when applied during development.
app.addHook("onSend", async (_request, reply) => {
  reply.header("x-request-id", _request.id);
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Frame-Options", "DENY");
  reply.header("X-XSS-Protection", "0");
  reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
  reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  reply.header("Content-Security-Policy", buildCsp(_request.url.startsWith("/api/docs")));
});

// Record HTTP request duration for Prometheus (bounded cardinality: 5 route groups * 5 status classes)
app.addHook("onResponse", (request, reply, done) => {
  const duration = reply.elapsedTime / 1000;

  const url = request.url;
  let routeGroup = "other";
  if (url.startsWith("/api/v1/tools/") || url.startsWith("/api/v1/jobs/")) routeGroup = "tools";
  else if (url.startsWith("/api/auth/") || url.startsWith("/api/v1/enterprise/"))
    routeGroup = "auth";
  else if (url.startsWith("/api/v1/admin/") || url.startsWith("/api/v1/settings"))
    routeGroup = "admin";
  else if (url.startsWith("/api/v1/files")) routeGroup = "files";
  else if (url.startsWith("/api/v1/scim/")) routeGroup = "scim";

  const statusClass = `${Math.floor(reply.statusCode / 100)}xx`;

  requestDuration.observe({ route_group: routeGroup, status_class: statusClass }, duration);
  done();
});

// Always register rate-limit plugin so per-route limits (login brute-force protection) work.
await app.register(rateLimit, {
  max: rateLimitMax(env.RATE_LIMIT_PER_MIN),
  timeWindow: "1 minute",
  allowList: (request) => !request.url.startsWith("/api/"),
});

// Block TRACE method (returns 401 instead of 405 without this)
app.addHook("onRequest", async (request, reply) => {
  if (request.method === "TRACE") {
    reply.header("Allow", "GET, POST, PUT, DELETE, PATCH, OPTIONS, HEAD");
    return reply.status(405).send({ error: "Method not allowed" });
  }
});

// Multipart upload support
await registerUpload(app);

// Cookie support (required for OIDC state and session cookies)
await app.register(cookie, {
  secret: env.COOKIE_SECRET,
  hook: "onRequest",
});

// Desktop app only (inert unless SNAPOTTER_DESKTOP=1): the Host allowlist and
// the per-launch token. It goes after the cookie plugin, whose onRequest hook
// parses the cookie this hook reads.
await registerDesktopGuard(app, {
  enabled: env.SNAPOTTER_DESKTOP === "1",
  token: env.SNAPOTTER_DESKTOP_TOKEN,
  port: env.PORT,
});

// IP allowlist (enterprise -- must run before auth to reject early)
import { registerIpAllowlist } from "./plugins/ip-allowlist.js";
import { registerPerUserRateLimit } from "./plugins/per-user-rate-limit.js";
import { registerUserWorkspaceCap } from "./plugins/user-workspace-cap.js";

await registerIpAllowlist(app);

// Public config routes (no auth required)
await configRoutes(app);

// Per-user preferences (any authenticated user)
await preferencesRoutes(app);

// Auth middleware (must be registered before routes it protects)
await authMiddleware(app);

// Tool access gate (after auth so request.user is populated). Covers every
// per-tool endpoint including the hand-written routes, which each used to
// have to remember the check themselves.
await toolAccessMiddleware(app);

// Shared-owner surfaces are refused on a restricted no-login instance (#6115).
await sharedSurfaceAccessMiddleware(app);

// Per-user rate limiting (after auth so request.user is populated)
await registerPerUserRateLimit(app);

// Per-user share of temporary storage
await registerUserWorkspaceCap(app);

// Enrich active OTel span with tool_id and user_id when available
app.addHook("preHandler", (request, _reply, done) => {
  const span = trace.getActiveSpan();
  if (span) {
    const params = request.params as Record<string, string> | undefined;
    if (params?.toolId) span.setAttribute("snapotter.tool_id", params.toolId);
    const user = getAuthUser(request);
    if (user) span.setAttribute("snapotter.user_id", user.id);
  }
  done();
});

// Auth routes
await authRoutes(app);

// SSO routes
warnIfExternalUrlCanonicalized(app.log, process.env, env);
await oidcRoutes(app);
await registerSaml(app);

// MFA routes (TOTP enrollment, verification, disable)
await registerMfa(app);

// File upload/download routes
await fileRoutes(app);

// User file library routes (persistent file management with versioning)
await userFileRoutes(app);

// Saved per-user tool presets (own rows, or `files:all`)
await toolPresetRoutes(app);

// File preview routes (server-side video/audio preview generation)
await filePreviewRoutes(app);

// Meme template listing and static serving (before tool routes which have catch-all)
await registerMemeTemplates(app);

// Tool routes (generic factory-based)
await registerToolRoutes(app);

// QR signature handoff for sign-pdf: the phone's public pair plus the
// desktop's authenticated poll, which is gated with the tool's own route.
registerSignPdfHandoff(app);

// Batch processing routes (must be after tool routes so the registry is populated)
await registerBatchRoutes(app);

// URL fetch routes (server-side image fetching with SSRF protection)
await registerFetchUrlsRoute(app);

// Remote input source browsing routes (WebDAV / Nextcloud and enterprise S3)
await registerRemoteSourcesRoutes(app);

// Pipeline routes (must be after tool routes so the registry is populated)
await registerPipelineRoutes(app);

// Scheduled pipelines over watch folders (#180)
await scheduleRoutes(app);

// Progress SSE routes
await registerProgressRoutes(app);

// API key management routes
await apiKeyRoutes(app);

// Settings routes
await settingsRoutes(app);

// Analytics config and consent routes
await analyticsRoutes(app);
await desktopTelemetryRoutes(app);

// First-party PostHog reverse proxy: routes the browser's posthog-js traffic
// through this origin so ad blockers don't drop it. On by default; the
// break-glass env (SNAPOTTER_POSTHOG_PROXY=off) keeps the client on the direct host.
if (posthogProxyEnabled()) {
  const { registerPostHogProxy } = await import("./plugins/posthog-proxy.js");
  await registerPostHogProxy(app);
}

// Explicit customer feedback capture (respects the analytics gate)
await feedbackRoutes(app);

// Feature management routes (AI feature bundle install/uninstall)
await registerFeatureRoutes(app);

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

// API docs (Scalar)
await docsRoutes(app);

// Disk space check for readiness probe (local storage mode only)
async function checkDiskSpace(path: string, minBytes: number): Promise<boolean> {
  try {
    const stats = await statfs(path);
    return stats.bfree * stats.bsize > minBytes;
  } catch {
    return true; // Path doesn't exist or not applicable -- skip check
  }
}

// Public health check (checks core dependencies)
app.get(HEALTH_PROBE_ROUTE, async (_request, reply) => {
  let dbOk = false;
  try {
    await db.select().from(schema.settings).limit(1);
    dbOk = true;
  } catch {
    /* db unreachable */
  }

  const status = dbOk ? "healthy" : "unhealthy";
  const code = dbOk ? 200 : 503;
  const warning = publicHealthWarning();
  return reply.code(code).send({
    status,
    version: APP_VERSION,
    ...(warning ? { warning } : {}),
  });
});

// Admin health check (full diagnostics)
app.get("/api/v1/admin/health", async (request, reply) => {
  const admin = await requirePermission("system:health")(request, reply);
  if (!admin) return reply;

  let dbOk = false;
  try {
    await db.select().from(schema.settings).limit(1);
    dbOk = true;
  } catch {
    /* db unreachable */
  }
  let queueStats = { active: 0, pending: 0, delayed: 0 };
  let pools: Record<string, unknown> = {};
  try {
    const counts = await queueCounts();
    queueStats = { active: counts.active, pending: counts.waiting, delayed: counts.delayed };
    pools = await perPoolHealth();
  } catch {
    /* redis unreachable */
  }

  // Storage total across all users
  let libraryStorage = "0";
  try {
    const storageResult = await db
      .select({
        totalBytes: sql<string>`coalesce(sum(${schema.users.storageUsed}), 0)::text`,
      })
      .from(schema.users);
    libraryStorage = storageResult[0]?.totalBytes ?? "0";
  } catch {
    /* db error */
  }

  // Backup recency
  let lastBackup: string | null = null;
  try {
    const backupResult = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(eq(schema.settings.key, "backup_last_completed"))
      .limit(1);
    lastBackup = backupResult.length > 0 ? backupResult[0].value : null;
  } catch {
    /* db error */
  }

  return {
    status: dbOk ? "healthy" : "degraded",
    version: APP_VERSION,
    uptime: `${process.uptime().toFixed(0)}s`,
    storage: { mode: env.STORAGE_MODE, available: "N/A" },
    database: dbOk ? "ok" : "error",
    queue: queueStats,
    // An upload has no job until its body has arrived; this counts it.
    requestsInFlight: requestsInFlight(),
    pools,
    libraryStorage,
    lastBackup,
    ai: { ...aiGpuHealth(), dispatcher: getDispatcherStatus() },
    media: mediaHealth(),
    enterprise: enterpriseLicense
      ? { active: true, org: enterpriseLicense.org, plan: enterpriseLicense.plan }
      : { active: false },
  };
});

// Readiness probe (no auth -- used by load balancers / k8s)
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

  // Disk space: fail readiness if below 500 MB on storage paths (local mode only)
  const diskOk =
    env.STORAGE_MODE !== "s3"
      ? (await checkDiskSpace(env.WORKSPACE_PATH, 500 * 1024 * 1024)) &&
        (await checkDiskSpace(env.FILES_STORAGE_PATH, 500 * 1024 * 1024))
      : true;

  // S3 reachability (S3 mode only)
  let s3Ok = true;
  if (env.STORAGE_MODE === "s3") {
    try {
      const { loadS3Storage } = await import("@snapotter/enterprise");
      const s3 = await loadS3Storage();
      await s3.checkConnection();
    } catch {
      s3Ok = false;
    }
  }

  const ok = postgres && redis && diskOk && s3Ok;
  return reply.code(ok ? 200 : 503).send({ ok, postgres, redis, disk: diskOk, s3: s3Ok });
});

// Cancel a job (authenticated; owner or files:all only)
registerJobRoutes(app);
registerShareRoutes(app);
await registerMcpRoutes(app);

// Serve SPA in production
if (process.env.NODE_ENV === "production") {
  const { registerStatic } = await import("./plugins/static.js");
  await registerStatic(app);
}

// Schedule repeatable system jobs (storage TTL, session purge, retention)
await scheduleSystemJobs();
if (await shouldRunStartupCleanup()) {
  await enqueueSystemJob(SYSTEM_JOBS.storageTtl);
}
// One BullMQ scheduler per enabled scheduled pipeline, rebuilt from the table.
// A failure here must not stop boot: the routes re-sync each row they touch.
await syncAllScheduledPipelines().catch((err) =>
  app.log.warn({ err }, "Failed to sync scheduled pipelines"),
);

// Start BullMQ worker pools (after route registration so the tool registry is full)
startWorkers();

// Warn when users.team points at a team that no longer exists. There is no
// foreign key on the column (#1518), so an admin who set a quota or a legal hold
// on "their" team has no way to learn that a member is no longer covered. The
// Teams settings page shows the same data; the log is for installs nobody opens
// that page on. Non-blocking: boot must not wait on a diagnostic.
void findOrphanedTeamMembers()
  .then(({ count, usernames }) => {
    if (count > 0) {
      app.log.warn(
        { count, usernames },
        "Users are assigned to a team that no longer exists; team quotas, retention, and legal holds skip them",
      );
    }
  })
  .catch((err) => app.log.warn({ err }, "Orphaned team-member check failed"));

// Reconcile orphaned job rows. A jobs row created without a tool_id/pool (e.g. an
// SSE-progress placeholder for a clientJobId whose client then disconnected) is
// never enqueued to BullMQ, so unlike a genuinely interrupted job (which BullMQ's
// stalled-detection requeues) it would sit in 'processing'/'queued' forever,
// inflating the per-user concurrent-job count and the upgrade-check in-flight gate.
// Single-file clientJobId alias rows whose target artifactJobId or pipelineFlowId
// is still non-terminal are skipped so reconcileStrandedJobs or the worker can
// settle them alongside their target (#2700).
void reconcileOrphanedJobsAtStartup()
  .then((n) => {
    if (n > 0) app.log.info({ count: n }, "Reconciled orphaned job rows at startup");
  })
  .catch((err) => app.log.warn({ err }, "Orphaned-job reconciliation failed"));

// Reconcile stranded job rows: real jobs (tool_id set) that are still
// 'queued'/'processing' but have no live BullMQ entry, because the terminal
// write was lost -- a Postgres outage makes the worker's UPDATE fail outright
// and the failure path cannot persist 'failed' either. Distinct from the
// orphan sweep above, which deliberately only touches rows with no tool_id.
// Also runs on a repeatable system job so recovery does not depend on a
// restart. Non-blocking: boot must not wait on it.
void reconcileStrandedJobs()
  .then((summary) => {
    if (summary.recovered > 0 || summary.failed > 0) {
      app.log.info(
        { recovered: summary.recovered, failed: summary.failed },
        "Reconciled stranded job rows at startup",
      );
    }
  })
  .catch((err) => app.log.warn({ err }, "Stranded-job reconciliation failed"));

// Warm the per-pool QueueEvents consumers so the first synchronous tool request
// after boot does not pay the lazy-connect cost (and cannot miss a fast job's
// completion event). Non-blocking: a slow/unreachable Redis must not stall boot;
// the consumers fall back to lazy creation on first use if this has not finished.
void warmQueueEvents().catch((err) => {
  app.log.warn({ err }, "QueueEvents warm-up failed; consumers will connect lazily");
});

// Start
try {
  await app.listen({ port: env.PORT, host: env.HOST });

  // The AI and docs sidecars are not started here: each spawns on its first
  // request and exits after AI_SIDECAR_IDLE_TIMEOUT, so an idle server holds no
  // Python process.
  enableLazyAiDispatcher();
  enableLazyDocsDispatcher();
  const gpuLine = gpuBootLine(gatherSystemProperties().gpu_present, gpuDisabledByEnv(process.env));
  // One entry per line: pino escapes newlines, so a joined banner would print
  // as a single unreadable JSON string.
  for (const line of [
    `SnapOtter v${APP_VERSION} running on port ${env.PORT}`,
    gpuLine,
    `[INFO] Rate limit: ${env.RATE_LIMIT_PER_MIN > 0 ? `${env.RATE_LIMIT_PER_MIN}/min` : "disabled"}`,
    `[INFO] Upload limit: ${env.MAX_UPLOAD_SIZE_MB > 0 ? `${env.MAX_UPLOAD_SIZE_MB} MB` : "unlimited"}`,
    `[INFO] Trust proxy: ${env.TRUST_PROXY}`,
    `[INFO] Storage: ${env.STORAGE_MODE}${env.STORAGE_MODE === "s3" ? ` (${env.S3_BUCKET})` : ""}`,
    enterpriseLicense
      ? `[INFO] Enterprise license: ${enterpriseLicense.org} (${enterpriseLicense.plan})`
      : "[INFO] Edition: Community",
  ]) {
    logger.info(line);
  }

  // Queue AI bundles that were installed before a base-venv image upgrade
  // (#5798) and any bundles requested via AI_PRELOAD_BUNDLES. Fire and forget:
  // the downloads are tens of GB and must not hold the health endpoint down.
  // install_feature.py keeps its own disk pre-check and checksum/signature
  // verification, so this path is the same one the admin route uses.
  const startupBundleTasks = (async () => {
    const pendingResults = await reinstallPendingBundles();
    if (pendingResults.length > 0) {
      app.log.info(
        { results: pendingResults },
        "Queued previously installed AI bundles for reinstall after base venv upgrade",
      );
    }
    if (env.AI_PRELOAD_BUNDLES.length > 0) {
      const results = await preloadBundles(env.AI_PRELOAD_BUNDLES);
      app.log.info({ results }, "AI bundle preload finished queueing");
    }
  })();
  void startupBundleTasks.catch((err) =>
    app.log.warn({ err }, "AI bundle startup queueing failed; install the bundles from Settings"),
  );
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

// Graceful shutdown
const SHUTDOWN_TIMEOUT_MS = 30000;
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopInterruptedInstallRecovery();
  logger.info(`${signal} received, shutting down gracefully...`);

  const forceExit = setTimeout(() => {
    logger.error("Shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    await app.close();
    logger.info("HTTP server closed");
  } catch (err) {
    logger.error({ err }, "Error closing HTTP server");
  }

  // Stop accepting queued work and let active jobs finish before tearing down
  // any service those jobs may still be using.
  try {
    await closeWorkers();
  } catch (err) {
    logger.error({ err }, "Error closing workers");
  }

  try {
    const { shutdownDispatcher, shutdownDocsDispatcher, shutdownOcrDispatcher } = await import(
      "@snapotter/ai"
    );
    shutdownDispatcher();
    await Promise.all([shutdownDocsDispatcher(), shutdownOcrDispatcher()]);
    logger.info("Python dispatchers shut down");
  } catch {
    // AI package may not be available
  }

  try {
    const { shutdownBrowser } = await import("./lib/browser-service.js");
    await shutdownBrowser();
    logger.info("Browser service shut down");
  } catch {
    // Browser service may not have been initialized
  }

  try {
    await shutdownAnalytics();
    logger.info("Analytics flushed");
  } catch {
    // analytics shutdown is best-effort
  }

  try {
    await shutdownTracing();
  } catch {
    // tracing shutdown is best-effort
  }

  try {
    await closeFlowProducer();
    await closeQueueEvents();
    await closeQueues();
    await stopCancelListener();
    const { stopAnalyticsGateListener } = await import("./lib/analytics-gate.js");
    await stopAnalyticsGateListener();
    await closeSharedSubscriber();
    await closeRedis();
    logger.info("Redis connections closed");
  } catch (err) {
    logger.error({ err }, "Error closing Redis connections");
  }

  try {
    await closeDb();
    logger.info("Database connection closed");
  } catch (err) {
    logger.error({ err }, "Error closing database");
  }

  clearTimeout(forceExit);
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
