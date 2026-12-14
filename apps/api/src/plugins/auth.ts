import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  ANALYTICS_EVENTS,
  type AuthLoginFailureReason,
  DEFAULT_PASSWORD_MIN_LENGTH,
  isPasswordRuleEnabled,
  PASSWORD_MAX_CODE_UNITS,
  PASSWORD_MAX_LENGTH,
  type PasswordRule,
  SafeError,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_PATTERN,
} from "@snapotter/shared";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { sharedRedis } from "../jobs/connection.js";
import { trackEvent } from "../lib/analytics.js";
import { isAnonymousUserId } from "../lib/anonymous-user.js";
import { auditFromRequest, sanitizeAuditInput } from "../lib/audit.js";
import { isEnterpriseFeatureEnabled } from "../lib/enterprise-feature.js";
import { isAuthOptional, isHttpsUrl, isSsoBreakGlassActive, isSsoOnly } from "../lib/env.js";
import { reportError } from "../lib/error-report.js";
import { isHealthProbe } from "../lib/health-probe.js";
import { assertNotLastAdmin, LastAdminError } from "../lib/last-admin.js";
import { logger } from "../lib/logger.js";
import {
  checkLoginThrottle,
  clearLoginFailures,
  LOGIN_THROTTLE_MESSAGE,
  LOGIN_THROTTLED,
  type LoginThrottleConfig,
  loginRateLimitError,
  recordLoginFailure,
} from "../lib/login-throttle.js";
import { authAttempts } from "../lib/metrics.js";
import { normalizePassword, passwordCandidates } from "../lib/password-form.js";
import { rateLimitMax } from "../lib/rate-limit-max.js";
import {
  evictExcessUserSessions,
  readMaxSessionsPerUser,
  setSessionCookie,
} from "../lib/session-cookie.js";
import { createSessionToken, hashSessionToken } from "../lib/session-token.js";
import {
  getSettingNumber,
  getSettingStrict,
  parseNumericSettingValue,
} from "../lib/settings-helpers.js";
import { userLimitReached } from "../lib/user-limit.js";
import {
  canAssignRole,
  canManageTargetRole,
  getPermissions,
  hasEffectivePermission,
  isDisabledRole,
  requirePermission,
} from "../permissions.js";
import type { ExternalMfaOutcome, MfaPolicy } from "./mfa.js";

const scryptAsync = promisify(scrypt);

// ── Types ─────────────────────────────────────────────────────────

export class EscalationDeniedError extends Error {
  constructor() {
    super("Cannot manage a user beyond your role authority");
    this.name = "EscalationDeniedError";
  }
}

export interface AuthUser {
  id: string;
  username: string;
  role: string;
  apiKeyPermissions?: string[];
}

// ── Password hashing ──────────────────────────────────────────────

const SALT_LENGTH = 32;
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH).toString("hex");
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  const storedBuf = Buffer.from(hash, "hex");
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

/**
 * Check a typed password against a stored user hash (#2056). The normalized form is
 * tried first, since that is what every hash made from now on is built from; when the
 * text as typed differs from it, that is tried second, because a hash made before
 * normalization was built from the raw text. `legacy` says the second try is the one
 * that matched, so the caller can upgrade the hash. API keys and SCIM tokens do not go
 * through this; they are compared as they are with verifyPassword.
 *
 * The number of scrypt runs depends only on the typed text, never on whether the user
 * exists: the unknown-user path in login runs this same function against a dummy hash.
 */
async function verifyUserPassword(
  password: string,
  stored: string,
): Promise<{ valid: boolean; legacy: boolean }> {
  for (const [index, candidate] of passwordCandidates(password).entries()) {
    if (await verifyPassword(candidate, stored)) return { valid: true, legacy: index > 0 };
  }
  return { valid: false, legacy: false };
}

/**
 * Re-hash a password that matched only as typed (a hash from before #2056) from its
 * normalized form, so the other spelling of it works from now on. Best effort: the
 * sign-in already succeeded. The update names the hash it verified, so it can never
 * overwrite a password changed in the meantime.
 */
async function upgradeLegacyPasswordHash(
  request: FastifyRequest,
  userId: string,
  verifiedHash: string,
  password: string,
): Promise<string | undefined> {
  try {
    const upgraded = await hashPassword(normalizePassword(password));
    await db
      .update(schema.users)
      .set({ passwordHash: upgraded })
      .where(and(eq(schema.users.id, userId), eq(schema.users.passwordHash, verifiedHash)));
    return upgraded;
  } catch (err) {
    request.log.warn({ err, userId }, "Could not upgrade a password hash to its normalized form");
    // request.log has no Sentry bridge, and a fault that persists leaves the other
    // spelling of this password failing for good, so it has to be seen (#2056).
    void reportError(err, {
      source: "http",
      route: request.routeOptions?.url,
      method: request.method,
      subsystem: "password-hash-upgrade",
    });
  }
}

/**
 * Stand-in hash used to equalize login timing for usernames that don't exist (or
 * have no local password). Without it, a login attempt for an unknown username
 * returns as soon as the user lookup misses, while a wrong password for a real user
 * waits on a full scrypt run. That gap is a timing side-channel an attacker can use
 * to enumerate valid usernames even though both cases return an identical 401 body.
 * Running verifyUserPassword against this hash pays the same scrypt cost on the
 * "unknown user" path so the two cases are timing-indistinguishable.
 *
 * It only has to be well formed: a salt and a key of the lengths hashPassword makes,
 * so verifyPassword runs scrypt and the constant-time compare exactly as it does for
 * a real hash. Its result is discarded, so it never authenticates anyone. A constant,
 * not a hash built on first use: built lazily, the first unknown-user login after boot
 * ran one scrypt computation more than a real user's wrong password (#2254).
 */
const DUMMY_HASH = `${"0".repeat(SALT_LENGTH * 2)}:${"0".repeat(KEY_LENGTH * 2)}`;

/**
 * Compute a fast lookup prefix for an API key.
 * Uses SHA-256 (not scrypt) so lookups are O(1) instead of O(n).
 */
export function computeKeyPrefix(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex").slice(0, 16);
}

/**
 * The password-policy rules a password broke. `rules` lists every one, so the
 * client can show them all at once; `rule` is the first, kept for clients that
 * read a single rule. `rule`, `rules` (and `minLength` or `maxLength`) travel in the 400 so a
 * client can word the failure in its own language; it can't read the policy
 * itself before the user has a usable password (#1446, #1569).
 */
interface PasswordRuleFailure {
  message: string;
  rule: PasswordRule;
  rules: PasswordRule[];
  minLength?: number;
  maxLength?: number;
}

export async function validatePasswordStrength(typed: string): Promise<PasswordRuleFailure | null> {
  // Before normalizing: a hard body-size guard to protect the NFKC normalization
  // step from pathological inputs. Normal usage never hits this.
  if (typed.length > PASSWORD_MAX_CODE_UNITS) {
    return {
      message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
      rule: "maxLength",
      rules: ["maxLength"],
      maxLength: PASSWORD_MAX_LENGTH,
    };
  }

  // The rules judge the text that will be hashed, not the spelling it was typed in (#2056).
  const password = normalizePassword(typed);

  // Both the minimum and the maximum are measured in Unicode code points (#2310).
  if (Array.from(password).length > PASSWORD_MAX_LENGTH) {
    return {
      message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
      rule: "maxLength",
      rules: ["maxLength"],
      maxLength: PASSWORD_MAX_LENGTH,
    };
  }
  // A control character can be saved but never typed back: login refuses NUL
  // outright and browsers strip LF and CR from password inputs (#2055).
  if (/\p{Cc}/u.test(password)) {
    return {
      message: "Password must not contain control characters",
      rule: "controlCharacter",
      rules: ["controlCharacter"],
    };
  }
  // A lone UTF-16 surrogate can't be encoded. Node's UTF-8 turns each one into
  // U+FFFD before the hash sees it, so "\uD800" x8 and "\uFFFD" x8 hash alike and
  // every string of lone surrogates of that length would log in. Only an API
  // client can send one; a browser form can't produce it (#2170). With the u flag
  // a valid surrogate pair is one astral code point, so only a lone one matches.
  if (/\p{Cs}/u.test(password)) {
    return {
      message: "Password must not contain invalid characters (an unpaired UTF-16 surrogate)",
      rule: "invalidCharacter",
      rules: ["invalidCharacter"],
    };
  }

  const minLength = parseNumericSettingValue(
    "passwordMinLength",
    await getSettingStrict("passwordMinLength"),
    DEFAULT_PASSWORD_MIN_LENGTH,
  );
  const requireUpper = isPasswordRuleEnabled(
    "passwordRequireUppercase",
    await getSettingStrict("passwordRequireUppercase"),
  );
  const requireLower = isPasswordRuleEnabled(
    "passwordRequireLowercase",
    await getSettingStrict("passwordRequireLowercase"),
  );
  const requireDigit = isPasswordRuleEnabled(
    "passwordRequireDigit",
    await getSettingStrict("passwordRequireDigit"),
  );
  const requireSpecial = isPasswordRuleEnabled(
    "passwordRequireSpecial",
    await getSettingStrict("passwordRequireSpecial"),
  );

  // The rules mean "has an uppercase letter / a lowercase letter / a digit /
  // punctuation, a symbol or a space" in any script, so a Russian or Arabic
  // password isn't rejected for a rule it visibly meets (#1568). Special is an
  // allowlist of those three classes rather than "not a letter or number", which
  // would also pass invisible and control characters (a zero-width space, a tab,
  // NUL) that nobody can see or that the login page can't send.
  // Every rule is on only when stored as "true", which is how the Security tab
  // reads them via isPasswordRuleEnabled (#2026, #2036).
  const broken: { rule: PasswordRule; message: string }[] = [];
  // Characters, not UTF-16 code units: an astral character is two units, so four
  // of them used to meet a minimum of 8 (#2057). Code points are what NIST SP
  // 800-63B counts. It only runs when a password is set, so it locks nobody out.
  // The count is the smaller of the composed form and the NFKC form: the composed
  // form so a letter typed as a base plus a combining mark is one character, and
  // the NFKC form so a compatibility character that expands (U+FDFA becomes 18)
  // is not credited for the letters it turns into (#2056).
  const length = Math.min([...typed.normalize("NFC")].length, [...password].length);
  if (length < minLength)
    broken.push({
      rule: "minLength",
      message: `Password must be at least ${minLength} character${minLength === 1 ? "" : "s"}`,
    });
  if (requireUpper && !/\p{Lu}/u.test(password))
    broken.push({ rule: "uppercase", message: "Password must contain an uppercase letter" });
  if (requireLower && !/\p{Ll}/u.test(password))
    broken.push({ rule: "lowercase", message: "Password must contain a lowercase letter" });
  if (requireDigit && !/\p{Nd}/u.test(password))
    broken.push({ rule: "digit", message: "Password must contain a digit" });
  if (requireSpecial && !/[\p{P}\p{S}\p{Zs}]/u.test(password))
    broken.push({ rule: "special", message: "Password must contain a special character" });

  if (broken.length === 0) return null;
  const rules = broken.map((b) => b.rule);
  return {
    message: broken[0].message,
    rule: broken[0].rule,
    rules,
    ...(rules.includes("minLength") && { minLength }),
  };
}

/** The 400 body for a password that broke the policy. */
function weakPasswordBody({ message, rule, rules, minLength, maxLength }: PasswordRuleFailure) {
  return {
    error: message,
    code: "VALIDATION_ERROR",
    rule,
    rules,
    ...(minLength !== undefined && { minLength }),
    ...(maxLength !== undefined && { maxLength }),
  };
}

export function validateUsername(username: string): string | null {
  if (username.length < USERNAME_MIN_LENGTH || username.length > USERNAME_MAX_LENGTH) {
    return "Username must be between 3 and 50 characters";
  }
  if (!USERNAME_PATTERN.test(username)) {
    return "Username can only contain letters, numbers, dots, hyphens, and underscores";
  }
  if (username.toLowerCase() === "anonymous") {
    return "Username 'anonymous' is reserved";
  }
  return null;
}

// ── Zod schemas for auth request bodies ──────────────────────────

export const loginSchema = z.object({
  username: z.string().min(1, "Username is required").max(255, "Username too long"),
  password: z
    .string()
    .min(1, "Password is required")
    .max(PASSWORD_MAX_CODE_UNITS, "Password too long")
    .superRefine((val, ctx) => {
      if (Array.from(normalizePassword(val)).length > PASSWORD_MAX_LENGTH) {
        ctx.addIssue({
          code: z.ZodIssueCode.too_big,
          maximum: PASSWORD_MAX_LENGTH,
          type: "string",
          inclusive: true,
          message: `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
        });
      }
    }),
});

export const changePasswordSchema = z.object({
  // Longer than the cap can't be the current password; the handler says so as
  // "incorrect" instead of a schema failure with no reason (#2037).
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(1, "New password is required"),
});

export const registerSchema = z.object({
  username: z.string().min(1, "Username is required").max(255, "Username too long"),
  password: z.string().min(1, "Password is required"),
  role: z.string().optional(),
  team: z.string().optional(),
});

const updateUserSchema = z.object({
  role: z.string().optional(),
  team: z.string().optional(),
});

export const resetPasswordSchema = z.object({
  newPassword: z.string().min(1, "New password is required"),
});

// ── Request helpers ───────────────────────────────────────────────

/** Extract the authenticated user attached by authMiddleware. */
export function getAuthUser(request: FastifyRequest): AuthUser | null {
  return (request as FastifyRequest & { user?: AuthUser }).user ?? null;
}

/** Require an authenticated user, sending 401 if missing. */
export function requireAuth(request: FastifyRequest, reply: FastifyReply): AuthUser | null {
  const user = getAuthUser(request);
  if (!user) {
    reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
    return null;
  }
  return user;
}

/** Require an admin user, sending 403 if not admin. */
export function requireAdmin(request: FastifyRequest, reply: FastifyReply): AuthUser | null {
  const user = requireAuth(request, reply);
  if (!user) return null;
  if (user.role !== "admin") {
    reply.status(403).send({ error: "Admin access required", code: "FORBIDDEN" });
    return null;
  }
  return user;
}

// ── Session helpers ────────────────────────────────────────────────

/**
 * Per-route body cap for the auth and MFA JSON routes. The global bodyLimit
 * tracks the upload size (up to 1 GiB), and Fastify parses a JSON body before
 * the route's zod schema can reject it, so without this cap an anonymous
 * caller could make the server buffer an upload-sized login request (#2308).
 */
export const AUTH_BODY_LIMIT_BYTES = 16 * 1024;

const SESSION_DURATION_MS = env.SESSION_DURATION_HOURS * 60 * 60 * 1000;

// ── Default team + admin creation ──────────────────────────────────

/**
 * Seed the "Default" team that the rest of the platform assumes exists.
 *
 * The frontend People form always submits team "Default", and register,
 * external-auth-resolver, and SCIM all fall back to a "default-team-00000000"
 * placeholder ID for it. None of those create the row, so a fresh install has
 * no Default team and adding a member via the UI fails with "Team not found".
 * Seeding it here (idempotent) fixes that. The ID matches the placeholder the
 * fallback paths use so a real row and a fallback reference line up.
 */
export async function ensureDefaultTeam(): Promise<void> {
  await db
    .insert(schema.teams)
    .values({ id: schema.DEFAULT_TEAM_ID, name: "Default" })
    .onConflictDoNothing();
}

/**
 * The Default team's id: the team named "Default", else the seeded id (the
 * seeded team renamed). Register, SSO, and SCIM resolve it the same way, and
 * the bootstrap users need it explicitly (#1474): the seed above is skipped
 * when another team already holds the name, so the column default alone can
 * point at a team that doesn't exist.
 */
async function defaultTeamId(): Promise<string> {
  const [team] = await db
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(eq(schema.teams.name, "Default"));
  return team?.id ?? schema.DEFAULT_TEAM_ID;
}

export async function ensureAnonymousUser(): Promise<void> {
  const role = env.ANONYMOUS_ROLE;
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.id, "anonymous"));
  if (existing) {
    // The env is the source of truth for this synthetic row, so flipping
    // ANONYMOUS_ROLE and restarting takes effect instead of being ignored by
    // the early return this used to have (#778).
    if (existing.role !== role) {
      await db.update(schema.users).set({ role }).where(eq(schema.users.id, "anonymous"));
      logger.info(`Anonymous user role changed to '${role}'`);
    }
    return;
  }

  await db
    .insert(schema.users)
    .values({
      id: "anonymous",
      username: "anonymous",
      role,
      team: await defaultTeamId(),
      mustChangePassword: false,
      authProvider: "local",
    })
    .onConflictDoNothing();
}

export async function ensureDefaultAdmin(): Promise<void> {
  const existingUsers = await db.select().from(schema.users);
  if (existingUsers.some((user) => user.id !== "anonymous")) return;

  // Checked here, not in the env schema: an install that already has its admin
  // never uses this value and must keep booting with a stale one. Browsers strip
  // LF and CR from password inputs and login refuses NUL, so an admin created
  // from such a value could never sign in (#2085).
  if (/\p{Cc}/u.test(env.DEFAULT_PASSWORD)) {
    throw new Error(
      "DEFAULT_PASSWORD must not contain control characters (a trailing newline from a quoted compose or .env value, or Windows line endings in a secret file, is the usual cause)",
    );
  }
  // Login refuses an empty password and one past the cap, so either makes an
  // admin nobody can sign in as (#2307). An empty value reaches here from a
  // bare-metal `DEFAULT_PASSWORD=` line; the Docker entrypoint turns it into the
  // default instead.
  if (env.DEFAULT_PASSWORD.length === 0) {
    throw new Error("DEFAULT_PASSWORD must not be empty; sign-in refuses an empty password");
  }
  if (env.DEFAULT_PASSWORD.length > PASSWORD_MAX_CODE_UNITS) {
    throw new Error(
      `DEFAULT_PASSWORD must be at most ${PASSWORD_MAX_CODE_UNITS} characters; sign-in refuses a longer password`,
    );
  }
  if (Array.from(normalizePassword(env.DEFAULT_PASSWORD)).length > PASSWORD_MAX_LENGTH) {
    throw new Error(
      `DEFAULT_PASSWORD must be at most ${PASSWORD_MAX_LENGTH} characters; sign-in refuses a longer password`,
    );
  }

  const usernameError = validateUsername(env.DEFAULT_USERNAME);
  if (usernameError) {
    throw new Error(`DEFAULT_USERNAME is invalid: ${usernameError}`);
  }

  const id = randomUUID();
  const passwordHash = await hashPassword(normalizePassword(env.DEFAULT_PASSWORD));

  const mustChange = !env.SKIP_MUST_CHANGE_PASSWORD;

  const result = await db
    .insert(schema.users)
    .values({
      id,
      username: env.DEFAULT_USERNAME,
      passwordHash,
      role: "admin",
      team: await defaultTeamId(),
      mustChangePassword: mustChange,
    })
    .onConflictDoNothing();

  if (result.rowCount && result.rowCount > 0) {
    logger.info(
      mustChange
        ? `Default admin user '${env.DEFAULT_USERNAME}' created - password change required on first login`
        : `Default admin user '${env.DEFAULT_USERNAME}' created (password change skipped via env)`,
    );
  }
}

/**
 * Seed the three built-in roles (admin, editor, user) that the legacy SQLite
 * migration 0007_custom_roles.sql used to insert.  The Postgres baseline is
 * DDL-only, so these must be created at boot time instead.
 *
 * Uses onConflictDoNothing so the function is safe to call when:
 *  - Roles already exist from a previous boot
 *  - Roles were imported by the 1.x SQLite-to-Postgres data migrator
 */
// Must match ROLE_PERMISSIONS in permissions.ts (the 1.x post-0010 state).
export async function ensureBuiltinRoles(): Promise<void> {
  const builtinRoles = [
    {
      id: "builtin-admin",
      name: "admin",
      description: "Full administrative access",
      permissions: [
        "tools:use",
        "files:own",
        "files:all",
        "apikeys:own",
        "apikeys:all",
        "pipelines:own",
        "pipelines:all",
        "settings:read",
        "settings:write",
        "users:manage",
        "teams:manage",
        "features:manage",
        "system:health",
        "audit:read",
        "compliance:manage",
        "webhooks:manage",
        "security:manage",
      ],
      isBuiltin: true,
    },
    {
      id: "builtin-editor",
      name: "editor",
      description: "Can see all files and pipelines",
      permissions: [
        "tools:use",
        "files:own",
        "files:all",
        "apikeys:own",
        "pipelines:own",
        "pipelines:all",
        "settings:read",
      ],
      isBuiltin: true,
    },
    {
      id: "builtin-user",
      name: "user",
      description: "Basic tool access",
      permissions: ["tools:use", "files:own", "apikeys:own", "pipelines:own", "settings:read"],
      isBuiltin: true,
    },
  ];

  for (const role of builtinRoles) {
    await db.insert(schema.roles).values(role).onConflictDoNothing();
  }
}

// ── Login attempt limit ──────────────────────────────────────────

async function getLoginAttemptLimit(): Promise<number> {
  const [row] = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, "loginAttemptLimit"));
  if (row) {
    const parsed = parseInt(row.value, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return rateLimitMax(env.LOGIN_ATTEMPT_LIMIT);
}

// ── Per-username failed-login throttle (issue #820) ──────────────

/**
 * Resolve the throttle thresholds: DB setting override first, env default
 * otherwise. Unlike loginAttemptLimit, a stored 0 is a meaningful override
 * here (repo convention: 0 disables), so it wins over the env default.
 *
 * Both sides arrive validated: the env schema enforces int min 0 / min 1 at
 * boot, and the settings policy (loginThrottleMaxFailures integerSetting(0),
 * loginThrottleWindowSeconds integerSetting(1)) enforces the same bounds on
 * every DB write, so no re-sanitizing here.
 */
async function getLoginThrottleConfig(): Promise<LoginThrottleConfig> {
  return {
    maxFailures: await getSettingNumber(
      "loginThrottleMaxFailures",
      env.LOGIN_THROTTLE_MAX_FAILURES,
    ),
    windowS: await getSettingNumber("loginThrottleWindowSeconds", env.LOGIN_THROTTLE_WINDOW_S),
  };
}

/**
 * True when SSO enforcement is on (and licensed) and `username` is not the
 * break-glass account, so a local password login must not produce a session.
 * The settings are read strictly: getSettingString would answer "false" on a
 * database fault and switch enforcement off, so a fault throws instead and the
 * error handler answers 500 with no session written (the MFA policy read is
 * fail-closed for the same reason, #815).
 */
async function isLocalLoginRefusedBySso(username: string): Promise<boolean> {
  // The licence first: it needs no database read, so an unlicensed instance
  // never touches the settings table here.
  if (!(await isEnterpriseFeatureEnabled("sso_enforcement"))) return false;
  if ((await getSettingStrict("ssoEnforcement")) !== "true") return false;
  return username !== ((await getSettingStrict("ssoBreakGlassUsername")) ?? "");
}

/**
 * Whether AUTH_ENABLED=sso refuses this account's local password (#781). The
 * mode has no per-user opt-out: every non-admin loses local sign-in, and even
 * an admin only gets it back inside the time-limited break-glass window. That
 * window needs a restart to change, so it cannot be flipped on silently.
 */
function isLocalLoginRefusedBySsoOnly(user: { role: string } | undefined): boolean {
  if (!isSsoOnly(env)) return false;
  if (user?.role !== "admin") return true;
  return !isSsoBreakGlassActive(env);
}

// ── Auth routes ────────────────────────────────────────────────────

/** One place to emit a password login failure, so every path forwards a bounded reason (#4216). */
function trackPasswordFailure(reason: AuthLoginFailureReason): void {
  void trackEvent(ANALYTICS_EVENTS.AUTH_LOGIN_FAILED, { method: "password", reason });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/auth/login
  app.post(
    "/api/auth/login",
    {
      bodyLimit: AUTH_BODY_LIMIT_BYTES,
      config: {
        rateLimit: {
          // Per-IP abuse protection, separate from the per-username lockout
          // below. Its reply names the IP scope so the two 429s are not
          // mistaken for one another (#4429).
          max: getLoginAttemptLimit,
          timeWindow: "1 minute",
          errorResponseBuilder: loginRateLimitError,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!env.AUTH_ENABLED) {
        return reply.status(403).send({ error: "Authentication is disabled" });
      }

      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        const passwordIssue = parsed.error.issues.find(
          (i) => i.path[0] === "password" && i.code === "too_big",
        );
        if (passwordIssue) {
          const audit = auditFromRequest(request);
          const rawBody = request.body as Record<string, unknown> | null;
          const rawUsername = typeof rawBody?.username === "string" ? rawBody.username : "";

          trackPasswordFailure("other");
          await audit("LOGIN_FAILED", {
            username: sanitizeAuditInput(rawUsername),
            reason: "password_too_long",
          });

          return reply.status(400).send({
            error: passwordIssue.message,
            code: "VALIDATION_ERROR",
            rule: "maxLength",
            maxLength: PASSWORD_MAX_LENGTH,
          });
        }
        return reply.status(400).send({ error: "Username and password are required" });
      }
      const body = parsed.data;

      // Postgres rejects NUL bytes (\x00) in text columns.  Valid usernames
      // never contain NUL, so such credentials can never match -- return 401
      // immediately (same result SQLite produced by running the query).
      if (body.username.includes("\x00") || body.password.includes("\x00")) {
        return reply.status(401).send({ error: "Invalid credentials" });
      }
      // Login does not apply the password policy, and a lone surrogate is not
      // refused here either, on purpose: an account whose password was set with one
      // before #2170 must still sign in. It compares as U+FFFD, which is why setting
      // one is refused (validatePasswordStrength). Don't add the check here.

      const audit = auditFromRequest(request);
      const redis = sharedRedis();

      // Per-username throttle check, before user lookup: real and nonexistent
      // usernames share the same window state and the same 429, so the
      // response is not an enumeration oracle. Below the threshold nothing
      // changes and the dummy-scrypt timing equalization further down still
      // covers the unknown-user path.
      const throttleConfig = await getLoginThrottleConfig();
      const throttle = await checkLoginThrottle(redis, body.username, throttleConfig);
      if (throttle.throttled) {
        trackPasswordFailure("rate_limited");
        reply.header("Retry-After", String(throttle.retryAfterS));
        return reply.status(429).send({
          error: LOGIN_THROTTLE_MESSAGE,
          code: LOGIN_THROTTLED,
          retryAfter: throttle.retryAfterS,
        });
      }

      // Shared by the failed-verification paths below. The LOGIN_THROTTLED
      // audit event fires once per episode, on the failure that arms the
      // throttle; the rejected attempts after it are never recorded.
      const recordThrottleFailure = async (): Promise<void> => {
        const record = await recordLoginFailure(redis, body.username, throttleConfig);
        if (record.crossedThreshold) {
          await audit("LOGIN_THROTTLED", {
            username: sanitizeAuditInput(body.username),
            failures: record.failures,
            windowSeconds: throttleConfig.windowS,
          });
        }
      };

      const [user] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, body.username));

      // With SSO enforced, a local password login for any account but the
      // break-glass one is refused the way a wrong password is: same cost,
      // same throttle, same 401, whether or not the password was right. Any
      // other answer would let a caller tell the accounts apart, or test a
      // password that SSO is meant to have replaced. AUTH_ENABLED=sso applies
      // the same rule from the env alone; only an admin inside the time-limited
      // break-glass window is exempt (#781).
      const ssoOnlyRefused = isLocalLoginRefusedBySsoOnly(user);
      const ssoRefused = ssoOnlyRefused || (await isLocalLoginRefusedBySso(body.username));

      if (ssoRefused || !user?.passwordHash) {
        // Pay the same scrypt cost a real password check would take, so
        // response timing doesn't reveal whether the username exists.
        await verifyUserPassword(body.password, DUMMY_HASH);
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure(
          ssoRefused
            ? "sso_enforced"
            : user && isDisabledRole(user.role)
              ? "disabled"
              : "bad_credentials",
        );
        await audit("LOGIN_FAILED", {
          username: sanitizeAuditInput(body.username),
          ...(ssoRefused && user && { userId: user.id }),
          // An SSO-provisioned account that was later disabled has no local
          // hash and lands here too; keep the precise audit reason while the
          // response stays the generic 401.
          reason: ssoRefused
            ? "sso_enforced"
            : user && isDisabledRole(user.role)
              ? "disabled_user"
              : "unknown_user",
        });
        await recordThrottleFailure();
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      const { valid, legacy } = await verifyUserPassword(body.password, user.passwordHash);
      if (!valid) {
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure(isDisabledRole(user.role) ? "disabled" : "bad_credentials");
        await audit("LOGIN_FAILED", {
          username: sanitizeAuditInput(body.username),
          reason: isDisabledRole(user.role) ? "disabled_user" : "bad_password",
        });
        await recordThrottleFailure();
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      // A correct password ends the failed-guess episode, whatever the
      // branches below decide about the session: the caller proved the
      // password, so the disabled 403 and the MFA paths all clear the window.
      await clearLoginFailures(redis, body.username, throttleConfig);

      // Only reveal the disabled state to a caller who proved password
      // knowledge; without it, disabled accounts must be indistinguishable
      // from unknown ones (issue #818). Wrong-password probes against a
      // disabled account record throttle failures via the 401 path above.
      if (isDisabledRole(user.role)) {
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure("disabled");
        await audit("LOGIN_FAILED", {
          username: sanitizeAuditInput(body.username),
          reason: "disabled_user",
        });
        return reply.status(403).send({ error: "User is disabled", code: "USER_DISABLED" });
      }

      // Before the MFA branch, which never sees the password again.
      if (legacy) {
        const upgraded = await upgradeLegacyPasswordHash(
          request,
          user.id,
          user.passwordHash,
          body.password,
        );
        if (upgraded) {
          user.passwordHash = upgraded;
        }
      }

      // Two failures used to share one silent catch here and they want
      // opposite defaults (#815). A missing MFA module keeps logins
      // policy-free (an enrolled user still gets the TOTP challenge below).
      // A loaded module whose policy READ fails is different: the stored
      // policy may well be "required", so the read failure maps to the
      // "unavailable" sentinel and unenrolled users fail closed instead of
      // skipping the policy.
      let mfaOutcome: ExternalMfaOutcome = user.totpEnabled ? "challenge" : "proceed";
      let mfaModule: typeof import("./mfa.js") | undefined;
      try {
        mfaModule = await import("./mfa.js");
      } catch (err) {
        // Unreachable today: index.ts imports mfa.js statically at boot, so a
        // broken module means the server never started. Kept as a guard for a
        // future conditional registration; if it ever fires, logins proceed
        // policy-free, which must never be silent.
        request.log.error({ err }, "login: MFA module failed to load; proceeding without policy");
      }
      if (mfaModule) {
        let policy: MfaPolicy | "unavailable" = "unavailable";
        try {
          policy = await mfaModule.getMfaPolicy();
        } catch (err) {
          request.log.error({ err, userId: user.id }, "login: failed to read the MFA policy");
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
        mfaOutcome = mfaModule.resolveExternalLoginMfaOutcome(policy, user.role, user.totpEnabled);
      }

      // ── MFA challenge ──────────────────────────────────────────
      if (user.totpEnabled) {
        const mfaToken = randomUUID();
        let payload = user.id;
        if (user.passwordHash) {
          const hashFingerprint = createHash("sha256")
            .update(user.passwordHash)
            .digest("hex")
            .substring(0, 16);
          payload = `${user.id}:${hashFingerprint}`;
        }
        await redis.setex(`mfa:${mfaToken}`, 300, payload);

        await audit("MFA_CHALLENGE_ISSUED", { userId: user.id, username: user.username });

        return reply.status(200).send({
          requiresMfa: true,
          mfaToken,
          message: "MFA verification required",
        });
      }

      if (mfaOutcome === "enrollment_required") {
        // Licensed instances walk the user through enrollment right here instead
        // of hard-blocking, so a required policy cannot strand a not-yet-enrolled
        // user (snapotter-hq/SnapOtter#811). Unlicensed instances (a policy stored
        // before the v2.2.0 license gate) cannot enroll, so keep the 403; the
        // offline recovery CLI is the escape there.
        const { beginForcedEnrollment } = await import("./mfa.js");
        const enrollment = await beginForcedEnrollment(user);
        if (enrollment) {
          await audit("MFA_ENROLLMENT_STARTED", { userId: user.id, username: user.username });
          return reply.status(200).send({ requiresMfaEnrollment: true, ...enrollment });
        }
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure("mfa");
        await audit("LOGIN_FAILED", {
          userId: user.id,
          username: user.username,
          reason: "mfa_enrollment_required",
        });
        return reply.status(403).send({
          error: "MFA enrollment is required before login",
          code: "MFA_ENROLLMENT_REQUIRED",
        });
      }

      if (mfaOutcome !== "proceed") {
        // "policy_unavailable" today, and by construction any future outcome
        // variant nobody wires up here: only an explicit "proceed" reaches
        // session creation, so drift fails closed instead of recreating
        // #815's fail-open. Only unenrolled users can land here (enrolled
        // ones were challenged above); the distinct retryable code beats
        // minting a policy-exempt session off a transient settings fault.
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure("policy_unavailable");
        await audit("LOGIN_FAILED", {
          userId: user.id,
          username: user.username,
          reason: "mfa_policy_unavailable",
        });
        return reply.status(503).send({
          error: "The MFA policy could not be checked. Please try again.",
          code: "MFA_POLICY_UNAVAILABLE",
        });
      }

      // Read before inserting the session so a failed settings query aborts
      // with 500 instead of persisting an un-evicted session row (#2517).
      const maxSessions = await readMaxSessionsPerUser();

      // Create session
      const token = createSessionToken();
      const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

      // Wrap the session insert in a transaction that takes FOR SHARE on the user row
      // and refuses if the hash or role differs from the one verified. This conflicts
      // with the FOR NO KEY UPDATE / FOR UPDATE in the password and role change routes,
      // closing the race condition (#2235, #2823).
      const inserted = await db.transaction(async (tx) => {
        const [lockedUser] = await tx
          .select({
            passwordHash: schema.users.passwordHash,
            role: schema.users.role,
            team: schema.users.team,
          })
          .from(schema.users)
          .where(eq(schema.users.id, user.id))
          .for("share");

        if (!lockedUser) {
          return { status: "password_changed" as const };
        }
        if (lockedUser.passwordHash !== user.passwordHash) {
          return {
            status:
              lockedUser.passwordHash === null && isDisabledRole(lockedUser.role)
                ? ("user_disabled" as const)
                : ("password_changed" as const),
          };
        }
        if (isDisabledRole(lockedUser.role)) {
          return { status: "user_disabled" as const };
        }
        if (lockedUser.role !== user.role) {
          return { status: "role_changed" as const };
        }

        const sessionId = hashSessionToken(token);
        await tx.insert(schema.sessions).values({
          id: sessionId,
          userId: user.id,
          expiresAt,
        });

        await evictExcessUserSessions(tx, user.id, maxSessions, sessionId);

        const [teamRow] = await tx
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.id, lockedUser.team));
        const permissions = await getPermissions(lockedUser.role, tx);

        return {
          status: "ok" as const,
          permissions,
          teamName: teamRow?.name ?? lockedUser.team,
        };
      });

      if (inserted.status === "user_disabled") {
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure("disabled");
        await audit("LOGIN_FAILED", {
          username: sanitizeAuditInput(body.username),
          reason: "disabled_user",
        });
        return reply.status(403).send({ error: "User is disabled", code: "USER_DISABLED" });
      }

      if (inserted.status !== "ok") {
        authAttempts.inc({ method: "password", result: "failure" });
        trackPasswordFailure("other");
        await audit("LOGIN_FAILED", {
          username: sanitizeAuditInput(body.username),
          reason:
            inserted.status === "role_changed"
              ? "role_changed_concurrently"
              : "password_changed_concurrently",
        });

        // Only count a concurrent password rotation against the brute-force throttle;
        // a concurrent role update on a user who proved their password should not lock them out.
        if (inserted.status === "password_changed") {
          await recordThrottleFailure();
        }
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      authAttempts.inc({ method: "password", result: "success" });
      void trackEvent(ANALYTICS_EVENTS.AUTH_LOGIN, { method: "password" });
      const breakGlass = isSsoOnly(env) && user.role === "admin" && isSsoBreakGlassActive(env);
      await audit("LOGIN_SUCCESS", {
        userId: user.id,
        username: user.username,
        ...(breakGlass && { via: "sso-break-glass" }),
      });
      if (breakGlass) {
        // SSO-only mode normally has no local sign-in, so making an exception
        // visible is the difference between a documented recovery and a
        // silent bypass.
        request.log.warn(
          { userId: user.id, until: env.SSO_BREAK_GLASS_UNTIL },
          "SSO-only break-glass: an admin signed in with a local password",
        );
      }

      setSessionCookie(request, reply, token);

      return reply.send({
        token,
        user: {
          id: user.id,
          username: user.username,
          role: user.role,
          mustChangePassword: env.SKIP_MUST_CHANGE_PASSWORD ? false : user.mustChangePassword,
          permissions: inserted.permissions,
          teamName: inserted.teamName,
        },
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  // POST /api/auth/logout
  app.post(
    "/api/auth/logout",
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const token = extractToken(request);
      const user = getAuthUser(request);
      let logoutUrl: string | undefined;
      let idpLogout: "failed" | undefined;

      if (token) {
        const sessionId = hashSessionToken(token);
        const [session] = await db
          .select()
          .from(schema.sessions)
          .where(eq(schema.sessions.id, sessionId));

        // OIDC_RP_LOGOUT=false keeps the provider session alive on purpose, so
        // the local session below is still destroyed without touching the IdP
        // (#1057).
        if (session?.idToken && env.OIDC_ENABLED && env.OIDC_RP_LOGOUT) {
          // A null endpoint means a local-only logout without a fault: the IdP
          // advertises no end_session_endpoint. A process that hasn't run
          // discovery yet runs it now instead of skipping the IdP (#1787). A
          // throw is a fault (a failed or timed-out discovery, or a broken
          // import): the session below is still destroyed, but the IdP session
          // stays open, so report it and tell the caller (#1800).
          try {
            const { getOidcEndSessionEndpoint } = await import("./oidc.js");
            const endSessionEndpoint = await getOidcEndSessionEndpoint();
            if (endSessionEndpoint) {
              // Set on the parsed URL rather than appending "?...": some IdPs
              // advertise the endpoint with a query already on it (Azure AD
              // B2C's `?p=<user flow>`), which has to survive. set() also
              // replaces any copy of our two parameters the endpoint carries.
              // An endpoint that isn't a URL (a relative path, any garbage) is
              // an IdP fault like a bad scheme (#1788). Check it first rather
              // than letting new URL throw: its TypeError carries the raw
              // endpoint in an enumerable `input` and classifies as a bug. No
              // `cause`, which would carry it again (#1887). canParse applies
              // the same whitespace trimming as new URL.
              if (!URL.canParse(endSessionEndpoint)) {
                throw new SafeError("OIDC end_session_endpoint is not a valid URL", {
                  code: "OIDC_END_SESSION_INVALID",
                });
              }
              const url = new URL(endSessionEndpoint);
              // Discovery takes any string as end_session_endpoint, and the web
              // app navigates to logoutUrl, so a javascript: or data: endpoint
              // would run in our origin (#1855). Plain http only where discovery
              // itself may use it (an http EXTERNAL_URL, i.e. a dev setup); on
              // https it would also send the ID token in the clear. The message
              // is constant so no part of the endpoint reaches Sentry; only the
              // local log names the scheme, so an operator can tell an http
              // endpoint on an https deployment from a hostile one.
              const allowed = isHttpsUrl(env.EXTERNAL_URL) ? ["https:"] : ["https:", "http:"];
              if (!allowed.includes(url.protocol)) {
                request.log.warn(
                  { scheme: url.protocol.slice(0, 32), userId: session.userId },
                  "logout: OIDC end_session_endpoint scheme not allowed",
                );
                throw new SafeError("OIDC end_session_endpoint has an unsupported scheme", {
                  code: "OIDC_END_SESSION_SCHEME",
                });
              }
              url.searchParams.set("id_token_hint", session.idToken);
              // Empty OIDC_POST_LOGOUT_URL keeps the default: the app's login
              // page under EXTERNAL_URL, as it has always been (#1057).
              url.searchParams.set(
                "post_logout_redirect_uri",
                env.OIDC_POST_LOGOUT_URL || `${env.EXTERNAL_URL}/login`,
              );
              logoutUrl = url.toString();
            }
          } catch (err) {
            idpLogout = "failed";
            request.log.error(
              { err, userId: session.userId },
              "logout: failed to build the OIDC logout URL; IdP session left open",
            );
            // request.log has no Sentry bridge, and by catching here the error
            // never reaches the global handler's reportError (#1514).
            void reportError(err, {
              source: "http",
              route: request.routeOptions?.url,
              method: request.method,
              subsystem: "oidc-logout",
            });
          }
        }

        await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      }

      // Clear the session cookie
      const cookieReply = reply as FastifyReply & {
        clearCookie?: (name: string, opts: Record<string, unknown>) => void;
      };
      if (typeof cookieReply.clearCookie === "function") {
        cookieReply.clearCookie("snapotter-session", { path: `${env.BASE_PATH}/` });
      }

      await auditFromRequest(request)("LOGOUT", {
        userId: user?.id,
        username: user?.username,
      });
      return reply.send({
        ok: true,
        ...(logoutUrl && { logoutUrl }),
        ...(idpLogout && { idpLogout }),
      });
    },
  );

  // GET /api/auth/session
  app.get("/api/auth/session", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!env.AUTH_ENABLED) {
      return reply.send({
        user: {
          id: "anonymous",
          username: "anonymous",
          role: env.ANONYMOUS_ROLE,
          mustChangePassword: false,
          permissions: await getPermissions(env.ANONYMOUS_ROLE),
        },
        expiresAt: null,
      });
    }

    const token = extractToken(request);
    if (!token) {
      return reply.status(401).send({ error: "No session token provided" });
    }

    const sessionId = hashSessionToken(token);
    const [session] = await db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId));

    if (!session || session.expiresAt < new Date()) {
      if (session) {
        await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      }
      return reply.status(401).send({ error: "Session expired or invalid" });
    }

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));

    if (!user) {
      return reply.status(401).send({ error: "User not found" });
    }

    if (isDisabledRole(user.role)) {
      await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      return reply.status(403).send({ error: "User is disabled", code: "USER_DISABLED" });
    }

    return reply.send({
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        mustChangePassword: env.SKIP_MUST_CHANGE_PASSWORD ? false : user.mustChangePassword,
        permissions: await getPermissions(user.role),
        authProvider: user.authProvider ?? "local",
        loginMethod: session.idToken ? "oidc" : user.authProvider === "saml" ? "saml" : "local",
        email: user.email ?? null,
        hasLocalPassword: !!user.passwordHash,
        // external_id also holds SAML NameIDs, so the provider decides (#1606).
        hasOidcLink: user.authProvider === "oidc" && !!user.externalId,
        totpEnabled: user.totpEnabled,
      },
      expiresAt: session.expiresAt.toISOString(),
    });
  });

  // POST /api/auth/change-password
  app.post(
    "/api/auth/change-password",
    {
      bodyLimit: AUTH_BODY_LIMIT_BYTES,
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const authUser = requireAuth(request, reply);
      if (!authUser) return reply;

      const parsed = changePasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Current password and new password are required",
          code: "VALIDATION_ERROR",
        });
      }
      const body = parsed.data;

      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, authUser.id));

      if (!user) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }

      if (!user.passwordHash) {
        return reply.status(400).send({
          error: "Password changes are managed by your identity provider.",
          code: "OIDC_NO_PASSWORD",
        });
      }

      const pwError = await validatePasswordStrength(body.newPassword);
      if (pwError) {
        return reply.status(400).send(weakPasswordBody(pwError));
      }

      const valid =
        body.currentPassword.length <= PASSWORD_MAX_CODE_UNITS &&
        (await verifyUserPassword(body.currentPassword, user.passwordHash)).valid;
      if (!valid) {
        return reply
          .status(401)
          .send({ error: "Current password is incorrect", code: "INVALID_PASSWORD" });
      }

      const newHash = await hashPassword(normalizePassword(body.newPassword));

      // One transaction: if a revoke fails the old password stays in place, so
      // the user is told the change failed and a retry with the old password
      // works, instead of a new password beside surviving sessions and keys (#2089).
      const currentToken = extractToken(request);
      const outcome = await db.transaction(async (tx) => {
        // Lock the row and check the password is still the one just verified.
        // Two requests that both proved the old password otherwise both
        // write, and the first caller is told a change succeeded that the
        // second one overwrote (#2127). The lock also orders the revokes below
        // after any concurrent change has committed. NO KEY UPDATE, not
        // UPDATE: it still excludes every other writer of this row, but
        // doesn't hold up inserts that only reference it (sessions, keys,
        // audit rows).
        const [locked] = await tx
          .select({ passwordHash: schema.users.passwordHash })
          .from(schema.users)
          .where(eq(schema.users.id, authUser.id))
          .for("no key update");
        if (!locked) return "gone" as const;
        if (locked.passwordHash !== user.passwordHash) return "changed" as const;

        await tx
          .update(schema.users)
          .set({ passwordHash: newHash, mustChangePassword: false, updatedAt: new Date() })
          .where(eq(schema.users.id, authUser.id));

        // Invalidate all other sessions for this user
        if (currentToken) {
          await tx
            .delete(schema.sessions)
            .where(
              and(
                eq(schema.sessions.userId, authUser.id),
                ne(schema.sessions.id, hashSessionToken(currentToken)),
              ),
            );
        }

        // Revoke all API keys - if credentials were compromised, keys must be rotated too
        await tx.delete(schema.apiKeys).where(eq(schema.apiKeys.userId, authUser.id));
        return "changed-here" as const;
      });

      if (outcome === "gone") {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }
      if (outcome === "changed") {
        // Another change won: the user's own in another tab, an admin reset,
        // or a SCIM deprovision. Nothing was written here.
        request.log.info({ userId: authUser.id }, "Password change lost to a concurrent change");
        return reply.status(409).send({
          error: "Your password was changed elsewhere. Sign in again.",
          code: "PASSWORD_CHANGED",
        });
      }

      await auditFromRequest(request)("PASSWORD_CHANGED", {
        userId: authUser.id,
        username: authUser.username,
      });

      return reply.send({ ok: true });
    },
  );

  // GET /api/auth/users (admin only)
  app.get("/api/auth/users", async (request: FastifyRequest, reply: FastifyReply) => {
    const admin = await requirePermission("users:manage")(request, reply);
    if (!admin) return reply;

    const users = await db
      .select({
        id: schema.users.id,
        username: schema.users.username,
        role: schema.users.role,
        team: schema.users.team,
        authProvider: schema.users.authProvider,
        email: schema.users.email,
        externalId: schema.users.externalId,
        passwordHash: schema.users.passwordHash,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .where(ne(schema.users.id, "anonymous"));

    // Build a team ID -> name lookup
    const allTeams = await db.select().from(schema.teams);
    const teamNameById = new Map(allTeams.map((t) => [t.id, t.name]));

    return reply.send({
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        team: teamNameById.get(u.team) ?? u.team,
        authProvider: u.authProvider ?? "local",
        email: u.email ?? null,
        hasLocalPassword: !!u.passwordHash,
        // Same rule as the session response: external_id alone could be SAML's.
        hasOidcLink: u.authProvider === "oidc" && !!u.externalId,
        createdAt: u.createdAt.toISOString(),
      })),
      maxUsers: env.MAX_USERS,
    });
  });

  // POST /api/auth/register (admin only)
  app.post(
    "/api/auth/register",
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const admin = await requirePermission("users:manage")(request, reply);
      if (!admin) return reply;

      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Username and password are required",
          code: "VALIDATION_ERROR",
        });
      }
      const body = parsed.data;

      const usernameError = validateUsername(body.username);
      if (usernameError) {
        return reply.status(400).send({
          error: usernameError,
          code: "VALIDATION_ERROR",
        });
      }

      const registerPwError = await validatePasswordStrength(body.password);
      if (registerPwError) {
        return reply.status(400).send(weakPasswordBody(registerPwError));
      }

      const validBuiltinRoles = ["admin", "editor", "user"];
      let role: string = "user";
      if (body.role !== undefined) {
        if (validBuiltinRoles.includes(body.role)) {
          role = body.role;
        } else {
          const [customRole] = await db
            .select()
            .from(schema.roles)
            .where(eq(schema.roles.name, body.role));
          if (!customRole) {
            return reply.status(400).send({
              error: "Role not found",
              code: "UNKNOWN_ROLE",
            });
          }
          role = body.role;
        }
      }

      if (!(await canAssignRole(admin, role))) {
        return reply.status(403).send({
          error: "Cannot create a user beyond your role authority",
          code: "ESCALATION_DENIED",
        });
      }

      // Resolve team -- frontend sends team name (e.g. "Default"), not ID
      const requestedTeam = body.team?.trim();
      let teamId: string;
      let teamName: string;

      if (body.team !== undefined) {
        if (!requestedTeam) {
          return reply.status(400).send({ error: "Team not found", code: "UNKNOWN_TEAM" });
        }
        // Look up by name first, then fall back to ID
        const [teamByName] = await db
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.name, requestedTeam));
        const [teamById] = teamByName
          ? [null]
          : await db.select().from(schema.teams).where(eq(schema.teams.id, requestedTeam));
        const found = teamByName || teamById;
        if (!found) {
          return reply.status(400).send({ error: "Team not found", code: "UNKNOWN_TEAM" });
        }
        teamId = found.id;
        teamName = found.name;
      } else {
        const [defaultTeam] = await db
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.name, "Default"));
        teamId = defaultTeam?.id || "default-team-00000000";
        teamName = defaultTeam?.name || "Default";
      }

      // Check for duplicate username first (so 409 takes priority over limit)
      const [existing] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, body.username));

      if (existing) {
        return reply.status(409).send({
          error: "Username already exists",
          code: "CONFLICT",
        });
      }

      const id = randomUUID();
      // Hash before the transaction: scrypt takes ~100ms and must not extend
      // the user-limit lock window.
      const passwordHash = await hashPassword(normalizePassword(body.password));

      // The duplicate pre-check above can't close the username race (issue
      // #900), and a plain count check can't close the limit race: two
      // concurrent registers both pass it before either insert commits (issue
      // #928). The locked count and the insert share one transaction so the
      // loser sees the winner's committed row.
      const inserted = await db.transaction(async (tx) => {
        let roleExists = true;
        if (!validBuiltinRoles.includes(role)) {
          const [lockedRole] = await tx
            .select({ id: schema.roles.id })
            .from(schema.roles)
            .where(eq(schema.roles.name, role))
            .for("share");
          roleExists = Boolean(lockedRole);
        }
        let teamExists = true;
        if (body.team !== undefined) {
          const [lockedTeam] = await tx
            .select({ id: schema.teams.id, name: schema.teams.name })
            .from(schema.teams)
            .where(eq(schema.teams.id, teamId))
            .for("share");
          if (lockedTeam) {
            teamName = lockedTeam.name;
          } else {
            teamExists = false;
          }
        }
        const [currentAdmin] = await tx
          .select({ role: schema.users.role })
          .from(schema.users)
          .where(eq(schema.users.id, admin.id));
        if (!currentAdmin) return "escalation-denied" as const;

        const currentActor = { ...admin, role: currentAdmin.role };
        if (!(await hasEffectivePermission(currentActor, "users:manage", tx))) {
          return "escalation-denied" as const;
        }
        if (!roleExists) return "unknown-role" as const;
        if (!(await canAssignRole(currentActor, role, tx))) {
          return "escalation-denied" as const;
        }
        if (!teamExists) return "unknown-team" as const;
        if (await userLimitReached(tx)) return "limit" as const;
        return tx
          .insert(schema.users)
          .values({
            id,
            username: body.username,
            passwordHash,
            role,
            team: teamId,
            mustChangePassword: true,
          })
          .onConflictDoNothing({ target: schema.users.username });
      });

      if (inserted === "unknown-role") {
        return reply.status(400).send({
          error: "Role not found",
          code: "UNKNOWN_ROLE",
        });
      }

      if (inserted === "unknown-team") {
        return reply.status(400).send({
          error: "Team not found",
          code: "UNKNOWN_TEAM",
        });
      }

      if (inserted === "escalation-denied") {
        return reply.status(403).send({
          error: "Cannot create a user beyond your role authority",
          code: "ESCALATION_DENIED",
        });
      }

      if (inserted === "limit") {
        await auditFromRequest(request)("USER_CREATE_FAILED", {
          adminId: admin.id,
          username: admin.username,
          newUsername: body.username,
          reason: "user_limit_reached",
        });
        return reply.status(403).send({
          error: `User limit reached (${env.MAX_USERS} max)`,
          code: "USER_LIMIT_REACHED",
        });
      }

      if (!inserted.rowCount) {
        return reply.status(409).send({
          error: "Username already exists",
          code: "CONFLICT",
        });
      }

      await auditFromRequest(request)("USER_CREATED", {
        adminId: admin.id,
        username: admin.username,
        newUserId: id,
        newUsername: body.username,
        role,
      });

      return reply.status(201).send({
        id,
        username: body.username,
        role,
        team: teamName,
      });
    },
  );

  // PUT /api/auth/users/:id (admin only; updates role/team)
  app.put(
    "/api/auth/users/:id",
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const admin = await requirePermission("users:manage")(request, reply);
      if (!admin) return reply;

      const { id } = request.params;
      if (isAnonymousUserId(id)) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }
      const parsed = updateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: parsed.error.issues.map((i) => i.message).join("; "),
          code: "VALIDATION_ERROR",
        });
      }
      const body = parsed.data;

      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!user) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }

      if (!(await canManageTargetRole(admin, user.role))) {
        return reply.status(403).send({
          error: "Cannot manage a user beyond your role authority",
          code: "ESCALATION_DENIED",
        });
      }

      const updates: { role?: string; team?: string; updatedAt: Date } = {
        updatedAt: new Date(),
      };

      const validBuiltinRoles = ["admin", "editor", "user"];
      if (body.role !== undefined) {
        const [customRoleRow] = validBuiltinRoles.includes(body.role)
          ? [null]
          : await db.select().from(schema.roles).where(eq(schema.roles.name, body.role));
        const isValid = validBuiltinRoles.includes(body.role) || customRoleRow;
        if (!isValid) {
          return reply.status(400).send({
            error: "Role not found",
            code: "UNKNOWN_ROLE",
          });
        }
        if (!(await canAssignRole(admin, body.role))) {
          return reply.status(403).send({
            error: "Cannot assign a role beyond your role authority",
            code: "ESCALATION_DENIED",
          });
        }

        // Prevent removing your own admin role
        if (id === admin.id && body.role !== user.role) {
          return reply.status(400).send({
            error: "Cannot remove your own admin role",
            code: "SELF_DEMOTE",
          });
        }

        updates.role = body.role;
      }

      if (body.team !== undefined) {
        const requestedTeam = body.team.trim();
        if (!requestedTeam) {
          return reply.status(400).send({ error: "Team not found", code: "UNKNOWN_TEAM" });
        }
        // Look up by name first, then fall back to ID
        const [teamByName] = await db
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.name, requestedTeam));
        const [teamById] = teamByName
          ? [null]
          : await db.select().from(schema.teams).where(eq(schema.teams.id, requestedTeam));
        const found = teamByName || teamById;
        if (!found) {
          return reply.status(400).send({ error: "Team not found", code: "UNKNOWN_TEAM" });
        }
        updates.team = found.id;
      }

      // One transaction: a role change whose session revoke failed would leave
      // the new role in place while the old sessions keep the old permissions
      // (#2126).
      let roleChanged = false;
      let previousRole = user.role;
      try {
        await db.transaction(async (tx) => {
          let roleExists = true;
          if (updates.role && !validBuiltinRoles.includes(updates.role)) {
            const [lockedRole] = await tx
              .select({ id: schema.roles.id })
              .from(schema.roles)
              .where(eq(schema.roles.name, updates.role))
              .for("share");
            roleExists = Boolean(lockedRole);
          }
          let teamExists = true;
          if (updates.team) {
            const [lockedTeam] = await tx
              .select({ id: schema.teams.id })
              .from(schema.teams)
              .where(eq(schema.teams.id, updates.team))
              .for("share");
            teamExists = Boolean(lockedTeam);
          }
          // Last admin protection, under the lock every admin removal shares (#2231).
          let lastAdminBlocked = false;
          if (id !== admin.id && updates.role && updates.role !== "admin") {
            try {
              await assertNotLastAdmin(tx, id);
            } catch (err) {
              if (err instanceof LastAdminError) {
                lastAdminBlocked = true;
              } else {
                throw err;
              }
            }
          }

          const [currentUser] = await tx
            .select({ role: schema.users.role })
            .from(schema.users)
            .where(eq(schema.users.id, id))
            .for("no key update");
          const [currentAdmin] =
            id === admin.id
              ? [currentUser]
              : await tx
                  .select({ role: schema.users.role })
                  .from(schema.users)
                  .where(eq(schema.users.id, admin.id));

          if (!currentAdmin) {
            throw new EscalationDeniedError();
          }

          const currentActor = { ...admin, role: currentAdmin.role };

          if (!(await hasEffectivePermission(currentActor, "users:manage", tx))) {
            throw new EscalationDeniedError();
          }

          if (!currentUser) {
            throw new Error("NOT_FOUND");
          }

          if (!(await canManageTargetRole(currentActor, currentUser.role, tx))) {
            throw new EscalationDeniedError();
          }

          if (!roleExists) {
            throw new Error("UNKNOWN_ROLE");
          }

          if (updates.role && !(await canAssignRole(currentActor, updates.role, tx))) {
            throw new EscalationDeniedError();
          }

          if (id === admin.id && updates.role && updates.role !== currentUser.role) {
            throw new Error("SELF_DEMOTE");
          }

          if (!teamExists) {
            throw new Error("UNKNOWN_TEAM");
          }

          if (lastAdminBlocked) {
            throw new LastAdminError();
          }

          previousRole = currentUser.role;
          roleChanged = Boolean(updates.role && updates.role !== currentUser.role);

          await tx.update(schema.users).set(updates).where(eq(schema.users.id, id));
          // Invalidate all sessions when role changes to force re-login with new permissions
          if (roleChanged) {
            await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));
          }
        });
      } catch (err) {
        if (err instanceof EscalationDeniedError) {
          return reply.status(403).send({
            error: "Cannot manage a user beyond your role authority",
            code: "ESCALATION_DENIED",
          });
        }
        if (err instanceof Error && err.message === "UNKNOWN_ROLE") {
          return reply.status(400).send({ error: "Role not found", code: "UNKNOWN_ROLE" });
        }
        if (err instanceof Error && err.message === "SELF_DEMOTE") {
          return reply.status(400).send({
            error: "Cannot remove your own admin role",
            code: "SELF_DEMOTE",
          });
        }
        if (err instanceof Error && err.message === "UNKNOWN_TEAM") {
          return reply.status(400).send({ error: "Team not found", code: "UNKNOWN_TEAM" });
        }
        if (err instanceof Error && err.message === "NOT_FOUND") {
          return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
        }
        if (err instanceof LastAdminError) {
          return reply.status(400).send({
            error: "Cannot demote the last admin",
            code: "LAST_ADMIN",
          });
        }
        throw err;
      }
      if (roleChanged) {
        request.log.info(
          { targetUserId: id, oldRole: previousRole, newRole: updates.role },
          "Sessions invalidated due to role change",
        );
      }

      await auditFromRequest(request)("USER_UPDATED", {
        adminId: admin.id,
        username: admin.username,
        targetUserId: id,
        changes: { role: updates.role, team: updates.team },
      });

      return reply.send({ ok: true });
    },
  );

  // POST /api/auth/users/:id/reset-password (admin only)
  app.post(
    "/api/auth/users/:id/reset-password",
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const admin = await requirePermission("users:manage")(request, reply);
      if (!admin) return reply;

      const { id } = request.params;
      if (isAnonymousUserId(id)) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }
      const parsed = resetPasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "New password is required",
          code: "VALIDATION_ERROR",
        });
      }
      const body = parsed.data;

      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!user) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }

      if (!(await canManageTargetRole(admin, user.role))) {
        return reply.status(403).send({
          error: "Cannot manage a user beyond your role authority",
          code: "ESCALATION_DENIED",
        });
      }

      if (!user.passwordHash) {
        return reply.status(400).send({
          error: "Cannot reset password for OIDC user.",
          code: "OIDC_NO_PASSWORD",
        });
      }

      const pwError = await validatePasswordStrength(body.newPassword);
      if (pwError) {
        return reply.status(400).send(weakPasswordBody(pwError));
      }

      const newHash = await hashPassword(normalizePassword(body.newPassword));

      // One transaction, for the same reason as change-password (#2089).
      try {
        await db.transaction(async (tx) => {
          const [currentUser] = await tx
            .select({ role: schema.users.role, passwordHash: schema.users.passwordHash })
            .from(schema.users)
            .where(eq(schema.users.id, id))
            .for("no key update");
          const [currentAdmin] = await tx
            .select({ role: schema.users.role })
            .from(schema.users)
            .where(eq(schema.users.id, admin.id));

          if (!currentAdmin) {
            throw new EscalationDeniedError();
          }

          const currentActor = { ...admin, role: currentAdmin.role };

          if (!(await hasEffectivePermission(currentActor, "users:manage", tx))) {
            throw new EscalationDeniedError();
          }

          if (!currentUser) {
            throw new Error("NOT_FOUND");
          }

          if (!(await canManageTargetRole(currentActor, currentUser.role, tx))) {
            throw new EscalationDeniedError();
          }

          if (!currentUser.passwordHash) {
            throw new Error("OIDC_NO_PASSWORD");
          }

          await tx
            .update(schema.users)
            .set({ passwordHash: newHash, mustChangePassword: true, updatedAt: new Date() })
            .where(eq(schema.users.id, id));

          // Invalidate all sessions for this user
          await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));

          // Revoke all API keys
          await tx.delete(schema.apiKeys).where(eq(schema.apiKeys.userId, id));
        });
      } catch (err) {
        if (err instanceof EscalationDeniedError) {
          return reply.status(403).send({
            error: "Cannot manage a user beyond your role authority",
            code: "ESCALATION_DENIED",
          });
        }
        if (err instanceof Error && err.message === "NOT_FOUND") {
          return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
        }
        if (err instanceof Error && err.message === "OIDC_NO_PASSWORD") {
          return reply.status(400).send({
            error: "Cannot reset password for OIDC user.",
            code: "OIDC_NO_PASSWORD",
          });
        }
        throw err;
      }

      await auditFromRequest(request)("PASSWORD_RESET", {
        adminId: admin.id,
        username: admin.username,
        targetUserId: id,
        targetUsername: user.username,
      });

      return reply.send({ ok: true });
    },
  );

  // DELETE /api/auth/users/:id (admin only, can't delete self)
  app.delete(
    "/api/auth/users/:id",
    { bodyLimit: AUTH_BODY_LIMIT_BYTES },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const admin = await requirePermission("users:manage")(request, reply);
      if (!admin) return reply;

      const { id } = request.params;

      if (isAnonymousUserId(id)) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }

      if (id === admin.id) {
        return reply.status(400).send({
          error: "Cannot delete your own account",
          code: "SELF_DELETE",
        });
      }

      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!user) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }

      if (!(await canManageTargetRole(admin, user.role))) {
        return reply.status(403).send({
          error: "Cannot manage a user beyond your role authority",
          code: "ESCALATION_DENIED",
        });
      }

      // Loaded here rather than at the top: it reaches the preview route and the
      // logger, which the auth plugin otherwise has no need to pull in.
      const { deleteLibraryFileStorage } = await import("../lib/library-cleanup.js");
      const assertDeleteAllowed = async (
        tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
      ) => {
        let lastAdminBlocked = false;
        try {
          await assertNotLastAdmin(tx, id);
        } catch (err) {
          if (err instanceof LastAdminError) {
            lastAdminBlocked = true;
          } else {
            throw err;
          }
        }

        const [currentAdmin] = await tx
          .select({ role: schema.users.role })
          .from(schema.users)
          .where(eq(schema.users.id, admin.id));
        const [currentUser] = await tx
          .select({ role: schema.users.role })
          .from(schema.users)
          .where(eq(schema.users.id, id));

        if (!currentAdmin) {
          throw new EscalationDeniedError();
        }

        const currentActor = { ...admin, role: currentAdmin.role };

        if (!(await hasEffectivePermission(currentActor, "users:manage", tx))) {
          throw new EscalationDeniedError();
        }

        if (!currentUser) {
          throw new Error("NOT_FOUND");
        }

        if (!(await canManageTargetRole(currentActor, currentUser.role, tx))) {
          throw new EscalationDeniedError();
        }

        if (lastAdminBlocked) {
          throw new LastAdminError();
        }
      };

      // Refuse the last admin before anything is removed. The row deletes below
      // check again under the lock every admin removal shares, which is what
      // holds against two admins deleting each other at once (#2231).
      try {
        await db.transaction((tx) => assertDeleteAllowed(tx));
      } catch (err) {
        if (err instanceof EscalationDeniedError) {
          return reply.status(403).send({
            error: "Cannot manage a user beyond your role authority",
            code: "ESCALATION_DENIED",
          });
        }
        if (err instanceof Error && err.message === "NOT_FOUND") {
          return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
        }
        if (err instanceof LastAdminError) {
          return reply.status(400).send({
            error: "Cannot delete the last admin",
            code: "LAST_ADMIN",
          });
        }
        throw err;
      }

      // The FK cascade below drops the user's user_files rows but not what they
      // point at, so clear the stored files, thumbnails, and previews first (#1405).
      // A storage delete that fails stops the user delete (#1455). This runs
      // outside the lock so storage IO never holds up other admin removals.
      const libraryFiles = await db
        .select({ id: schema.userFiles.id, storedName: schema.userFiles.storedName })
        .from(schema.userFiles)
        .where(eq(schema.userFiles.userId, id));
      for (const file of libraryFiles) {
        await deleteLibraryFileStorage(file);
      }

      try {
        await db.transaction(async (tx) => {
          await assertDeleteAllowed(tx);

          // Delete associated sessions
          await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));

          // Delete the user (cascades to api_keys and user_files via FK)
          await tx.delete(schema.users).where(eq(schema.users.id, id));
        });
      } catch (err) {
        if (err instanceof EscalationDeniedError) {
          return reply.status(403).send({
            error: "Cannot manage a user beyond your role authority",
            code: "ESCALATION_DENIED",
          });
        }
        if (err instanceof Error && err.message === "NOT_FOUND") {
          return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
        }
        if (err instanceof LastAdminError) {
          return reply.status(400).send({
            error: "Cannot delete the last admin",
            code: "LAST_ADMIN",
          });
        }
        throw err;
      }

      await auditFromRequest(request)("USER_DELETED", {
        adminId: admin.id,
        username: admin.username,
        deletedUserId: id,
        deletedUsername: user.username,
      });

      return reply.send({ ok: true });
    },
  );
}

// ── Token extraction ───────────────────────────────────────────────

export function extractToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  if (cookies?.["snapotter-session"]) {
    return cookies["snapotter-session"];
  }
  return null;
}

// ── Auth middleware ────────────────────────────────────────────────

export const PUBLIC_PATHS = [
  "/api/v1/health",
  "/api/v1/readyz",
  "/api/v1/config/",
  "/api/auth/",
  "/api/v1/download/",
  "/api/v1/jobs/",
  "/api/v1/shares/",
  "/api/docs",
  "/api/v1/openapi.yaml",
  "/api/v1/openapi.json",
  "/api/v1/meme-templates/",
  // The phone's half of the sign-pdf QR handoff. The token is the whole
  // capability; see apps/api/src/routes/sign-pdf-handoff.ts (#1102).
  "/api/v1/sign-pdf-handoff/",
  "/api/v1/scim/",
];

export function isPublicRoute(url: string): boolean {
  // Non-API routes are public (SPA static files; auth is handled client-side)
  if (!url.startsWith("/api/")) return true;
  // Download URLs use unguessable UUIDs as capability tokens; no auth needed
  return PUBLIC_PATHS.some((path) => url.startsWith(path));
}

/** SPA bundle assets are public by definition (the login page needs them). */
export function isStaticAssetRequest(method: string, url: string): boolean {
  return (
    (method === "GET" || method === "HEAD") && url.startsWith("/assets/") && !url.includes("..")
  );
}

/**
 * Throttle audit writes for failed API-key auth: one row per key prefix + IP
 * per 5 minutes, so unauthenticated scanners cannot flood the audit table.
 * Returns true when this failure should be written.
 */
async function shouldAuditApiKeyAuthFailure(prefix: string, ip: string): Promise<boolean> {
  try {
    const result = await sharedRedis().set(`apikey:authfail:${prefix}:${ip}`, "1", "EX", 300, "NX");
    return result === "OK";
  } catch {
    // Redis unavailable: keep the security event visible rather than dropping it.
    return true;
  }
}

/**
 * Attach the synthetic user to a request that has no usable session. Used when
 * auth is off, and on an optional-auth instance whenever nobody signed in or
 * the presented session expired, so the app keeps working instead of 401ing.
 */
function attachAnonymousUser(request: FastifyRequest): void {
  (request as FastifyRequest & { user?: AuthUser }).user = {
    id: "anonymous",
    username: "anonymous",
    role: env.ANONYMOUS_ROLE,
  };
}

export async function authMiddleware(app: FastifyInstance): Promise<void> {
  // preParsing is the last hook before Fastify reads the body. A preHandler
  // let an anonymous caller make any protected JSON route buffer and parse up
  // to the upload-sized bodyLimit before the 401 (#4543). onRequest would be
  // too early: @fastify/rate-limit adds its check as a route-level onRequest
  // hook, which runs after every instance-level one, so anonymous 401s would
  // never be counted. Cookies are parsed by now (@fastify/cookie, onRequest).
  // Returning undefined keeps the payload stream; `return reply` stops the chain.
  app.addHook("preParsing", async (request: FastifyRequest, reply: FastifyReply) => {
    // Skip the session DB lookup for bundle assets: they are served on every
    // page load and an unreachable DB must not 500 them (Sentry NODE-1D).
    if (isStaticAssetRequest(request.method, request.url)) return;
    // The health probe needs no identity; a session lookup here would 500 it
    // whenever Postgres is down instead of letting it answer 503 (#4652).
    if (isHealthProbe(request)) return;

    if (!env.AUTH_ENABLED) {
      attachAnonymousUser(request);
      return;
    }

    const isPublic = isPublicRoute(request.url);
    const optional = isAuthOptional(env);

    const token = extractToken(request);
    if (!token) {
      // Public routes don't require a token
      if (isPublic) return;
      if (optional) {
        attachAnonymousUser(request);
        return;
      }
      return reply.status(401).send({ error: "Authentication required" });
    }

    // Sessions are looked up by digest; the API-key branch below needs the raw token.
    const sessionId = hashSessionToken(token);
    const [session] = await db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId));

    if (!session || session.expiresAt < new Date()) {
      if (session) {
        await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      }

      // Try API key authentication if token has si_ prefix
      if (token.startsWith("si_")) {
        const prefix = computeKeyPrefix(token);
        // Lookup by prefix (O(1) instead of scanning all keys)
        const candidates = await db
          .select()
          .from(schema.apiKeys)
          .where(eq(schema.apiKeys.keyPrefix, prefix));
        // Fall back to full scan for legacy keys without a prefix (bounded to 100)
        let keysToCheck: typeof candidates;
        if (candidates.length > 0) {
          keysToCheck = candidates;
        } else {
          request.log.warn(
            "Legacy API key lookup triggered (no keyPrefix match). Migrate keys to use prefix-based lookup.",
          );
          const allKeys = await db.select().from(schema.apiKeys);
          keysToCheck = allKeys.filter((k) => !k.keyPrefix).slice(0, 100);
        }
        let matchedExpiredKey = false;
        for (const key of keysToCheck) {
          const matches = await verifyPassword(token, key.keyHash);
          if (matches) {
            // Check expiration
            if (key.expiresAt && key.expiresAt < new Date()) {
              // Key expired: skip it, but remember the match so the audit
              // event can distinguish an expired key from a wrong one.
              matchedExpiredKey = true;
              continue;
            }
            // Backfill prefix for legacy keys
            if (!key.keyPrefix) {
              await db
                .update(schema.apiKeys)
                .set({ keyPrefix: prefix, lastUsedAt: new Date() })
                .where(eq(schema.apiKeys.id, key.id));
            } else {
              await db
                .update(schema.apiKeys)
                .set({ lastUsedAt: new Date() })
                .where(eq(schema.apiKeys.id, key.id));
            }
            // Load the user
            const [apiUser] = await db
              .select()
              .from(schema.users)
              .where(eq(schema.users.id, key.userId));
            if (apiUser && apiUser.id !== "anonymous" && !isDisabledRole(apiUser.role)) {
              authAttempts.inc({ method: "apikey", result: "success" });
              const keyPermissions = key.permissions ?? undefined;
              (request as FastifyRequest & { user?: AuthUser }).user = {
                id: apiUser.id,
                username: apiUser.username,
                role: apiUser.role,
                apiKeyPermissions: keyPermissions,
              };
              return;
            }
          }
        }
        authAttempts.inc({ method: "apikey", result: "failure" });
        if (await shouldAuditApiKeyAuthFailure(prefix, request.ip)) {
          await auditFromRequest(request)("API_KEY_AUTH_FAILED", {
            keyPrefix: prefix,
            reason: matchedExpiredKey ? "expired" : "unknown",
          });
        }
      }

      // Public routes can proceed without a valid session
      if (isPublic) return;
      // An expired or unknown session on an optional-auth instance falls back to
      // the anonymous user, so a stale cookie never locks the app out.
      if (optional) {
        attachAnonymousUser(request);
        return;
      }
      return reply.status(401).send({ error: "Session expired or invalid" });
    }

    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));

    if (!user) {
      if (isPublic) return;
      if (optional) {
        attachAnonymousUser(request);
        return;
      }
      return reply.status(401).send({ error: "User not found" });
    }

    if (isDisabledRole(user.role)) {
      await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      if (isPublic) return;
      return reply.status(403).send({ error: "User is disabled", code: "USER_DISABLED" });
    }

    // ── Idle timeout enforcement ───────────────────────────────────
    const idleTimeoutMinutes = parseNumericSettingValue(
      "sessionIdleTimeoutMinutes",
      await getSettingStrict("sessionIdleTimeoutMinutes"),
      0,
    );
    if (idleTimeoutMinutes > 0) {
      const redis = sharedRedis();
      const idleKey = `session:idle:${sessionId}`;
      const lastSeen = await redis.get(idleKey);

      if (!lastSeen) {
        // Redis key expired or first request -- check Postgres lastActivity
        if (session.lastActivity) {
          const elapsed = Date.now() - session.lastActivity.getTime();
          if (elapsed > idleTimeoutMinutes * 60 * 1000) {
            await db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
            if (isPublic) return;
            return reply
              .status(401)
              .send({ error: "Session expired due to inactivity", code: "IDLE_TIMEOUT" });
          }
        }
        // Flush lastActivity to Postgres on cache miss (avoids per-request DB writes)
        await db
          .update(schema.sessions)
          .set({ lastActivity: new Date() })
          .where(eq(schema.sessions.id, sessionId));
      }

      // Refresh Redis key with TTL = idle timeout
      await redis.setex(idleKey, idleTimeoutMinutes * 60, Date.now().toString());
    }

    // Attach user info to request for downstream handlers
    // (always populate when a valid session exists, even on public routes)
    (request as FastifyRequest & { user?: AuthUser }).user = {
      id: user.id,
      username: user.username,
      role: user.role,
    };

    // Enforce mustChangePassword by blocking the authenticated API surface
    // until the password is rotated. Public routes stay reachable: they need
    // no session at all, so a 403 on the cookied variant adds no security and
    // breaks the SPA (the /api/v1/health poll used to trip a false
    // "Reconnecting to server" banner on the forced change-password screen).
    // Skipped when SKIP_MUST_CHANGE_PASSWORD=true for CI/dev environments.
    if (user.mustChangePassword && !env.SKIP_MUST_CHANGE_PASSWORD && !isPublic) {
      return reply.status(403).send({
        error: "Password change required",
        code: "MUST_CHANGE_PASSWORD",
      });
    }
  });
}
