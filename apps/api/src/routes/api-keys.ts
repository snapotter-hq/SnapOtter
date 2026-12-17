/**
 * API Key management routes.
 *
 * POST   /api/v1/api-keys: Generate a new API key
 * GET    /api/v1/api-keys: List the current user's API keys
 * DELETE /api/v1/api-keys/:id: Delete an API key
 */
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { auditFromRequest } from "../lib/audit.js";
import { rateLimitMax } from "../lib/rate-limit-max.js";
import { API_KEYS_DISABLED_CODE, isRestrictedNoLoginInstance } from "../lib/shared-surfaces.js";
import { isStorableJson } from "../lib/storable-json.js";
import {
  getEffectivePermissions,
  hasEffectivePermission,
  permissionsNotHeldBy,
} from "../permissions.js";
import { type AuthUser, computeKeyPrefix, hashPassword, requireAuth } from "../plugins/auth.js";

// Per-route cap on the API-key management endpoints. Defaults to 30/min as an
// anti-abuse guard; raised via env in the e2e suite, where many api-keys specs
// hit the list endpoint in quick succession on a shared IP.
const API_KEYS_RATE_LIMIT = {
  max: rateLimitMax(env.API_KEYS_RATE_LIMIT_PER_MIN),
  timeWindow: "1 minute",
};

export const createApiKeySchema = z.object({
  name: z.string().max(100, "Key name must be 100 characters or fewer").optional(),
  permissions: z.array(z.string()).optional(),
  expiresAt: z.string().optional(),
});

export function validateExpiresAt(
  dateStr: string,
): { valid: true; date: Date } | { valid: false; error: string } {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) {
    return { valid: false, error: "Invalid expiresAt date" };
  }
  if (parsed <= new Date()) {
    return { valid: false, error: "expiresAt must be in the future" };
  }
  return { valid: true, date: parsed };
}

export function serializeApiKeyRow(k: {
  id: string;
  name: string;
  keyPrefix: string | null;
  permissions: string[] | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
}) {
  return {
    id: k.id,
    name: k.name,
    prefix: k.keyPrefix ?? "",
    permissions: k.permissions ?? null,
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    expiresAt: k.expiresAt?.toISOString() ?? null,
  };
}

async function requireApiKeyManagement(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = requireAuth(request, reply);
  if (!user) return null;

  if (isRestrictedNoLoginInstance()) {
    reply.status(403).send({
      error: "API keys are disabled on this instance",
      code: API_KEYS_DISABLED_CODE,
    });
    return null;
  }

  if (
    !(await hasEffectivePermission(user, "apikeys:own")) &&
    !(await hasEffectivePermission(user, "apikeys:all"))
  ) {
    reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }

  return user;
}

export async function deriveApiKeyPermissionsForCreate(
  user: AuthUser,
  requestedPermissions?: string[],
): Promise<{ permissions: string[] | null; invalid: string[] }> {
  if (requestedPermissions !== undefined) {
    const invalid = await permissionsNotHeldBy(user, requestedPermissions);
    return {
      permissions: requestedPermissions.length > 0 ? requestedPermissions : [],
      invalid,
    };
  }

  if (user.apiKeyPermissions) {
    return { permissions: await getEffectivePermissions(user), invalid: [] };
  }

  return { permissions: null, invalid: [] };
}

export async function apiKeyRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/v1/api-keys: Generate a new API key
  app.post(
    "/api/v1/api-keys",
    { config: { rateLimit: API_KEYS_RATE_LIMIT } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await requireApiKeyManagement(request, reply);
      if (!user) return reply;

      const parsed = createApiKeySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({
          error: parsed.error.issues.map((i) => i.message).join("; "),
          code: "VALIDATION_ERROR",
        });
      }
      const body = parsed.data;
      if (!isStorableJson(body)) {
        return reply.status(400).send({
          error: "API key fields can't contain NUL characters or unpaired surrogates",
          code: "VALIDATION_ERROR",
        });
      }
      const name = body.name?.trim() || "Default API Key";

      const scoped = await deriveApiKeyPermissionsForCreate(user, body.permissions);
      if (scoped.invalid.length > 0) {
        return reply.status(400).send({
          error: `Cannot scope key with permissions you don't have: ${scoped.invalid.join(", ")}`,
          code: "VALIDATION_ERROR",
        });
      }

      let expiresAt: Date | null = null;
      if (body.expiresAt) {
        const expiryCheck = validateExpiresAt(body.expiresAt);
        if (!expiryCheck.valid) {
          return reply.status(400).send({ error: expiryCheck.error, code: "VALIDATION_ERROR" });
        }
        expiresAt = expiryCheck.date;
      }

      // Generate a raw API key: "si_" prefix + 48 random bytes as hex
      const rawKey = `si_${randomBytes(48).toString("hex")}`;
      const keyHash = await hashPassword(rawKey);
      const keyPrefix = computeKeyPrefix(rawKey);
      const id = randomUUID();

      await db.insert(schema.apiKeys).values({
        id,
        userId: user.id,
        keyHash,
        keyPrefix,
        name,
        permissions: scoped.permissions,
        expiresAt,
      });

      await auditFromRequest(request)("API_KEY_CREATED", {
        userId: user.id,
        username: user.username,
        keyId: id,
        keyName: name,
      });

      // Return the raw key ONCE; it cannot be retrieved again
      return reply.status(201).send({
        id,
        key: rawKey,
        name,
        permissions: scoped.permissions,
        expiresAt: expiresAt?.toISOString() ?? null,
        createdAt: new Date().toISOString(),
      });
    },
  );

  // GET /api/v1/api-keys: List user's API keys (never returns the key itself)
  app.get(
    "/api/v1/api-keys",
    { config: { rateLimit: API_KEYS_RATE_LIMIT } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = await requireApiKeyManagement(request, reply);
      if (!user) return reply;

      const selectFields = {
        id: schema.apiKeys.id,
        name: schema.apiKeys.name,
        keyPrefix: schema.apiKeys.keyPrefix,
        permissions: schema.apiKeys.permissions,
        createdAt: schema.apiKeys.createdAt,
        lastUsedAt: schema.apiKeys.lastUsedAt,
        expiresAt: schema.apiKeys.expiresAt,
      };
      const keys = (await hasEffectivePermission(user, "apikeys:all"))
        ? await db.select(selectFields).from(schema.apiKeys)
        : await db
            .select(selectFields)
            .from(schema.apiKeys)
            .where(eq(schema.apiKeys.userId, user.id));

      return reply.send({
        apiKeys: keys.map(serializeApiKeyRow),
      });
    },
  );

  // DELETE /api/v1/api-keys/:id: Delete an API key
  app.delete(
    "/api/v1/api-keys/:id",
    { config: { rateLimit: API_KEYS_RATE_LIMIT } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireApiKeyManagement(request, reply);
      if (!user) return reply;

      const { id } = request.params;

      // Ensure the key belongs to the requesting user
      const [existing] = await db
        .select()
        .from(schema.apiKeys)
        .where(and(eq(schema.apiKeys.id, id), eq(schema.apiKeys.userId, user.id)));

      if (!existing) {
        return reply.status(404).send({
          error: "API key not found",
          code: "NOT_FOUND",
        });
      }

      await db.delete(schema.apiKeys).where(eq(schema.apiKeys.id, id));

      await auditFromRequest(request)("API_KEY_DELETED", {
        userId: user.id,
        username: user.username,
        keyId: id,
      });

      return reply.send({ ok: true });
    },
  );

  app.log.info("API key routes registered");
}
