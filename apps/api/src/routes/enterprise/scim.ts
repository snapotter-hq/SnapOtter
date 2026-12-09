import { randomBytes, randomUUID } from "node:crypto";
import { isSafeMessageError } from "@snapotter/shared";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "../../config.js";
import { db, schema } from "../../db/index.js";
import { sharedRedis } from "../../jobs/connection.js";
import { ANONYMOUS_USER_ID, isAnonymousUserId } from "../../lib/anonymous-user.js";
import { auditLog } from "../../lib/audit.js";
import {
  ENTERPRISE_REQUIRED_CODE,
  isEnterpriseFeatureEnabled,
} from "../../lib/enterprise-feature.js";
import { stripInternalPaths } from "../../lib/errors.js";
import { assertNotLastAdmin, LastAdminError } from "../../lib/last-admin.js";
import { isUniqueViolation, uniqueViolationConstraint } from "../../lib/pg-errors.js";
import { getSettingStrict, upsertSetting } from "../../lib/settings-helpers.js";
import { userLimitReached } from "../../lib/user-limit.js";
import { isDisabledRole, requireFullAdmin } from "../../permissions.js";
import { hashPassword, verifyPassword } from "../../plugins/auth.js";
import { logAndReportRequestError } from "../../plugins/error-handler.js";
import {
  normalizeGroupOps,
  normalizeUserOps,
  parseScimBody,
  parseScimPatch,
  type ScimEmail,
  type ScimErrorType,
  type ScimMember,
  type ScimPatchOp,
  scimGroupBody,
  scimUserBody,
} from "./scim-bodies.js";

const SCIM_TOKEN_PREFIX = "so_scim_v2_";
const SCIM_TOKEN_SUFFIX_PATTERN = /^[0-9a-f]{64}$/;

// ── SCIM Error Format ────────────────────────────────────────────

/**
 * Refuse a malformed or wrong-typed request (#1511). The detail only goes back
 * to the IdP, so log it too: an operator chasing a failing sync from this side
 * otherwise sees a bare 400.
 */
function scimInvalid(
  request: FastifyRequest,
  reply: FastifyReply,
  refusal: { detail: string; scimType: ScimErrorType },
) {
  request.log.warn(
    { route: request.routeOptions.url, detail: refusal.detail, scimType: refusal.scimType },
    "SCIM request refused",
  );
  return reply.status(400).send(scimError(400, refusal.detail, refusal.scimType));
}

function scimError(status: number, detail: string, scimType?: string) {
  return {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    detail,
    status,
    ...(scimType ? { scimType } : {}),
  };
}

// A SCIM user UPDATE can trip either unique index it writes to: userName, or
// the SCIM externalId (issue #1510). Name the one that fired (issue #1006)
// instead of blaming userName for both, and don't guess at an index added later.
function userUpdateConflict(err: unknown, log: FastifyBaseLogger) {
  const constraint = uniqueViolationConstraint(err);
  if (constraint === "users_scim_external_id_unique") {
    return scimError(409, "externalId already assigned to another user", "uniqueness");
  }
  if (constraint === "users_username_unique") {
    return scimError(409, "userName already taken", "uniqueness");
  }
  log.warn({ constraint }, "SCIM user update hit an unmapped unique constraint");
  return scimError(409, "Update conflicts with an existing user", "uniqueness");
}

// The same for a SCIM group write, which today can only trip the team name
// indexes. Undefined when the error isn't a unique violation at all, so the
// caller rethrows it (#1543, #1682).
function groupWriteConflict(err: unknown, log: FastifyBaseLogger, teamId: string) {
  const constraint = uniqueViolationConstraint(err);
  if (constraint === "teams_name_unique" || constraint === "teams_name_lower_unique") {
    return scimError(409, "Group name already taken", "uniqueness");
  }
  if (!isUniqueViolation(err)) return undefined;
  log.warn({ constraint, teamId }, "SCIM group write hit an unmapped unique constraint");
  return scimError(409, "Update conflicts with an existing record", "uniqueness");
}

// Deactivating revokes the user's sessions and API keys. Doing that in the
// same transaction as the UPDATE means a 409 on the UPDATE rolls the revoke
// back too, instead of leaving an active user logged out (issue #1508).
// Keys go with the sessions for the same reason DELETE removes them: a key
// that outlives the disable works again the moment the user is reactivated
// (#2233).
type UpdateScimUserOutcome =
  | "not-found"
  | {
      updatedUser: typeof schema.users.$inferSelect;
      teamName: string | undefined;
    };

async function updateScimUser(
  id: string,
  updates: Record<string, unknown>,
  active?: boolean,
  userName?: string,
): Promise<UpdateScimUserOutcome> {
  return db.transaction(async (tx) => {
    // If active is explicitly false, we might be disabling an admin,
    // so we must take the last-admin lock first.
    if (active === false) {
      await assertNotLastAdmin(tx, id);
    }

    const [currentUser] = await tx
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .for("update");

    if (!currentUser) return "not-found" as const;

    if (userName !== undefined && userName !== currentUser.username) {
      updates.username = userName;
    }

    let revokeCredentials = false;

    if (active === true && isDisabledRole(currentUser.role)) {
      updates.role = restoredScimRole(currentUser.role);
    } else if (active === false) {
      updates.role = canonicalDisabledScimRole(currentUser.role);
      revokeCredentials = !isDisabledRole(currentUser.role);
    }

    const [updatedUser] = await tx
      .update(schema.users)
      .set(updates)
      .where(eq(schema.users.id, id))
      .returning();

    if (revokeCredentials) {
      await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));
      await tx.delete(schema.apiKeys).where(eq(schema.apiKeys.userId, id));
    }

    const [team] = await tx
      .select({ name: schema.teams.name })
      .from(schema.teams)
      .where(eq(schema.teams.id, updatedUser.team));

    return { updatedUser, teamName: team?.name };
  });
}

/** The trimmed new name a Groups PATCH op renames to, empty when it names none. */
function groupRenameTarget(op: ScimPatchOp): string {
  return (op.value as string | undefined)?.trim() ?? "";
}

function isGroupRename(op: ScimPatchOp): boolean {
  return op.op.toLowerCase() === "replace" && op.path === "displayName";
}

class DefaultTeamMemberRemovalError extends Error {}

/** What a group sync did to its members beyond the plain adds. */
interface MemberSync {
  /** Member ids that matched no user or name the synthetic anonymous row (#1683, #4046), skipped. */
  unknown: string[];
  /** Users taken out of another (non-Default) team to join this one (#1747). */
  moved: { userId: string; fromTeam: string }[];
  /** Users this sync took out of this team and left in Default (#1764). */
  removed: string[];
}

function emptyMemberSync(): MemberSync {
  return { unknown: [], moved: [], removed: [] };
}

/**
 * Move each listed user into the team. Ids that match no user are skipped
 * rather than refused: a member deleted here but still in the IdP's group
 * would otherwise fail every sync of that group for good (#1683). The
 * synthetic anonymous row is skipped the same way: it has no real owner, so a
 * group must not claim it (#4046).
 *
 * A user has one team, but an IdP puts users in several groups, so the last
 * group to sync wins and the user leaves the team they were in. That stays the
 * behaviour (#1747); the move is now reported, so an admin can see why a
 * team's quota or policy stopped applying to someone. Coming from the Default
 * team, or re-adding a member the group already has, isn't a move. Default is
 * the team named "Default", where removed members go: its id is only
 * DEFAULT_TEAM_ID when the seed created it (#1474).
 */
async function addMembers(
  executor: Pick<typeof db, "select" | "update">,
  teamId: string,
  members: ScimMember[],
  into: MemberSync,
): Promise<void> {
  const [defaultTeam] = await executor
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(eq(schema.teams.name, "Default"));
  const defaultId = defaultTeam?.id ?? schema.DEFAULT_TEAM_ID;
  for (const member of members) {
    if (isAnonymousUserId(member.value)) {
      into.unknown.push(member.value);
      continue;
    }
    // Locked so a concurrent sync can't move the user between this read and
    // the update, which would name the wrong team in the record.
    const [current] = await executor
      .select({ team: schema.users.team })
      .from(schema.users)
      .where(eq(schema.users.id, member.value))
      .for("update");
    const added = await executor
      .update(schema.users)
      .set({ team: teamId, updatedAt: new Date() })
      .where(eq(schema.users.id, member.value));
    if (!added.rowCount) {
      into.unknown.push(member.value);
    } else if (current && current.team !== teamId && current.team !== defaultId) {
      into.moved.push({ userId: member.value, fromTeam: current.team });
    }
  }
}

/**
 * Move some or all of a team's members to the Default team. The audit row used
 * to carry only the final memberCount, so an IdP that emptied a 500-person
 * group with `members: []` left nothing naming who left (#1764). The returned
 * ids are settled against the final members, because a remove followed by a
 * re-add in one request isn't a removal.
 *
 * `only` limits the move to those ids; absent, the whole team moves. An empty
 * list moves nobody (RFC 7644 3.5.2.2).
 */
async function removeMembers(
  executor: Pick<typeof db, "select" | "update">,
  teamId: string,
  only: string[] | undefined,
  into: MemberSync,
): Promise<void> {
  if (only !== undefined && only.length === 0) return;
  const [defaultTeam] = await executor
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(eq(schema.teams.name, "Default"));
  const inGroup = eq(schema.users.team, teamId);
  const removed = await executor
    .update(schema.users)
    .set({ team: defaultTeam?.id ?? "default-team-00000000", updatedAt: new Date() })
    .where(only === undefined ? inGroup : and(inGroup, inArray(schema.users.id, only)))
    .returning({ id: schema.users.id });
  into.removed.push(...removed.map((row) => row.id));
}

/**
 * The sync as it stands once the request is done: each id once, only moves into
 * users who are still members, and only removals of users who didn't come back.
 * An add followed by a remove in one PATCH moved the user out of their team but
 * not into this one; a remove followed by an add left them a member.
 */
function settleMemberSync(sync: MemberSync, finalMembers: { id: string }[]): MemberSync {
  const stayed = new Set(finalMembers.map((member) => member.id));
  const seen = new Set<string>();
  const removedSeen = new Set<string>();
  return {
    unknown: [...new Set(sync.unknown)],
    moved: sync.moved.filter((move) => {
      if (!stayed.has(move.userId) || seen.has(move.userId)) return false;
      seen.add(move.userId);
      return true;
    }),
    removed: sync.removed.filter((userId) => {
      // Removed and re-added in one request isn't a removal, and the synthetic
      // anonymous row is never one of a group's listed members.
      if (stayed.has(userId) || userId === ANONYMOUS_USER_ID || removedSeen.has(userId)) {
        return false;
      }
      removedSeen.add(userId);
      return true;
    }),
  };
}

// A sync can name thousands of members; the audit row keeps the first few and
// the full count, and the log line carries the same.
const AUDIT_MEMBER_CAP = 50;

/** The audit fields for a sync's skips, moves, and removals, absent when there were none (#1748, #1764). */
function memberSyncDetails(sync: MemberSync): Record<string, unknown> {
  return {
    ...(sync.unknown.length > 0 && {
      skippedMembers: sync.unknown.slice(0, AUDIT_MEMBER_CAP),
      skippedCount: sync.unknown.length,
    }),
    ...(sync.moved.length > 0 && {
      movedMembers: sync.moved.slice(0, AUDIT_MEMBER_CAP),
      movedCount: sync.moved.length,
    }),
    ...(sync.removed.length > 0 && {
      removedMembers: sync.removed.slice(0, AUDIT_MEMBER_CAP),
      removedCount: sync.removed.length,
    }),
  };
}

/** The response lists the real members; this tells the operator who was skipped or moved. */
function warnMemberSync(
  log: FastifyBaseLogger,
  teamId: string,
  action: string,
  sync: MemberSync,
): void {
  if (sync.unknown.length > 0) {
    log.warn(
      {
        teamId,
        action,
        skippedCount: sync.unknown.length,
        skippedMembers: sync.unknown.slice(0, AUDIT_MEMBER_CAP),
      },
      "SCIM group named members that cannot be synced; skipped",
    );
  }
  if (sync.moved.length > 0) {
    log.warn(
      {
        teamId,
        action,
        movedCount: sync.moved.length,
        movedMembers: sync.moved.slice(0, AUDIT_MEMBER_CAP),
      },
      "SCIM group sync moved users out of another team; users belong to one team",
    );
  }
  if (sync.removed.length > 0) {
    log.warn(
      {
        teamId,
        action,
        removedCount: sync.removed.length,
        removedMembers: sync.removed.slice(0, AUDIT_MEMBER_CAP),
      },
      "SCIM group sync removed users from the team; they moved to the Default team",
    );
  }
}

/**
 * Write one SCIM_GROUP_SYNCED row per team this sync pulled members out of. The
 * destination team's row names where they went, but that list is capped and an
 * admin looking at the team that lost a member's quota or policy finds nothing
 * there (#1764). Same event and member entry as the destination row, so one
 * audit filter finds both ends of a move.
 */
async function auditSourceTeams(
  log: FastifyBaseLogger,
  destinationTeamId: string,
  sync: MemberSync,
  ip: string | null,
  requestId: string | null,
): Promise<void> {
  const byTeam = new Map<string, string[]>();
  for (const move of sync.moved) {
    const ids = byTeam.get(move.fromTeam);
    if (ids) {
      ids.push(move.userId);
    } else {
      byTeam.set(move.fromTeam, [move.userId]);
    }
  }
  if (byTeam.size === 0) return;

  const names = new Map(
    (
      await db
        .select({ id: schema.teams.id, name: schema.teams.name })
        .from(schema.teams)
        .where(inArray(schema.teams.id, [...byTeam.keys()]))
    ).map((team) => [team.id, team.name]),
  );

  for (const [teamId, userIds] of byTeam) {
    const teamName = names.get(teamId);
    await auditLog(
      log,
      "SCIM_GROUP_SYNCED",
      {
        teamId,
        ...(teamName !== undefined && { teamName }),
        action: "members_moved_out",
        movedMembers: userIds
          .slice(0, AUDIT_MEMBER_CAP)
          .map((userId) => ({ userId, fromTeam: teamId, toTeam: destinationTeamId })),
        movedCount: userIds.length,
      },
      ip,
      requestId,
    );
  }
}

function scimActiveValue(value: unknown): boolean {
  if (value === true || value === "true" || value === "True") return true;
  if (value === false || value === "false" || value === "False") return false;
  throw new Error(`Invalid SCIM active value received: ${String(value)}`);
}

// A blank externalId means no external identity. Stored as "", it takes the
// unique index slot that NULL leaves free, so the next blank one collides
// (issue #1008). Non-blank values are kept verbatim so the
// externalId filter still matches exactly what the IdP sent. The body is parsed
// first (scim-bodies.ts, #1511), so the value is a string or null by now.
function scimExternalId(value: string | null | undefined): string | null {
  if (value?.trim() === "") return null;
  return value ?? null;
}

function scimPrimaryEmail(emails: ScimEmail[] | null | undefined): string | null {
  if (!emails) return null;
  const nonBlank = emails.filter((e) => e.value.trim() !== "");
  return nonBlank.find((e) => e.primary)?.value ?? nonBlank[0]?.value ?? null;
}

const DISABLED_ROLE_PREFIX = "disabled:";

function restoredScimRole(role: string): string {
  let restoredRole = role;
  while (restoredRole.startsWith(DISABLED_ROLE_PREFIX)) {
    restoredRole = restoredRole.slice(DISABLED_ROLE_PREFIX.length);
  }

  // Legacy bare or empty disabled markers did not retain an original role.
  return restoredRole && restoredRole !== "disabled" ? restoredRole : "user";
}

function canonicalDisabledScimRole(role: string): string {
  const activeRole = isDisabledRole(role) ? restoredScimRole(role) : role;
  return `${DISABLED_ROLE_PREFIX}${activeRole || "user"}`;
}

// ── SCIM Bearer Token Auth ───────────────────────────────────────

// preParsing verifies the token once per request; handlers re-enter scimAuth
// after the body is parsed and must not pay for a second verification.
const scimAuthOk = new WeakSet<FastifyRequest>();

async function scimAuth(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if (scimAuthOk.has(request)) return true;

  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    reply.status(401).send(scimError(401, "Bearer token required"));
    return false;
  }

  const token = authHeader.slice(7);
  // Tokens issued before the full-admin boundary were unversioned. Reject
  // them before password verification so upgrading invalidates every legacy
  // global provisioning credential, even if its hash is still persisted.
  if (
    !token.startsWith(SCIM_TOKEN_PREFIX) ||
    !SCIM_TOKEN_SUFFIX_PATTERN.test(token.slice(SCIM_TOKEN_PREFIX.length))
  ) {
    reply.status(401).send(scimError(401, "Invalid token"));
    return false;
  }

  const tokenHash = await getSettingStrict("scim_token_hash");
  if (!tokenHash) {
    reply.status(401).send(scimError(401, "SCIM not configured"));
    return false;
  }

  const valid = await verifyPassword(token, tokenHash);
  if (!valid) {
    reply.status(401).send(scimError(401, "Invalid token"));
    return false;
  }

  // Rate limit: 1000 req/min per SCIM token
  const redis = sharedRedis();
  const rateLimitKey = `ratelimit:scim:${tokenHash.slice(0, 16)}`;
  const count = await redis.incr(rateLimitKey);
  if (count === 1) await redis.expire(rateLimitKey, 60);
  if (count > 1000) {
    reply.status(429).send(scimError(429, "SCIM rate limit exceeded (1000 req/min)"));
    return false;
  }

  scimAuthOk.add(request);
  return true;
}

// ── Enterprise Feature Gate ──────────────────────────────────────

async function requireScimFeature(reply: FastifyReply): Promise<boolean> {
  const featureEnabled = await isEnterpriseFeatureEnabled("scim");
  if (!featureEnabled) {
    reply.status(403).send({
      ...scimError(403, "SCIM provisioning requires an enterprise license with the scim feature"),
      code: ENTERPRISE_REQUIRED_CODE,
    });
    return false;
  }
  return true;
}

// ── SCIM Resource Mappers ────────────────────────────────────────

interface ScimUser {
  schemas: string[];
  id: string;
  userName: string;
  externalId?: string;
  active: boolean;
  emails: Array<{ value: string; primary: boolean }>;
  name: { formatted: string };
  groups: Array<{ value: string; display: string }>;
  meta: {
    resourceType: string;
    created?: string;
    lastModified?: string;
  };
}

function toScimUser(
  user: {
    id: string;
    username: string;
    email: string | null;
    scimExternalId: string | null;
    role: string;
    team: string;
    legalHold: boolean;
    passwordHash: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  teamName?: string,
): ScimUser {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.id,
    userName: user.username,
    ...(user.scimExternalId ? { externalId: user.scimExternalId } : {}),
    active: user.role !== "disabled" && !user.role.startsWith("disabled:"),
    emails: user.email ? [{ value: user.email, primary: true }] : [],
    name: { formatted: user.username },
    groups: user.team ? [{ value: user.team, display: teamName ?? user.team }] : [],
    meta: {
      resourceType: "User",
      created: user.createdAt?.toISOString(),
      lastModified: user.updatedAt?.toISOString(),
    },
  };
}

interface ScimGroup {
  schemas: string[];
  id: string;
  displayName: string;
  members: Array<{ value: string; display: string }>;
  meta: {
    resourceType: string;
    created?: string;
  };
}

function toScimGroup(
  team: { id: string; name: string; createdAt: Date },
  members: Array<{ id: string; username: string }>,
): ScimGroup {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
    id: team.id,
    displayName: team.name,
    members: members.map((m) => ({ value: m.id, display: m.username })),
    meta: {
      resourceType: "Group",
      created: team.createdAt?.toISOString(),
    },
  };
}

// ── SCIM Filter Parser ───────────────────────────────────────────

function parseScimFilter(filter: string): { attribute: string; value: string } | null {
  // Support: attribute eq "value"
  const match = filter.match(/^(\w+)\s+eq\s+"([^"]*)"$/i);
  if (!match) return null;
  return { attribute: match[1], value: match[2] };
}

// ── SCIM List Response ───────────────────────────────────────────

function scimListResponse(
  resources: unknown[],
  totalResults: number,
  startIndex: number,
  schema: string,
) {
  return {
    schemas: [schema],
    totalResults,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  };
}

// ── Route Registration ───────────────────────────────────────────

export async function registerScimRoutes(app: FastifyInstance): Promise<void> {
  // ── Token Management Endpoints ────────────────────────────────

  // POST /api/v1/enterprise/scim/token -- generate a SCIM bearer token
  app.post(
    "/api/v1/enterprise/scim/token",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await requireFullAdmin(request, reply);
      if (!user) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const token = `${SCIM_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
      const hash = await hashPassword(token);
      await upsertSetting("scim_token_hash", hash);

      await auditLog(
        request.log,
        "SETTINGS_UPDATED",
        { adminId: user.id, username: user.username, setting: "scim_token" },
        request.ip,
        request.id,
      );

      return reply.status(201).send({
        token,
        message: "Save this token -- it cannot be retrieved again",
      });
    },
  );

  // DELETE /api/v1/enterprise/scim/token -- revoke the SCIM bearer token
  app.delete(
    "/api/v1/enterprise/scim/token",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await requireFullAdmin(request, reply);
      if (!user) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      await db.delete(schema.settings).where(eq(schema.settings.key, "scim_token_hash"));

      await auditLog(
        request.log,
        "SETTINGS_UPDATED",
        { adminId: user.id, username: user.username, setting: "scim_token", action: "revoked" },
        request.ip,
        request.id,
      );

      return reply.status(204).send();
    },
  );

  await app.register(registerScimProtocolRoutes);

  app.log.info("Enterprise SCIM 2.0 routes registered");
}

export const SCIM_BODY_LIMIT_BYTES = 4 * 1024 * 1024;

async function registerScimProtocolRoutes(app: FastifyInstance): Promise<void> {
  // Scoped to /api/v1/scim/v2/* so an unhandled throw answers the RFC 7644
  // Error envelope Okta and Entra ID expect rather than the app's { error }
  // shape, while still logging and reporting to Sentry (#2230).
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const statusCode = logAndReportRequestError(error, request);
    // Already answered: see the same guard in registerErrorHandler (#4348).
    if (reply.sent || reply.raw.headersSent) return;
    const safe = isSafeMessageError(error) && error.statusCode !== undefined;
    const detail =
      statusCode >= 500 && !safe ? "Internal server error" : stripInternalPaths(error.message);
    reply.status(statusCode).send(scimError(statusCode, detail));
  });

  // The global bodyLimit tracks the upload size (up to 1 GiB). SCIM documents
  // are small JSON; this still fits a full-membership group PUT with tens of
  // thousands of member references (#4632).
  app.addHook("onRoute", (routeOptions) => {
    routeOptions.bodyLimit ??= SCIM_BODY_LIMIT_BYTES;
  });

  // scimAuth otherwise runs as the first line of each handler, after
  // Fastify has buffered and parsed a body of up to the upload-sized
  // bodyLimit. Verify the bearer token in preParsing so an anonymous
  // request is refused before its body is read (#4632). The three
  // discovery endpoints stay anonymous by design.
  app.addHook("preParsing", async (request: FastifyRequest, reply: FastifyReply) => {
    const path = request.url.split("?", 1)[0];
    if (
      path === "/api/v1/scim/v2/ServiceProviderConfig" ||
      path === "/api/v1/scim/v2/ResourceTypes" ||
      path === "/api/v1/scim/v2/Schemas"
    ) {
      return;
    }
    if (!(await scimAuth(request, reply))) return reply;
  });

  // ── Discovery Endpoints (no auth required) ─────────────────────

  app.get(
    "/api/v1/scim/v2/ServiceProviderConfig",
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply.send({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        documentationUri: "https://docs.snapotter.com/guide/scim",
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 200 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
          {
            type: "oauthbearertoken",
            name: "OAuth Bearer Token",
            description: "Authentication scheme using the OAuth Bearer Token Standard",
            specUri: "https://www.rfc-editor.org/info/rfc6750",
            primary: true,
          },
        ],
        meta: {
          resourceType: "ServiceProviderConfig",
          location: "/api/v1/scim/v2/ServiceProviderConfig",
        },
      });
    },
  );

  app.get("/api/v1/scim/v2/Schemas", async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.send({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: 2,
      startIndex: 1,
      itemsPerPage: 2,
      Resources: [userSchema(), groupSchema()],
    });
  });

  app.get(
    "/api/v1/scim/v2/ResourceTypes",
    async (_request: FastifyRequest, reply: FastifyReply) => {
      return reply.send({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        totalResults: 2,
        startIndex: 1,
        itemsPerPage: 2,
        Resources: [
          {
            schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
            id: "User",
            name: "User",
            endpoint: "/api/v1/scim/v2/Users",
            schema: "urn:ietf:params:scim:schemas:core:2.0:User",
            meta: { resourceType: "ResourceType", location: "/api/v1/scim/v2/ResourceTypes/User" },
          },
          {
            schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"],
            id: "Group",
            name: "Group",
            endpoint: "/api/v1/scim/v2/Groups",
            schema: "urn:ietf:params:scim:schemas:core:2.0:Group",
            meta: { resourceType: "ResourceType", location: "/api/v1/scim/v2/ResourceTypes/Group" },
          },
        ],
      });
    },
  );

  // ── User Operations ────────────────────────────────────────────

  // POST /api/v1/scim/v2/Users -- create user
  app.post(
    "/api/v1/scim/v2/Users",
    {
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const parsed = parseScimBody(scimUserBody, request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      const body = parsed.data;
      // Null is unassigned (RFC 7643 2.5): the same as not sending it.
      const userName = body.userName ?? undefined;
      const externalId = scimExternalId(body.externalId);
      const active = body.active ?? true;
      if (!userName?.trim()) {
        return scimInvalid(request, reply, {
          detail: "userName is required",
          scimType: "invalidValue",
        });
      }
      if (userName.toLowerCase() === "anonymous") {
        return scimInvalid(request, reply, {
          detail: "userName 'anonymous' is reserved",
          scimType: "invalidValue",
        });
      }

      // Check for duplicate username
      const [existing] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.username, userName));

      if (existing) {
        return reply.status(409).send(scimError(409, "User already exists", "uniqueness"));
      }

      const id = randomUUID();
      const email = scimPrimaryEmail(body.emails);

      // Resolve default team
      const [defaultTeam] = await db
        .select()
        .from(schema.teams)
        .where(eq(schema.teams.name, "Default"));
      const teamId = defaultTeam?.id ?? "default-team-00000000";

      const now = new Date();
      // The pre-check above can't close the race: IdP retries can send the
      // same create twice, and both pass the SELECT before either insert
      // commits (issue #927). MAX_USERS binds provisioning too (issue #966):
      // the locked count and the insert share one transaction, same as the
      // register route, so concurrent creates can't overshoot the cap. The
      // guard is unqualified so it also covers the SCIM externalId index
      // (issues #969, #1510): a retry under a fresh userName but the same
      // externalId is the same identity, and gets the same 409.
      const inserted = await db.transaction(async (tx) => {
        if (await userLimitReached(tx)) return "limit" as const;
        return tx
          .insert(schema.users)
          .values({
            id,
            username: userName,
            email,
            scimExternalId: externalId,
            role: active ? "user" : "disabled",
            team: teamId,
            authProvider: "scim",
            mustChangePassword: false,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing();
      });

      if (inserted === "limit") {
        return reply.status(403).send(scimError(403, `User limit reached (${env.MAX_USERS} max)`));
      }

      if (!inserted.rowCount) {
        return reply.status(409).send(scimError(409, "User already exists", "uniqueness"));
      }

      await auditLog(
        request.log,
        "SCIM_USER_PROVISIONED",
        {
          userId: id,
          username: userName,
          externalId,
        },
        request.ip,
        request.id,
      );

      const user = {
        id,
        username: userName,
        email,
        scimExternalId: externalId,
        role: active ? "user" : "disabled",
        team: teamId,
        legalHold: false,
        passwordHash: null,
        createdAt: now,
        updatedAt: now,
      };

      return reply.status(201).send(toScimUser(user, defaultTeam?.name));
    },
  );

  // GET /api/v1/scim/v2/Users/:id -- get user
  app.get(
    "/api/v1/scim/v2/Users/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      if (id === "anonymous") {
        return reply.status(404).send(scimError(404, "User not found"));
      }
      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!user) {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      const [team] = await db
        .select({ name: schema.teams.name })
        .from(schema.teams)
        .where(eq(schema.teams.id, user.team));

      return reply.send(toScimUser(user, team?.name));
    },
  );

  // GET /api/v1/scim/v2/Users -- list users with filter
  app.get(
    "/api/v1/scim/v2/Users",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (
      request: FastifyRequest<{
        Querystring: { filter?: string; startIndex?: string; count?: string };
      }>,
      reply: FastifyReply,
    ) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const filter = (request.query as Record<string, string>).filter;
      const startIndex = Math.max(
        1,
        parseInt((request.query as Record<string, string>).startIndex ?? "1", 10),
      );
      const count = Math.min(
        200,
        Math.max(1, parseInt((request.query as Record<string, string>).count ?? "100", 10)),
      );

      let users: Array<typeof schema.users.$inferSelect>;

      if (filter) {
        const parsed = parseScimFilter(filter);
        if (!parsed) {
          return reply.status(400).send(scimError(400, "Unsupported filter syntax"));
        }

        if (parsed.attribute === "userName") {
          users = await db
            .select()
            .from(schema.users)
            .where(and(eq(schema.users.username, parsed.value), ne(schema.users.id, "anonymous")));
        } else if (parsed.attribute === "externalId") {
          users = await db
            .select()
            .from(schema.users)
            .where(
              and(eq(schema.users.scimExternalId, parsed.value), ne(schema.users.id, "anonymous")),
            );
        } else {
          return reply
            .status(400)
            .send(scimError(400, `Unsupported filter attribute: ${parsed.attribute}`));
        }
      } else {
        users = await db.select().from(schema.users).where(ne(schema.users.id, "anonymous"));
      }

      const totalResults = users.length;
      const offset = startIndex - 1;
      const paged = users.slice(offset, offset + count);

      // Build team name lookup
      const teamIds = [...new Set(paged.map((u) => u.team))];
      const teamRows = teamIds.length > 0 ? await db.select().from(schema.teams) : [];
      const teamNameById = new Map(teamRows.map((t) => [t.id, t.name]));

      const resources = paged.map((u) => toScimUser(u, teamNameById.get(u.team)));

      return reply.send(
        scimListResponse(
          resources,
          totalResults,
          startIndex,
          "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ),
      );
    },
  );

  // PUT /api/v1/scim/v2/Users/:id -- replace user
  app.put(
    "/api/v1/scim/v2/Users/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      if (id === "anonymous") {
        return reply.status(404).send(scimError(404, "User not found"));
      }
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!existing) {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      const parsed = parseScimBody(scimUserBody, request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      const body = parsed.data;
      // Null on userName or active is unassigned (RFC 7643 2.5): the same as not sending it.
      const userName = body.userName ?? undefined;
      const active = body.active ?? true;

      const updates: Record<string, unknown> = { updatedAt: new Date() };

      if (userName !== undefined && !userName.trim()) {
        return scimInvalid(request, reply, {
          detail: "userName must not be empty",
          scimType: "invalidValue",
        });
      }
      if (userName && userName.toLowerCase() === "anonymous") {
        return scimInvalid(request, reply, {
          detail: "userName 'anonymous' is reserved",
          scimType: "invalidValue",
        });
      }

      if (userName && userName !== existing.username) {
        // Check for username conflict
        const [conflict] = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.username, userName));
        if (conflict && conflict.id !== id) {
          return reply.status(409).send(scimError(409, "userName already taken", "uniqueness"));
        }
      }

      if (body.externalId !== undefined) {
        updates.scimExternalId = scimExternalId(body.externalId);
      }

      if (body.emails !== undefined) {
        updates.email = scimPrimaryEmail(body.emails);
      }

      // The pre-check above can't close the race: two concurrent renames
      // onto the same userName both pass it before either UPDATE commits
      // (issue #968), so the loser's 23505 maps to the pre-check's 409.
      // externalId has no pre-check; its collisions always land here.
      let outcome: UpdateScimUserOutcome;
      try {
        outcome = await updateScimUser(id, updates, active, userName);
      } catch (err) {
        if (err instanceof LastAdminError) {
          request.log.warn(
            { userId: id },
            "SCIM operation attempted to deactivate the last active administrator",
          );
          return reply
            .status(409)
            .send(scimError(409, "Cannot deactivate the last active administrator"));
        }
        if (isUniqueViolation(err)) {
          return reply.status(409).send(userUpdateConflict(err, request.log));
        }
        throw err;
      }

      if (outcome === "not-found") {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      const { updatedUser: updated, teamName } = outcome;

      await auditLog(
        request.log,
        "SCIM_USER_UPDATED",
        {
          userId: id,
          username: updated.username,
          // Named as SCIM attributes, as PATCH logs its paths, so audit
          // searches for externalId changes keep working after #1510.
          changes: Object.keys(updates)
            .filter((k) => k !== "updatedAt")
            .map((k) => (k === "scimExternalId" ? "externalId" : k)),
        },
        request.ip,
        request.id,
      );

      return reply.send(toScimUser(updated, teamName));
    },
  );

  // PATCH /api/v1/scim/v2/Users/:id -- partial update
  app.patch(
    "/api/v1/scim/v2/Users/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      if (id === "anonymous") {
        return reply.status(404).send(scimError(404, "User not found"));
      }
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!existing) {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      const parsed = parseScimPatch(request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      // Every value checked before any operation is applied, so a wrong-typed
      // one refuses the whole patch (#1511).
      const normalized = normalizeUserOps(parsed.data.Operations);
      if (!normalized.ok) return scimInvalid(request, reply, normalized);
      const operations = normalized.data;
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      let finalActive: boolean | undefined;

      for (const op of operations) {
        const opType = op.op.toLowerCase();

        if (opType === "replace" || opType === "add") {
          if (
            op.path === "active" ||
            (op.path === undefined &&
              typeof op.value === "object" &&
              op.value !== null &&
              "active" in (op.value as Record<string, unknown>))
          ) {
            const activeVal =
              op.path === "active" ? op.value : (op.value as Record<string, unknown>).active;
            finalActive = scimActiveValue(activeVal);
          }

          // normalizeUserOps has checked and coerced these values already.
          if (op.path === "userName") {
            const nextUserName = op.value as string;
            if (nextUserName.toLowerCase() === "anonymous") {
              return scimInvalid(request, reply, {
                detail: "userName 'anonymous' is reserved",
                scimType: "invalidValue",
              });
            }
            updates.username = nextUserName;
          } else if (op.path === "externalId") {
            const externalId = scimExternalId(op.value as string | null);
            if (externalId !== null || opType === "replace") {
              updates.scimExternalId = externalId;
            }
          } else if (op.path === "emails" || op.path === 'emails[type eq "work"].value') {
            // Null or an empty list clears the address on replace; a non-empty list sets the primary (or first) one.
            const email = scimPrimaryEmail(op.value as ScimEmail[] | null);
            if (email !== null || opType === "replace") {
              updates.email = email;
            }
          } else if (op.path === "name.formatted" || op.path === "displayName") {
            // No column holds these, so they're accepted and ignored on purpose.
          }

          // Handle valueless replace (bulk value object)
          if (op.path === undefined && typeof op.value === "object" && op.value !== null) {
            const valObj = op.value as Record<string, unknown>;
            if (valObj.userName) {
              const nextUserName = valObj.userName as string;
              if (nextUserName.toLowerCase() === "anonymous") {
                return scimInvalid(request, reply, {
                  detail: "userName 'anonymous' is reserved",
                  scimType: "invalidValue",
                });
              }
              updates.username = nextUserName;
            }
            if (valObj.externalId !== undefined) {
              const externalId = scimExternalId(valObj.externalId as string | null);
              if (externalId !== null || opType === "replace") {
                updates.scimExternalId = externalId;
              }
            }
            if (valObj.emails !== undefined) {
              const email = scimPrimaryEmail(valObj.emails as ScimEmail[] | null);
              if (email !== null || opType === "replace") {
                updates.email = email;
              }
            }
          }
        } else if (opType === "remove") {
          if (op.path === "externalId") {
            updates.scimExternalId = null;
          } else if (op.path === "emails" || op.path === 'emails[type eq "work"].value') {
            // Clearable through the same paths that set it (#1731).
            updates.email = null;
          }
        }
      }

      // PATCH has no userName conflict pre-check at all, so before issue
      // #968 even a sequential rename onto a taken name surfaced the 23505
      // as a 500. The 409 aborts the whole patch, nothing was applied.
      let outcome: UpdateScimUserOutcome;
      try {
        outcome = await updateScimUser(id, updates, finalActive);
      } catch (err) {
        if (err instanceof LastAdminError) {
          request.log.warn(
            { userId: id },
            "SCIM operation attempted to deactivate the last active administrator",
          );
          return reply
            .status(409)
            .send(scimError(409, "Cannot deactivate the last active administrator"));
        }
        if (isUniqueViolation(err)) {
          return reply.status(409).send(userUpdateConflict(err, request.log));
        }
        throw err;
      }

      if (outcome === "not-found") {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      const { updatedUser: updated, teamName } = outcome;

      await auditLog(
        request.log,
        "SCIM_USER_UPDATED",
        {
          userId: id,
          username: updated.username,
          operations: operations.map((o) => ({ op: o.op, path: o.path })),
        },
        request.ip,
        request.id,
      );

      return reply.send(toScimUser(updated, teamName));
    },
  );

  // DELETE /api/v1/scim/v2/Users/:id -- deactivate user (soft delete)
  app.delete(
    "/api/v1/scim/v2/Users/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      if (id === "anonymous") {
        return reply.status(404).send(scimError(404, "User not found"));
      }
      const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));

      if (!user) {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      // One transaction: a deprovision whose revoke failed would leave a
      // disabled user with live sessions or API keys (#2126).
      type DeleteOutcome = "not-found" | { username: string };
      let outcome: DeleteOutcome;
      try {
        outcome = await db.transaction(async (tx) => {
          // Not the last admin, under the lock every admin removal shares (#2231).
          await assertNotLastAdmin(tx, id);

          // Soft-delete: preserve original role so reactivation can restore it
          const [currentUser] = await tx
            .select({ role: schema.users.role, username: schema.users.username })
            .from(schema.users)
            .where(eq(schema.users.id, id))
            .for("update");

          if (!currentUser) return "not-found" as const;

          // Soft-delete: preserve original role so reactivation can restore it
          await tx
            .update(schema.users)
            .set({
              role: canonicalDisabledScimRole(currentUser.role),
              passwordHash: null,
              updatedAt: new Date(),
            })
            .where(eq(schema.users.id, id));

          // Revoke all sessions
          await tx.delete(schema.sessions).where(eq(schema.sessions.userId, id));

          // Revoke all API keys
          await tx.delete(schema.apiKeys).where(eq(schema.apiKeys.userId, id));

          return { username: currentUser.username };
        });
      } catch (err) {
        if (err instanceof LastAdminError) {
          request.log.warn(
            { userId: id },
            "SCIM operation attempted to deactivate the last active administrator",
          );
          return reply
            .status(409)
            .send(scimError(409, "Cannot deactivate the last active administrator"));
        }
        throw err;
      }

      if (outcome === "not-found") {
        return reply.status(404).send(scimError(404, "User not found"));
      }

      await auditLog(
        request.log,
        "SCIM_USER_DEPROVISIONED",
        {
          userId: id,
          username: outcome.username,
        },
        request.ip,
        request.id,
      );

      return reply.status(204).send();
    },
  );

  // ── Group Operations ───────────────────────────────────────────

  // POST /api/v1/scim/v2/Groups -- create team
  app.post(
    "/api/v1/scim/v2/Groups",
    {
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const parsed = parseScimBody(scimGroupBody, request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      const displayName = parsed.data.displayName?.trim();
      const members = parsed.data.members ?? undefined;

      if (!displayName) {
        return reply.status(400).send(scimError(400, "displayName is required"));
      }

      // Check for duplicate team name
      const [existing] = await db
        .select()
        .from(schema.teams)
        .where(eq(schema.teams.name, displayName));

      if (existing) {
        return reply.status(409).send(scimError(409, "Group already exists", "uniqueness"));
      }

      const id = randomUUID();
      const now = new Date();

      // The pre-check above can't close the race: IdP retries can send the
      // same create twice, and both pass the SELECT before either insert
      // commits (issue #927). Unqualified so it also covers the lower(name)
      // index (issue #970): this pre-check is exact-case, so a mixed-case
      // twin of an existing team only ever surfaces at the insert.
      //
      // All or nothing: the insert and the member moves used to write
      // straight to the database, so a failure after the insert left the
      // team and the moved members behind a 500, and the IdP's retry got a
      // 409 (#1763).
      const sync = emptyMemberSync();
      let created = false;
      try {
        await db.transaction(async (tx) => {
          const inserted = await tx
            .insert(schema.teams)
            .values({
              id,
              name: displayName,
              createdAt: now,
            })
            .onConflictDoNothing();

          if (!inserted.rowCount) return;
          created = true;

          // Assign members to the team
          if (members && members.length > 0) {
            await addMembers(tx, id, members, sync);
          }
        });
      } catch (err) {
        const conflict = groupWriteConflict(err, request.log, id);
        if (conflict) return reply.status(409).send(conflict);
        throw err;
      }

      if (!created) {
        return reply.status(409).send(scimError(409, "Group already exists", "uniqueness"));
      }

      // Fetch actual members
      const teamMembers = await db
        .select({ id: schema.users.id, username: schema.users.username })
        .from(schema.users)
        .where(and(eq(schema.users.team, id), ne(schema.users.id, ANONYMOUS_USER_ID)));
      const settled = settleMemberSync(sync, teamMembers);
      warnMemberSync(request.log, id, "created", settled);

      await auditLog(
        request.log,
        "SCIM_GROUP_SYNCED",
        {
          teamId: id,
          teamName: displayName,
          action: "created",
          memberCount: teamMembers.length,
          ...memberSyncDetails(settled),
        },
        request.ip,
        request.id,
      );
      await auditSourceTeams(request.log, id, settled, request.ip, request.id);

      return reply
        .status(201)
        .send(toScimGroup({ id, name: displayName, createdAt: now }, teamMembers));
    },
  );

  // GET /api/v1/scim/v2/Groups/:id -- get team
  app.get(
    "/api/v1/scim/v2/Groups/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      const [team] = await db.select().from(schema.teams).where(eq(schema.teams.id, id));

      if (!team) {
        return reply.status(404).send(scimError(404, "Group not found"));
      }

      const members = await db
        .select({ id: schema.users.id, username: schema.users.username })
        .from(schema.users)
        .where(and(eq(schema.users.team, id), ne(schema.users.id, ANONYMOUS_USER_ID)));

      return reply.send(toScimGroup(team, members));
    },
  );

  // GET /api/v1/scim/v2/Groups -- list teams
  app.get(
    "/api/v1/scim/v2/Groups",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (
      request: FastifyRequest<{
        Querystring: { filter?: string; startIndex?: string; count?: string };
      }>,
      reply: FastifyReply,
    ) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const filter = (request.query as Record<string, string>).filter;
      const startIndex = Math.max(
        1,
        parseInt((request.query as Record<string, string>).startIndex ?? "1", 10),
      );
      const count = Math.min(
        200,
        Math.max(1, parseInt((request.query as Record<string, string>).count ?? "100", 10)),
      );

      let teams: Array<typeof schema.teams.$inferSelect>;

      if (filter) {
        const parsed = parseScimFilter(filter);
        if (!parsed) {
          return reply.status(400).send(scimError(400, "Unsupported filter syntax"));
        }
        if (parsed.attribute === "displayName") {
          teams = await db.select().from(schema.teams).where(eq(schema.teams.name, parsed.value));
        } else {
          return reply
            .status(400)
            .send(scimError(400, `Unsupported filter attribute: ${parsed.attribute}`));
        }
      } else {
        teams = await db.select().from(schema.teams);
      }

      const totalResults = teams.length;
      const offset = startIndex - 1;
      const paged = teams.slice(offset, offset + count);

      // Fetch members for each team
      const resources: ScimGroup[] = [];
      for (const team of paged) {
        const members = await db
          .select({ id: schema.users.id, username: schema.users.username })
          .from(schema.users)
          .where(and(eq(schema.users.team, team.id), ne(schema.users.id, ANONYMOUS_USER_ID)));
        resources.push(toScimGroup(team, members));
      }

      return reply.send(
        scimListResponse(
          resources,
          totalResults,
          startIndex,
          "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ),
      );
    },
  );

  // PUT /api/v1/scim/v2/Groups/:id -- replace team
  app.put(
    "/api/v1/scim/v2/Groups/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      const [existing] = await db.select().from(schema.teams).where(eq(schema.teams.id, id));

      if (!existing) {
        return reply.status(404).send(scimError(404, "Group not found"));
      }

      const parsed = parseScimBody(scimGroupBody, request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      const body = parsed.data;
      const displayName = body.displayName?.trim();

      const isDefaultTeam = id === schema.DEFAULT_TEAM_ID || existing.name === "Default";
      if (isDefaultTeam && body.members !== undefined) {
        request.log.warn({ teamId: id }, "Attempted to modify Default team members via PUT");
        return reply
          .status(400)
          .send(scimError(400, "Cannot remove members from the Default team"));
      }

      if (body.displayName !== undefined && !displayName) {
        return reply.status(400).send(scimError(400, "displayName cannot be empty"));
      }
      // RFC 7643 2.5 treats null and an empty array as the same state, and PUT
      // replaces, so null clears the group, as it does on POST. Anything else
      // that isn't an array was refused by the schema above, before anything
      // writes: iterating it used to throw after the rename and the move-out
      // had committed (#1682).
      const members = body.members === null ? [] : body.members;
      const renames = displayName !== undefined && displayName !== existing.name;
      if (renames) {
        // Check for name conflict
        const [conflict] = await db
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.name, displayName));
        if (conflict && conflict.id !== id) {
          return reply.status(409).send(scimError(409, "Group name already taken", "uniqueness"));
        }
      }

      const sync = emptyMemberSync();

      // All or nothing. The rename and both membership steps used to write
      // straight to the database, so a failure after the rename left the
      // group renamed and emptied behind a 500 (#1682). Lock the team row
      // first so a concurrent delete or rename to Default is caught before
      // any member writes run (#3300).
      type PutOutcome =
        | "not-found"
        | {
            updatedTeam: typeof schema.teams.$inferSelect;
            teamMembers: Array<{ id: string; username: string }>;
          };
      let outcome: PutOutcome;
      try {
        outcome = await db.transaction(async (tx) => {
          const [locked] = await tx
            .select()
            .from(schema.teams)
            .where(eq(schema.teams.id, id))
            .for("update");
          if (!locked) {
            return "not-found" as const;
          }
          if (
            (id === schema.DEFAULT_TEAM_ID || locked.name === "Default") &&
            body.members !== undefined
          ) {
            throw new DefaultTeamMemberRemovalError();
          }

          let updatedTeam = locked;
          if (displayName !== undefined && displayName !== locked.name) {
            await tx.update(schema.teams).set({ name: displayName }).where(eq(schema.teams.id, id));
            updatedTeam = { ...locked, name: displayName };
          }

          // Replace membership: remove all current members, add new ones
          if (members !== undefined) {
            if (id === schema.DEFAULT_TEAM_ID || updatedTeam.name === "Default") {
              throw new DefaultTeamMemberRemovalError();
            }
            // Move current members out to the Default team, on record
            await removeMembers(tx, id, undefined, sync);

            // Add new members
            await addMembers(tx, id, members, sync);
          }

          const teamMembers = await tx
            .select({ id: schema.users.id, username: schema.users.username })
            .from(schema.users)
            .where(and(eq(schema.users.team, id), ne(schema.users.id, ANONYMOUS_USER_ID)));
          return { updatedTeam, teamMembers };
        });
      } catch (err) {
        if (err instanceof DefaultTeamMemberRemovalError) {
          request.log.warn({ teamId: id }, "Attempted to modify Default team members via PUT");
          return reply
            .status(400)
            .send(scimError(400, "Cannot remove members from the Default team"));
        }
        // The pre-check can't close the race: two concurrent renames onto
        // the same displayName both pass it before either UPDATE commits
        // (issue #968), so the loser's 23505 maps to the pre-check's 409.
        const conflict = groupWriteConflict(err, request.log, id);
        if (conflict) return reply.status(409).send(conflict);
        throw err;
      }

      if (outcome === "not-found") {
        return reply.status(404).send(scimError(404, "Group not found"));
      }

      const { updatedTeam, teamMembers } = outcome;
      const settled = settleMemberSync(sync, teamMembers);
      warnMemberSync(request.log, id, "replaced", settled);

      await auditLog(
        request.log,
        "SCIM_GROUP_SYNCED",
        {
          teamId: id,
          teamName: updatedTeam.name,
          action: "replaced",
          memberCount: teamMembers.length,
          ...memberSyncDetails(settled),
        },
        request.ip,
        request.id,
      );
      await auditSourceTeams(request.log, id, settled, request.ip, request.id);

      return reply.send(toScimGroup(updatedTeam, teamMembers));
    },
  );

  // PATCH /api/v1/scim/v2/Groups/:id -- update members
  app.patch(
    "/api/v1/scim/v2/Groups/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;
      const [existing] = await db.select().from(schema.teams).where(eq(schema.teams.id, id));

      if (!existing) {
        return reply.status(404).send(scimError(404, "Group not found"));
      }

      const parsed = parseScimPatch(request.body);
      if (!parsed.ok) return scimInvalid(request, reply, parsed);
      // Every value checked before any operation writes, with members always
      // a list (#1511).
      const normalized = normalizeGroupOps(parsed.data.Operations);
      if (!normalized.ok) return scimInvalid(request, reply, normalized);
      const operations = normalized.data;

      // Reject rather than skip an empty rename: a silent no-op leaves the IdP
      // thinking it applied while the team keeps its old name (#988). Checked
      // before any operation writes, so nothing is half-applied.
      const emptyRename = operations.some((op) => isGroupRename(op) && !groupRenameTarget(op));
      if (emptyRename) {
        return reply.status(400).send(scimError(400, "displayName cannot be empty"));
      }

      const isDefaultTeam = id === schema.DEFAULT_TEAM_ID || existing.name === "Default";
      const hasMemberRemoval = operations.some(
        (op) =>
          op.path === "members" &&
          (op.op.toLowerCase() === "remove" || op.op.toLowerCase() === "replace"),
      );
      if (isDefaultTeam && hasMemberRemoval) {
        request.log.warn({ teamId: id }, "Attempted to remove members from Default team via PATCH");
        return reply
          .status(400)
          .send(scimError(400, "Cannot remove members from the Default team"));
      }

      const sync = emptyMemberSync();

      // All or nothing. Each operation used to write straight to the database,
      // so member changes from earlier operations stayed committed when a
      // later rename collided, while the IdP read the error as the whole
      // request rejected (#1543). Lock the team row first so a concurrent
      // delete or rename to Default is caught before any member writes run
      // (#3300).
      type PatchOutcome =
        | "not-found"
        | {
            updatedTeam: typeof schema.teams.$inferSelect;
            teamMembers: Array<{ id: string; username: string }>;
          };
      let outcome: PatchOutcome;
      try {
        outcome = await db.transaction(async (tx) => {
          const [locked] = await tx
            .select()
            .from(schema.teams)
            .where(eq(schema.teams.id, id))
            .for("update");
          if (!locked) {
            return "not-found" as const;
          }
          if ((id === schema.DEFAULT_TEAM_ID || locked.name === "Default") && hasMemberRemoval) {
            throw new DefaultTeamMemberRemovalError();
          }

          let updatedTeam = locked;
          for (const op of operations) {
            const opType = op.op.toLowerCase();

            if (opType === "add" && op.path === "members") {
              await addMembers(tx, id, op.value as ScimMember[], sync);
            } else if (opType === "remove" && op.path === "members") {
              if (id === schema.DEFAULT_TEAM_ID || updatedTeam.name === "Default") {
                throw new DefaultTeamMemberRemovalError();
              }
              // Removed members go to the Default team, on record. A member
              // list removes those; no list removes every member
              // (RFC 7644 3.5.2.2).
              const listed = (op.value as ScimMember[] | undefined)?.map((member) => member.value);
              await removeMembers(tx, id, listed, sync);
            } else if (opType === "replace") {
              if (isGroupRename(op)) {
                const nextName = groupRenameTarget(op);
                await tx
                  .update(schema.teams)
                  .set({ name: nextName })
                  .where(eq(schema.teams.id, id));
                updatedTeam = { ...updatedTeam, name: nextName };
              } else if (op.path === "members") {
                if (id === schema.DEFAULT_TEAM_ID || updatedTeam.name === "Default") {
                  throw new DefaultTeamMemberRemovalError();
                }
                // Full member replacement
                const members = op.value as ScimMember[];

                // Remove all current members, on record
                await removeMembers(tx, id, undefined, sync);

                // Add new members
                await addMembers(tx, id, members, sync);
              }
            }
          }

          const teamMembers = await tx
            .select({ id: schema.users.id, username: schema.users.username })
            .from(schema.users)
            .where(and(eq(schema.users.team, id), ne(schema.users.id, ANONYMOUS_USER_ID)));
          return { updatedTeam, teamMembers };
        });
      } catch (err) {
        if (err instanceof DefaultTeamMemberRemovalError) {
          request.log.warn(
            { teamId: id },
            "Attempted to remove members from Default team via PATCH",
          );
          return reply
            .status(400)
            .send(scimError(400, "Cannot remove members from the Default team"));
        }
        // No conflict pre-check on the rename path, so before issue #968 a
        // rename onto a taken name surfaced the 23505 as a 500.
        const conflict = groupWriteConflict(err, request.log, id);
        if (conflict) return reply.status(409).send(conflict);
        throw err;
      }

      if (outcome === "not-found") {
        return reply.status(404).send(scimError(404, "Group not found"));
      }

      const { updatedTeam, teamMembers } = outcome;
      const settled = settleMemberSync(sync, teamMembers);
      warnMemberSync(request.log, id, "patched", settled);

      await auditLog(
        request.log,
        "SCIM_GROUP_SYNCED",
        {
          teamId: id,
          teamName: updatedTeam.name,
          action: "patched",
          memberCount: teamMembers.length,
          ...memberSyncDetails(settled),
        },
        request.ip,
        request.id,
      );
      await auditSourceTeams(request.log, id, settled, request.ip, request.id);

      return reply.send(toScimGroup(updatedTeam, teamMembers));
    },
  );

  // DELETE /api/v1/scim/v2/Groups/:id -- delete team
  app.delete(
    "/api/v1/scim/v2/Groups/:id",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      if (!(await scimAuth(request, reply))) return reply;
      if (!(await requireScimFeature(reply))) return reply;

      const { id } = request.params;

      // Lock the team row before checking its name and moving its members
      // (#2922), and keep the member move and team delete in one transaction so
      // a failed delete never leaves the group emptied (#2914). POST
      // /api/auth/register and PUT /api/auth/users/:id take FOR SHARE on
      // schema.teams before writing schema.users (#2646), so taking FOR UPDATE
      // here serializes group deletion against member assignment, renames, and
      // concurrent deletes in teams -> users order.
      const removed = await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.id, id))
          .for("update");
        if (!locked) {
          return "not-found" as const;
        }
        if (id === schema.DEFAULT_TEAM_ID || locked.name === "Default") {
          return "default-team" as const;
        }

        const [defaultTeam] = await tx
          .select()
          .from(schema.teams)
          .where(eq(schema.teams.name, "Default"));
        const fallbackTeamId = defaultTeam?.id ?? "default-team-00000000";

        await tx
          .update(schema.users)
          .set({ team: fallbackTeamId, updatedAt: new Date() })
          .where(eq(schema.users.team, id));

        await tx.delete(schema.teams).where(eq(schema.teams.id, id));
        return locked;
      });

      if (removed === "not-found") {
        return reply.status(404).send(scimError(404, "Group not found"));
      }
      if (removed === "default-team") {
        request.log.warn({ teamId: id }, "Attempted to delete the Default team");
        return reply.status(400).send(scimError(400, "Cannot delete the Default team"));
      }

      await auditLog(
        request.log,
        "SCIM_GROUP_SYNCED",
        {
          teamId: id,
          teamName: removed.name,
          action: "deleted",
        },
        request.ip,
        request.id,
      );

      return reply.status(204).send();
    },
  );
}

// ── SCIM Schema Definitions ──────────────────────────────────────

function userSchema() {
  return {
    id: "urn:ietf:params:scim:schemas:core:2.0:User",
    name: "User",
    description: "User Account",
    attributes: [
      {
        name: "userName",
        type: "string",
        multiValued: false,
        required: true,
        mutability: "readWrite",
        uniqueness: "server",
      },
      {
        name: "emails",
        type: "complex",
        multiValued: true,
        required: false,
        mutability: "readWrite",
        subAttributes: [
          { name: "value", type: "string", mutability: "readWrite" },
          { name: "primary", type: "boolean", mutability: "readWrite" },
        ],
      },
      {
        name: "name",
        type: "complex",
        multiValued: false,
        required: false,
        mutability: "readWrite",
        subAttributes: [{ name: "formatted", type: "string", mutability: "readWrite" }],
      },
      {
        name: "active",
        type: "boolean",
        multiValued: false,
        required: false,
        mutability: "readWrite",
      },
      {
        name: "externalId",
        type: "string",
        multiValued: false,
        required: false,
        mutability: "readWrite",
      },
      {
        name: "groups",
        type: "complex",
        multiValued: true,
        required: false,
        mutability: "readOnly",
        subAttributes: [
          { name: "value", type: "string", mutability: "readOnly" },
          { name: "display", type: "string", mutability: "readOnly" },
        ],
      },
    ],
    meta: {
      resourceType: "Schema",
      location: "/api/v1/scim/v2/Schemas/urn:ietf:params:scim:schemas:core:2.0:User",
    },
  };
}

function groupSchema() {
  return {
    id: "urn:ietf:params:scim:schemas:core:2.0:Group",
    name: "Group",
    description: "Group",
    attributes: [
      {
        name: "displayName",
        type: "string",
        multiValued: false,
        required: true,
        mutability: "readWrite",
      },
      {
        name: "members",
        type: "complex",
        multiValued: true,
        required: false,
        mutability: "readWrite",
        subAttributes: [
          { name: "value", type: "string", mutability: "readWrite" },
          { name: "display", type: "string", mutability: "readOnly" },
        ],
      },
    ],
    meta: {
      resourceType: "Schema",
      location: "/api/v1/scim/v2/Schemas/urn:ietf:params:scim:schemas:core:2.0:Group",
    },
  };
}
