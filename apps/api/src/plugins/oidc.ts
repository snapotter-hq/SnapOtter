import { randomUUID } from "node:crypto";
import type {} from "@fastify/cookie";
import { ANALYTICS_EVENTS, SafeError } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type * as OidcClient from "openid-client";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { sharedRedis } from "../jobs/connection.js";
import { trackEvent } from "../lib/analytics.js";
import { auditFromRequest, sanitizeAuditInput } from "../lib/audit.js";
import { isHttpsUrl } from "../lib/env.js";
import { reportError } from "../lib/error-report.js";
import {
  type ExternalAuthResult,
  resolveExternalUser,
  sanitizeUsername,
  UsernameRaceExhaustedError,
} from "../lib/external-auth-resolver.js";
import { authAttempts } from "../lib/metrics.js";
import {
  oidcDiscoveryFault,
  oidcTokenExchangeFault,
  oidcTokenExchangeFaultCode,
} from "../lib/oidc-faults.js";
import { isSecureRequest } from "../lib/secure-cookie.js";
import { evictExcessUserSessions, readMaxSessionsPerUser } from "../lib/session-cookie.js";
import { createSessionToken, hashSessionToken } from "../lib/session-token.js";
import type { ExternalMfaOutcome, MfaPolicy } from "./mfa.js";

// ── Types ─────────────────────────────────────────────────────────

interface OidcStateCookie {
  state: string;
  nonce: string;
  codeVerifier: string;
}

// ── Consumed Login States ─────────────────────────────────────────

/**
 * How long a state stays "consumed" after a successful login. iOS Safari
 * sometimes requests the callback a second time with the same code and state
 * (#4021), and the IdP rejects the reused code. Remembering the state lets that
 * repeat go to the app, where the first response already set the session,
 * instead of ending on a login error. Per process: the repeat arrives within a
 * few hundred ms, so a restart in that gap is the only miss.
 */
const CONSUMED_STATE_TTL_MS = 60 * 1000;
const consumedStates = new Map<string, number>();

function markStateConsumed(state: string): void {
  const now = Date.now();
  for (const [key, expiresAt] of consumedStates) {
    if (expiresAt <= now) consumedStates.delete(key);
  }
  consumedStates.set(state, now + CONSUMED_STATE_TTL_MS);
}

function isStateConsumed(state: string): boolean {
  const expiresAt = consumedStates.get(state);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    consumedStates.delete(state);
    return false;
  }
  return true;
}

// ── Lazy Discovery Cache ──────────────────────────────────────────

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// How long a failed discovery is answered from memory. Without it, every
// logout on a process with no cached discovery waited out the full logout
// timeout for as long as the IdP was down, and every login attempt waited on
// openid-client's own 30s (#4713). Short, so a recovered IdP is picked up
// again without a restart.
const FAILED_DISCOVERY_TTL_MS = 30_000;

let oidcPromise: Promise<typeof OidcClient> | null = null;

function loadOidc(): Promise<typeof OidcClient> {
  oidcPromise ??= import("openid-client").catch((err) => {
    oidcPromise = null;
    throw err;
  });
  return oidcPromise;
}

let cachedConfig: { config: OidcClient.Configuration; cachedAt: number } | null = null;

// Keyed on the issuer so a changed OIDC_ISSUER_URL never inherits the old
// one's failure. `logoutTimeout` marks a logout that stopped waiting while
// the discovery itself kept going.
let failedDiscovery: {
  issuer: string;
  fault: SafeError;
  failedAt: number;
  logoutTimeout: boolean;
} | null = null;

// The discovery in progress, so concurrent callers share one request to the
// IdP instead of each starting their own.
let inflightDiscovery: { issuer: string; promise: Promise<OidcClient.Configuration> } | null = null;

/**
 * Test hook: clear the module-level discovery cache, failures included, so a
 * test can force a cold discovery independent of execution order. Production
 * code never calls this.
 */
export function resetOidcDiscoveryCacheForTests(): void {
  cachedConfig = null;
  failedDiscovery = null;
  inflightDiscovery = null;
}

/**
 * Test hook: age the remembered discovery failure past its window, so a test
 * can watch the next request ask the IdP again without waiting 30s.
 */
export function expireOidcDiscoveryFailureForTests(): void {
  if (failedDiscovery) failedDiscovery.failedAt -= FAILED_DISCOVERY_TTL_MS;
}

function rememberDiscoveryFailure(issuer: string, fault: SafeError, logoutTimeout = false): void {
  failedDiscovery = { issuer, fault, failedAt: Date.now(), logoutTimeout };
}

function recentDiscoveryFailure(issuer: string): typeof failedDiscovery {
  if (failedDiscovery?.issuer !== issuer) return null;
  if (Date.now() - failedDiscovery.failedAt >= FAILED_DISCOVERY_TTL_MS) return null;
  return failedDiscovery;
}

function freshCachedConfig(): OidcClient.Configuration | null {
  if (cachedConfig && Date.now() - cachedConfig.cachedAt < CACHE_TTL_MS) {
    return cachedConfig.config;
  }
  return null;
}

async function discover(issuer: string): Promise<OidcClient.Configuration> {
  const oidc = await loadOidc();
  let config: OidcClient.Configuration;
  try {
    config = await oidc.discovery(
      new URL(issuer),
      env.OIDC_CLIENT_ID,
      env.OIDC_CLIENT_SECRET,
      undefined,
      {
        // No request in scope here; this gates plain-http issuer URLs for dev
        // setups, so only the declared origin matters. The scheme is parsed, so
        // an "HTTPS://" spelling can't switch insecure discovery on (#1775).
        // isHttpsUrl is false for an unparseable value, but with OIDC on the
        // boot check in env.ts only lets an http(s) URL through.
        execute: isHttpsUrl(env.EXTERNAL_URL) ? undefined : [oidc.allowInsecureRequests],
      },
    );
  } catch (err) {
    const fault = oidcDiscoveryFault(err);
    rememberDiscoveryFailure(issuer, fault);
    throw fault;
  }
  cachedConfig = { config, cachedAt: Date.now() };
  if (failedDiscovery?.issuer === issuer) failedDiscovery = null;
  return config;
}

/**
 * The cached discovery, or a fresh one. Rejects with the classified SafeError
 * from oidcDiscoveryFault. A recent failure for the same issuer is replayed
 * instead of asking the IdP again. The replayed error is the same object
 * each time, so its stack is the first failure's. A logout that only gave up
 * waiting is not replayed here: login joins the discovery still running,
 * so a slow but working IdP isn't locked out for the whole window.
 */
async function getOrDiscoverConfig(): Promise<OidcClient.Configuration> {
  const cached = freshCachedConfig();
  if (cached) return cached;

  const issuer = env.OIDC_ISSUER_URL;
  const failure = recentDiscoveryFailure(issuer);
  if (failure && !failure.logoutTimeout) throw failure.fault;
  if (inflightDiscovery?.issuer === issuer) return inflightDiscovery.promise;

  const promise = discover(issuer).finally(() => {
    if (inflightDiscovery?.promise === promise) inflightDiscovery = null;
  });
  inflightDiscovery = { issuer, promise };
  return promise;
}

// openid-client waits 30s by default; a logout click shouldn't. This is a
// race rather than discovery's own `timeout` option because that option is
// copied onto the cached Configuration, so a logout that filled the cache
// would also cut the login token exchange down to 5s.
const LOGOUT_DISCOVERY_TIMEOUT_MS = 5_000;

/**
 * Discovery for the logout path, bounded by LOGOUT_DISCOVERY_TIMEOUT_MS. Every
 * failure is an operational SafeError: an unreachable, slow, or misconfigured
 * IdP is an environment problem, not a SnapOtter bug. Any recent failure,
 * a timed-out logout included, is answered at once, so during an outage only
 * the first logout waits (#4713). The discovery that outlived a timeout keeps
 * running: its success fills the cache and clears the failure, its failure
 * replaces it, and Promise.race handles a late rejection.
 */
async function discoverForLogout(): Promise<OidcClient.Configuration> {
  const issuer = env.OIDC_ISSUER_URL;
  const failure = freshCachedConfig() ? null : recentDiscoveryFailure(issuer);
  if (failure) throw failure.fault;

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const fault = new SafeError("OIDC discovery timed out", { code: "OIDC_DISCOVERY_TIMEOUT" });
      rememberDiscoveryFailure(issuer, fault, true);
      reject(fault);
    }, LOGOUT_DISCOVERY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([getOrDiscoverConfig(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The provider's end_session_endpoint for RP-initiated logout, or null when
 * it advertises none. Any cached discovery is used as is, however old, so a
 * warm process never waits on the IdP to log out. A cold one (fresh after a
 * restart, or a replica that has served no login yet) discovers first:
 * returning null there would skip the IdP logout and leave its session open
 * (#1787). Rejects with a SafeError when that discovery fails or times out.
 */
export async function getOidcEndSessionEndpoint(): Promise<string | null> {
  const config = cachedConfig?.config ?? (await discoverForLogout());
  return config.serverMetadata().end_session_endpoint ?? null;
}

// ── Username helpers ──────────────────────────────────────────────

function deriveUsername(claims: Record<string, unknown>): string {
  const claimKey = env.OIDC_USERNAME_CLAIM;

  // 1. Try the configured claim
  if (claimKey && typeof claims[claimKey] === "string" && (claims[claimKey] as string).length > 0) {
    return claims[claimKey] as string;
  }

  // 2. Try preferred_username (if different from configured claim)
  if (
    claimKey !== "preferred_username" &&
    typeof claims.preferred_username === "string" &&
    claims.preferred_username.length > 0
  ) {
    return claims.preferred_username;
  }

  // 3. Email local part
  if (typeof claims.email === "string" && claims.email.includes("@")) {
    return claims.email.split("@")[0];
  }

  // 4. Name
  if (typeof claims.name === "string" && claims.name.length > 0) {
    return claims.name;
  }

  // 5. Subject (always present)
  return claims.sub as string;
}

// ── Helpers ───────────────────────────────────────────────────────

const SESSION_DURATION_MS = env.SESSION_DURATION_HOURS * 60 * 60 * 1000;

// Returns the reply so the async route handlers' `return redirectToLogin(...)`
// hands it back to Fastify. Resolving undefined after a send makes Fastify
// send again while the app's async onSend hooks run, and the second writeHead
// throws ERR_HTTP_HEADERS_SENT.
function redirectToLogin(reply: FastifyReply, errorCode: string): FastifyReply {
  return reply.redirect(`${env.BASE_PATH}/login?error=${errorCode}`);
}

/**
 * Record a failed OIDC login: bump the Prometheus auth counter and emit the
 * auth_login_failed analytics event, mirroring the password login path so
 * OIDC failures are visible in analytics too.
 */
function recordOidcFailure(): void {
  authAttempts.inc({ method: "oidc", result: "failure" });
  void trackEvent(ANALYTICS_EVENTS.AUTH_LOGIN_FAILED, { method: "oidc" });
}

/**
 * Discovery for the login and callback routes. A failure is logged, with a
 * message that names an http issuer on an https deployment rather than
 * calling the IdP unreachable (#1775), and reported once as an operational
 * SafeError (#1869): request.log has no Sentry bridge, and the caller turns
 * the failure into a redirect, so the global handler never sees it. Returns
 * the fault for the caller's redirect and audit row.
 */
async function discoverForSignIn(
  request: FastifyRequest,
): Promise<{ config: OidcClient.Configuration } | { fault: SafeError }> {
  try {
    return { config: await getOrDiscoverConfig() };
  } catch (err) {
    const fault = err instanceof SafeError ? err : oidcDiscoveryFault(err);
    request.log.error(
      { err: fault.cause ?? fault, code: fault.code },
      fault.code === "OIDC_ISSUER_SCHEME_MISMATCH"
        ? "OIDC discovery refused: OIDC_ISSUER_URL is http but EXTERNAL_URL is https, and openid-client refuses plain-http issuers for an https deployment"
        : "OIDC discovery failed",
    );
    void reportError(fault, {
      source: "http",
      route: request.routeOptions?.url,
      method: request.method,
      subsystem: "oidc-login",
    });
    return { fault };
  }
}

// ── OIDC Routes ───────────────────────────────────────────────────

/**
 * Log once at boot when the issuer is plain http (#1879). http issuers stay
 * allowed, since LAN and dev setups rely on them, but the IdP traffic then
 * runs unencrypted, or, on an https deployment, every sign-in is refused, and
 * neither used to leave a trace in the log. A warning rather than reportError:
 * this is configuration, not a fault. An issuer that doesn't parse is skipped
 * here; discovery reports it on the first login.
 */
function warnIfPlainHttpIssuer(app: FastifyInstance): void {
  let issuer: URL;
  try {
    issuer = new URL(env.OIDC_ISSUER_URL);
  } catch {
    return;
  }
  if (issuer.protocol !== "http:") return;
  const message = isHttpsUrl(env.EXTERNAL_URL)
    ? "OIDC_ISSUER_URL is plain http but EXTERNAL_URL is https, so every SSO sign-in is refused. Use an https URL for the identity provider."
    : "OIDC_ISSUER_URL is plain http: OIDC discovery, the login code exchange, and the tokens SnapOtter receives travel unencrypted and can be read or altered on the network. Use an https URL for the identity provider.";
  app.log.warn({ issuerHost: issuer.host }, message);
}

export async function oidcRoutes(app: FastifyInstance): Promise<void> {
  if (!env.OIDC_ENABLED) {
    // Keep the entry point registered so an admin probing SSO gets a gate that
    // names the disabled feature instead of the generic 404 (#4357). Same
    // plain `{ error }` body the other enterprise gates use.
    app.get(
      "/api/auth/oidc/login",
      { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
      async (_request: FastifyRequest, reply: FastifyReply) =>
        reply.status(403).send({ error: "OIDC SSO is not enabled" }),
    );
    return;
  }
  warnIfPlainHttpIssuer(app);

  // GET /api/auth/oidc/login
  app.get(
    "/api/auth/oidc/login",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const discovered = await discoverForSignIn(request);
      if ("fault" in discovered) return redirectToLogin(reply, "oidc_provider_unreachable");
      const { config } = discovered;
      const oidc = await loadOidc();

      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

      const redirectUri = `${env.EXTERNAL_URL}/api/auth/oidc/callback`;

      // Store OIDC state in a signed cookie
      const statePayload: OidcStateCookie = { state, nonce, codeVerifier };
      const cookieValue = reply.signCookie(JSON.stringify(statePayload));

      reply.setCookie("oidc-state", cookieValue, {
        httpOnly: true,
        sameSite: "lax",
        secure: isSecureRequest(request),
        path: `${env.BASE_PATH}/api/auth/oidc`,
        maxAge: 600, // 10 minutes
        signed: false, // already signed manually
      });

      const authorizationUrl = oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: env.OIDC_SCOPES,
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });

      return reply.redirect(authorizationUrl.href);
    },
  );

  // GET /api/auth/oidc/callback
  app.get(
    "/api/auth/oidc/callback",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      // 1. Validate state from signed cookie
      const rawCookie = request.cookies?.["oidc-state"];
      if (!rawCookie) {
        request.log.warn("OIDC callback: missing state cookie");
        return redirectToLogin(reply, "oidc_session_expired");
      }

      // Clear the cookie immediately
      reply.clearCookie("oidc-state", {
        path: `${env.BASE_PATH}/api/auth/oidc`,
        httpOnly: true,
        sameSite: "lax",
        secure: isSecureRequest(request),
      });

      const unsigned = request.unsignCookie(rawCookie);
      if (!unsigned.valid || !unsigned.value) {
        request.log.warn("OIDC callback: invalid cookie signature");
        return redirectToLogin(reply, "oidc_session_expired");
      }

      let storedState: OidcStateCookie;
      try {
        storedState = JSON.parse(unsigned.value) as OidcStateCookie;
      } catch {
        request.log.warn("OIDC callback: malformed state cookie");
        return redirectToLogin(reply, "oidc_session_expired");
      }

      // Validate state parameter matches
      const query = request.query as Record<string, string>;
      if (query.state !== storedState.state) {
        request.log.warn("OIDC callback: state mismatch");
        return redirectToLogin(reply, "oidc_session_expired");
      }

      // A repeat of a callback that already signed this browser in.
      if (isStateConsumed(storedState.state)) {
        request.log.info("OIDC callback: state already used by a successful login");
        return reply.redirect(`${env.BASE_PATH}/`);
      }

      const audit = auditFromRequest(request);

      // Check for error response from the IdP
      if (query.error) {
        request.log.warn(
          { error: query.error, description: query.error_description },
          "OIDC IdP returned error",
        );
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          reason: sanitizeAuditInput(String(query.error)),
        });
        return redirectToLogin(reply, "oidc_auth_failed");
      }

      // 2. Exchange authorization code for tokens
      const discovered = await discoverForSignIn(request);
      if ("fault" in discovered) {
        // Same trail as every other failed callback: the metric, the
        // analytics event, and an audit row whose reason tells an admin which
        // way discovery failed (discovery_failed, discovery_timeout, or
        // issuer_scheme_mismatch).
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          reason: String(discovered.fault.code)
            .replace(/^OIDC_/, "")
            .toLowerCase(),
        });
        return redirectToLogin(reply, "oidc_provider_unreachable");
      }
      const { config } = discovered;
      const oidc = await loadOidc();

      let tokenResponse: Awaited<ReturnType<typeof OidcClient.authorizationCodeGrant>>;
      try {
        const callbackUrl = new URL(`${env.EXTERNAL_URL}/api/auth/oidc/callback`);
        // Copy the query parameters from the actual request
        for (const [key, value] of Object.entries(query)) {
          callbackUrl.searchParams.set(key, value);
        }

        tokenResponse = await oidc.authorizationCodeGrant(config, callbackUrl, {
          pkceCodeVerifier: storedState.codeVerifier,
          expectedNonce: storedState.nonce,
          expectedState: storedState.state,
        });
      } catch (err) {
        // The twin of this request may have finished its login while this
        // one was waiting on the IdP (#4021).
        if (isStateConsumed(storedState.state)) {
          request.log.info("OIDC callback: duplicate request lost the code race to a login");
          return reply.redirect(`${env.BASE_PATH}/`);
        }
        request.log.error({ err }, "OIDC token exchange failed");
        // An expired or replayed code (invalid_grant) or access_denied is the
        // user's doing and stays out of Sentry. Anything else, an IdP that is
        // down or answers 5xx, rejected client credentials, a redirect_uri the
        // IdP doesn't accept, fails every SSO login and is reported once,
        // under a constant message, so no code, state, or token reaches the
        // event (#1869).
        const faultCode = oidcTokenExchangeFaultCode(err);
        if (faultCode) {
          void reportError(oidcTokenExchangeFault(faultCode, err), {
            source: "http",
            route: request.routeOptions?.url,
            method: request.method,
            subsystem: "oidc-login",
          });
        }
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", { reason: "token_exchange_failed" });
        return redirectToLogin(reply, "oidc_auth_failed");
      }

      // 3. Extract claims from ID token
      const claims = tokenResponse.claims();
      if (!claims) {
        request.log.error("OIDC callback: no ID token claims");
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", { reason: "no_id_token" });
        return redirectToLogin(reply, "oidc_auth_failed");
      }

      const sub = claims.sub;
      const email = typeof claims.email === "string" ? claims.email : undefined;
      const emailVerified = claims.email_verified === true;
      const rawUsername = deriveUsername(claims as Record<string, unknown>);
      const derivedUsername = sanitizeUsername(rawUsername);
      const idToken = tokenResponse.id_token ?? null;

      // 4. User resolution (delegated to shared resolver)
      let result: ExternalAuthResult;
      try {
        result = await resolveExternalUser({
          provider: "oidc",
          externalId: sub,
          email,
          emailVerified,
          username: derivedUsername,
          autoCreate: env.OIDC_AUTO_CREATE_USERS,
          autoLink: env.OIDC_AUTO_LINK_USERS,
          defaultRole: env.OIDC_DEFAULT_ROLE,
          logger: request.log,
          ip: request.ip,
          requestId: request.id,
        });
      } catch (err) {
        // Losing the username race on every retry is a login outcome, not a
        // server fault (#978): the user lands on the login page with an error
        // like every other denial instead of a bare 500 mid-redirect. Anything
        // else the resolver throws is a fault and keeps surfacing as one.
        if (!(err instanceof UsernameRaceExhaustedError)) throw err;
        request.log.error(
          { err, externalId: sub },
          "OIDC callback: auto-create exhausted its username-race retries",
        );
        // Caught here, the error never reaches the global handler's
        // reportError; report explicitly so the contention stays visible.
        void reportError(err, {
          source: "http",
          route: request.routeOptions?.url,
          method: request.method,
          subsystem: "external-auth",
        });
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          reason: "auto_create_race_exhausted",
          externalId: sanitizeAuditInput(String(sub)),
          // Not `username`: auditLog reads that key as the actor.
          attemptedUsername: derivedUsername,
        });
        return redirectToLogin(reply, "oidc_auth_failed");
      }

      if (result.action === "denied" || !result.user) {
        recordOidcFailure();
        if (result.deniedReason === "user_limit_reached") {
          return redirectToLogin(reply, "oidc_user_limit_reached");
        }
        return redirectToLogin(reply, "oidc_user_not_authorized");
      }

      const resolvedUser = result.user;

      // This read decides whether MFA gets checked at all, so a DB error here
      // must fail the login, never silently skip MFA for an enrolled user.
      let dbUser: { totpEnabled: boolean } | undefined;
      try {
        [dbUser] = await db
          .select({ totpEnabled: schema.users.totpEnabled })
          .from(schema.users)
          .where(eq(schema.users.id, resolvedUser.id));
      } catch (err) {
        request.log.error(
          { err, userId: resolvedUser.id },
          "OIDC callback: failed to read MFA enrollment status",
        );
        // request.log has no Sentry bridge, and by catching here the error
        // never reaches the global handler's reportError. Report explicitly
        // so a database fault denying every SSO login is visible in triage.
        // The subsystem tag tells it apart from the MFA-policy fault below:
        // an operational fault groups by its code, so the two can share an
        // issue.
        void reportError(err, {
          source: "http",
          route: request.routeOptions?.url,
          method: request.method,
          statusCode: 503,
          subsystem: "mfa-enrollment",
        });
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          userId: resolvedUser.id,
          username: resolvedUser.username,
          reason: "mfa_check_error",
        });
        return redirectToLogin(reply, "oidc_auth_failed");
      }

      // Two failures used to share one silent catch here and they want
      // opposite defaults (#815). A missing MFA module keeps the login
      // policy-free (an enrolled user still gets the challenge below). A
      // loaded module whose policy READ fails maps to the "unavailable"
      // sentinel instead: the stored policy may well be "required", so
      // unenrolled users fail closed rather than silently skipping the
      // policy.
      const totpEnabled = dbUser?.totpEnabled ?? false;
      let mfaOutcome: ExternalMfaOutcome = totpEnabled ? "challenge" : "proceed";
      let mfaModule: typeof import("./mfa.js") | undefined;
      try {
        mfaModule = await import("./mfa.js");
      } catch (err) {
        // Unreachable today: index.ts imports mfa.js statically at boot, so a
        // broken module means the server never started. Kept as a guard for a
        // future conditional registration; if it ever fires, logins proceed
        // policy-free, which must never be silent.
        request.log.error(
          { err },
          "OIDC callback: MFA module failed to load; proceeding without policy",
        );
      }
      if (mfaModule) {
        let policy: MfaPolicy | "unavailable" = "unavailable";
        try {
          policy = await mfaModule.getMfaPolicy();
        } catch (err) {
          request.log.error(
            { err, userId: resolvedUser.id },
            "OIDC callback: failed to read the MFA policy",
          );
          // request.log has no Sentry bridge, and by catching here the error
          // never reaches the global handler's reportError. Report explicitly
          // so a settings fault denying logins is visible in triage.
          void reportError(err, {
            source: "http",
            route: request.routeOptions?.url,
            method: request.method,
            statusCode: 503,
            subsystem: "mfa-policy",
          });
        }
        mfaOutcome = mfaModule.resolveExternalLoginMfaOutcome(
          policy,
          resolvedUser.role,
          totpEnabled,
        );
      }

      if (mfaOutcome === "challenge") {
        const mfaToken = randomUUID();
        const redis = sharedRedis();
        await redis.setex(`mfa:${mfaToken}`, 300, resolvedUser.id);
        await audit("MFA_CHALLENGE_ISSUED", {
          userId: resolvedUser.id,
          username: resolvedUser.username,
        });
        return reply.redirect(`${env.BASE_PATH}/login?mfaToken=${mfaToken}`);
      }

      if (mfaOutcome === "enrollment_required") {
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          userId: resolvedUser.id,
          username: resolvedUser.username,
          reason: "mfa_enrollment_required",
        });
        return redirectToLogin(reply, "mfa_enrollment_required");
      }

      if (mfaOutcome !== "proceed") {
        // "policy_unavailable" today, and by construction any future outcome
        // variant nobody wires up here: only an explicit "proceed" reaches
        // session creation, so drift fails closed instead of recreating
        // #815's fail-open.
        recordOidcFailure();
        await audit("OIDC_LOGIN_FAILED", {
          userId: resolvedUser.id,
          username: resolvedUser.username,
          reason: "mfa_policy_unavailable",
        });
        return redirectToLogin(reply, "mfa_policy_unavailable");
      }

      // 5. Create session
      const maxSessions = await readMaxSessionsPerUser();
      const token = createSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

      await db.transaction(async (tx) => {
        const sessionId = hashSessionToken(token);
        await tx.insert(schema.sessions).values({
          id: sessionId,
          userId: resolvedUser.id,
          expiresAt,
          idToken,
        });
        await evictExcessUserSessions(tx, resolvedUser.id, maxSessions, sessionId);
      });

      markStateConsumed(storedState.state);
      authAttempts.inc({ method: "oidc", result: "success" });
      void trackEvent(ANALYTICS_EVENTS.AUTH_LOGIN, { method: "oidc" });
      await audit("OIDC_LOGIN_SUCCESS", {
        userId: resolvedUser.id,
        username: resolvedUser.username,
      });

      // 6. Set session cookie
      reply.setCookie("snapotter-session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: isSecureRequest(request),
        path: `${env.BASE_PATH}/`,
        maxAge: env.SESSION_DURATION_HOURS * 3600,
      });

      // 7. Redirect to app
      return reply.redirect(`${env.BASE_PATH}/`);
    },
  );
}
