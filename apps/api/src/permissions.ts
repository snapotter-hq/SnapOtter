import type { Permission, Role } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { db, schema } from "./db/index.js";
import { isEnterpriseFeatureEnabled } from "./lib/enterprise-feature.js";
import { FILE_LIBRARY_DISABLED_CODE, isFileLibraryEnabledFor } from "./lib/file-library.js";
import { resolveCanonicalToolId } from "./lib/pool.js";
import { type AuthUser, getAuthUser } from "./plugins/auth.js";

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: [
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
  editor: [
    "tools:use",
    "files:own",
    "files:all",
    "apikeys:own",
    "pipelines:own",
    "pipelines:all",
    "settings:read",
  ],
  user: ["tools:use", "files:own", "apikeys:own", "pipelines:own", "settings:read"],
};

export const ROLE_HIERARCHY: Record<Role, number> = {
  admin: 3,
  editor: 2,
  user: 1,
};

export interface RoleToolPermissions {
  mode: string;
  allowed: string[];
}

interface ValidRoleToolPermissions extends RoleToolPermissions {
  mode: "category" | "tool";
}

interface RoleDefinition {
  permissions: Permission[];
  toolPermissions: ValidRoleToolPermissions | null;
}

function isValidRoleToolPermissions(value: unknown): value is ValidRoleToolPermissions | null {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;

  const candidate = value as Record<string, unknown>;
  return (
    (candidate.mode === "category" || candidate.mode === "tool") &&
    Array.isArray(candidate.allowed) &&
    candidate.allowed.every((allowed) => typeof allowed === "string")
  );
}

type RoleQueryRunner = Pick<typeof db, "select">;

async function getRoleDefinition(
  role: string,
  conn: RoleQueryRunner = db,
): Promise<RoleDefinition | null> {
  if (isDisabledRole(role)) return null;
  if (role in ROLE_PERMISSIONS) {
    return {
      permissions: ROLE_PERMISSIONS[role as Role],
      toolPermissions: null,
    };
  }

  const [customRole] = await conn
    .select({
      permissions: schema.roles.permissions,
      toolPermissions: schema.roles.toolPermissions,
    })
    .from(schema.roles)
    .where(eq(schema.roles.name, role))
    .limit(1);
  if (!customRole) return null;
  if (!isValidRoleToolPermissions(customRole.toolPermissions)) return null;

  return {
    permissions: customRole.permissions as Permission[],
    toolPermissions: customRole.toolPermissions,
  };
}

export async function getPermissions(
  role: Role | string,
  conn: RoleQueryRunner = db,
): Promise<Permission[]> {
  if (typeof role !== "string") return [];
  return (await getRoleDefinition(role, conn))?.permissions ?? [];
}

export async function hasPermission(
  role: Role | string,
  permission: Permission,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  return (await getPermissions(role, conn)).includes(permission);
}

export async function hasEffectivePermission(
  user: AuthUser,
  permission: Permission,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (!(await hasPermission(user.role, permission, conn))) return false;
  if (user.apiKeyPermissions) {
    return user.apiKeyPermissions.includes(permission);
  }
  return true;
}

export function isDisabledRole(role: string | null | undefined): boolean {
  return role === "disabled" || role?.startsWith("disabled:") === true;
}

export async function getEffectivePermissions(
  user: AuthUser,
  conn: RoleQueryRunner = db,
): Promise<Permission[]> {
  const rolePermissions = await getPermissions(user.role, conn);
  if (!user.apiKeyPermissions) return rolePermissions;

  const scoped = new Set(user.apiKeyPermissions);
  return rolePermissions.filter((permission) => scoped.has(permission));
}

export async function permissionsNotHeldBy(
  user: AuthUser,
  requestedPermissions: string[],
  conn: RoleQueryRunner = db,
): Promise<string[]> {
  const effectivePermissions = new Set(await getEffectivePermissions(user, conn));
  return requestedPermissions.filter(
    (permission) => !effectivePermissions.has(permission as Permission),
  );
}

function getRoleLevel(role: string): number {
  return ROLE_HIERARCHY[role as Role] ?? 0;
}

function normalizeManagedRole(role: string): string {
  let managedRole = role;
  while (managedRole.startsWith("disabled:")) {
    managedRole = managedRole.slice("disabled:".length);
  }

  // Legacy bare markers and malformed empty/nested markers have lost their
  // original authority context. Treat them as admin so target checks fail
  // closed for every non-admin actor.
  return managedRole && managedRole !== "disabled" ? managedRole : "admin";
}

async function isPerToolPermissionEnforced(): Promise<boolean> {
  return isEnterpriseFeatureEnabled("per_tool_permissions");
}

async function toolPermissionAllows(
  toolPermissions: RoleToolPermissions | null,
  toolId: string,
  perToolPermissionEnforced: boolean,
): Promise<boolean> {
  if (!toolPermissions) return true;

  const canonicalId = resolveCanonicalToolId(toolId);

  if (toolPermissions.mode === "category") {
    const { TOOLS } = await import("@snapotter/shared");
    const tool = TOOLS.find((candidate) => candidate.id === canonicalId);
    if (!tool) return false;
    return toolPermissions.allowed.includes(tool.modality ?? tool.category);
  }

  if (toolPermissions.mode === "tool") {
    // Preserve the historical graceful degradation behavior: without the
    // enterprise feature, per-tool restrictions behave as unrestricted.
    if (!perToolPermissionEnforced) return true;
    return (
      toolPermissions.allowed.includes(canonicalId) || toolPermissions.allowed.includes(toolId)
    );
  }

  return true;
}

async function isToolScopeContained(
  actorToolPermissions: RoleToolPermissions | null,
  targetToolPermissions: RoleToolPermissions | null,
): Promise<boolean> {
  if (!actorToolPermissions) return true;

  const perToolPermissionEnforced = await isPerToolPermissionEnforced();
  if (actorToolPermissions.mode === "tool" && !perToolPermissionEnforced) return true;
  if (!targetToolPermissions) return false;
  if (targetToolPermissions.mode === "tool" && !perToolPermissionEnforced) return false;

  const actorMode = actorToolPermissions.mode;
  const targetMode = targetToolPermissions.mode;
  const validModes = new Set(["category", "tool"]);
  if (!validModes.has(actorMode)) return true;
  if (!validModes.has(targetMode)) return false;

  if (actorMode === targetMode) {
    const actorAllowed = new Set(actorToolPermissions.allowed);
    if (actorMode === "tool") {
      return targetToolPermissions.allowed.every(
        (allowed) => actorAllowed.has(allowed) || actorAllowed.has(resolveCanonicalToolId(allowed)),
      );
    }
    return targetToolPermissions.allowed.every((allowed) => actorAllowed.has(allowed));
  }

  // A category grant is open-ended: future tools in that category are also
  // allowed. A finite per-tool allowlist therefore cannot contain it safely.
  if (targetMode === "category") return false;

  const { TOOLS } = await import("@snapotter/shared");
  const actorAllowed = new Set(actorToolPermissions.allowed);
  return targetToolPermissions.allowed.every((toolId) => {
    const canonicalId = resolveCanonicalToolId(toolId);
    const tool = TOOLS.find((candidate) => candidate.id === canonicalId);
    return tool ? actorAllowed.has(tool.modality ?? tool.category) : false;
  });
}

async function canControlRoleDefinition(
  actor: AuthUser,
  targetRole: string,
  targetDefinition: RoleDefinition,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (isDisabledRole(actor.role)) return false;
  if (getRoleLevel(targetRole) > getRoleLevel(actor.role)) return false;

  const actorDefinition = await getRoleDefinition(actor.role, conn);
  if (!actorDefinition) return false;

  const actorPermissions = new Set(
    actor.apiKeyPermissions
      ? actorDefinition.permissions.filter((permission) =>
          actor.apiKeyPermissions?.includes(permission),
        )
      : actorDefinition.permissions,
  );
  if (!targetDefinition.permissions.every((permission) => actorPermissions.has(permission))) {
    return false;
  }

  if (
    targetDefinition.permissions.includes("tools:use") &&
    !(await isToolScopeContained(actorDefinition.toolPermissions, targetDefinition.toolPermissions))
  ) {
    return false;
  }

  return true;
}

export async function canAssignRole(
  actor: AuthUser,
  targetRole: string,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (isDisabledRole(targetRole)) return false;
  const targetDefinition = await getRoleDefinition(targetRole, conn);
  if (!targetDefinition || targetDefinition.permissions.length === 0) return false;

  return canControlRoleDefinition(actor, targetRole, targetDefinition, conn);
}

export async function canManageTargetRole(
  actor: AuthUser,
  targetRole: string,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  const managedRole = normalizeManagedRole(targetRole);
  const targetDefinition = await getRoleDefinition(managedRole, conn);
  if (!targetDefinition) return false;

  return canManageRoleDefinition(
    actor,
    managedRole,
    targetDefinition.permissions,
    targetDefinition.toolPermissions,
    conn,
  );
}

export async function canManageRoleDefinition(
  actor: AuthUser,
  targetRole: string,
  permissions: readonly string[],
  toolPermissions: RoleToolPermissions | null,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (!isValidRoleToolPermissions(toolPermissions)) return false;
  return canControlRoleDefinition(
    actor,
    targetRole,
    {
      permissions: permissions as Permission[],
      toolPermissions,
    },
    conn,
  );
}

export async function canGrantRoleDefinition(
  actor: AuthUser,
  permissions: readonly string[],
  toolPermissions: RoleToolPermissions | null,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (!isValidRoleToolPermissions(toolPermissions)) return false;
  return canControlRoleDefinition(
    actor,
    "custom",
    {
      permissions: permissions as Permission[],
      toolPermissions,
    },
    conn,
  );
}

/**
 * Global authority is reserved for the built-in admin role with its complete
 * effective permission set. API-key scopes are part of the containment check,
 * so a key that omits any admin permission cannot cross this boundary.
 */
export async function isFullEffectiveAdmin(
  actor: AuthUser,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (actor.role !== "admin") return false;
  return canManageTargetRole(actor, "admin", conn);
}

export async function requireFullAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = getAuthUser(request);
  if (!user) {
    reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
    return null;
  }
  if (!(await isFullEffectiveAdmin(user))) {
    reply.status(403).send({
      error: "Full administrator authority required",
      code: "ESCALATION_DENIED",
    });
    return null;
  }
  return user;
}

export function requirePermission(
  permission: Permission,
): (request: FastifyRequest, reply: FastifyReply) => Promise<AuthUser | null> {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const user = getAuthUser(request);
    if (!user) {
      reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
      return null;
    }
    if (!(await hasEffectivePermission(user, permission))) {
      reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
      return null;
    }
    return user;
  };
}

export async function hasToolAccess(
  role: string,
  toolId: string,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  const roleDefinition = await getRoleDefinition(role, conn);
  if (!roleDefinition) return false;
  if (!roleDefinition.toolPermissions) return true;

  return toolPermissionAllows(
    roleDefinition.toolPermissions,
    toolId,
    roleDefinition.toolPermissions.mode === "tool" ? await isPerToolPermissionEnforced() : false,
  );
}

export async function hasEffectiveToolAccess(
  user: AuthUser,
  toolId: string,
  conn: RoleQueryRunner = db,
): Promise<boolean> {
  if (!(await hasEffectivePermission(user, "tools:use", conn))) return false;
  return hasToolAccess(user.role, toolId, conn);
}

export async function requireToolAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  toolId: string,
): Promise<AuthUser | null> {
  const user = getAuthUser(request);
  if (!user) {
    reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
    return null;
  }

  if (!(await hasEffectiveToolAccess(user, toolId))) {
    reply.status(403).send({ error: "You don't have permission to use this tool" });
    return null;
  }

  return user;
}

/**
 * Gate the file routes on the file permissions.
 *
 * Either grant is enough: `files:all` is the broader one, so a holder of it is
 * never locked out for lacking `files:own`. This is the same rule
 * `requireApiKeyManagement` in routes/api-keys.ts already applies to the
 * identical apikeys:own / apikeys:all pair, and the roles editor presents Files
 * and API Keys as the same shape of group.
 *
 * Runs before the resource is resolved so a caller without the permission gets
 * 403 rather than a 404 that would confirm whether an id exists.
 *
 * Lives here rather than in routes/user-files.ts because /api/v1/upload needs the
 * same gate and is registered outside that module.
 *
 * See SEC-20260726-C01.
 */
export async function requireFileAccess(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = getAuthUser(request);
  if (!user) {
    reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
    return null;
  }

  if (
    !(await hasEffectivePermission(user, "files:own")) &&
    !(await hasEffectivePermission(user, "files:all"))
  ) {
    reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }

  return user;
}

/**
 * Gate the library routes on the library being available at all. A no-login
 * instance with a restricted anonymous role has no library because every
 * visitor is the same synthetic user (#778). The check runs before the resource
 * is resolved, so a caller never learns whether an id exists.
 */
export async function requireLibraryAccess(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = await requireFileAccess(request, reply);
  if (!user) return null;

  if (!isFileLibraryEnabledFor(user)) {
    reply.status(403).send({
      error: "The file library is disabled on this instance",
      code: FILE_LIBRARY_DISABLED_CODE,
    });
    return null;
  }

  return user;
}

export async function requireOwnershipOrPermission(
  request: FastifyRequest,
  reply: FastifyReply,
  resourceUserId: string | null,
  allPermission: Permission,
): Promise<AuthUser | null> {
  const user = getAuthUser(request);
  if (!user) {
    reply.status(401).send({ error: "Authentication required", code: "AUTH_REQUIRED" });
    return null;
  }
  if (resourceUserId !== user.id && !(await hasEffectivePermission(user, allPermission))) {
    reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }
  return user;
}
