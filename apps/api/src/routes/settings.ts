/**
 * Application settings routes (key-value store).
 *
 * GET  /api/v1/settings: Get all settings as a key-value object
 * PUT  /api/v1/settings: Save settings (admin only)
 * GET  /api/v1/settings/:key: Get a specific setting
 */

import { SafeError } from "@snapotter/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { auditFromRequest } from "../lib/audit.js";
import { decryptSettingWithRotation, encrypt } from "../lib/encryption.js";
import { reportError } from "../lib/error-report.js";
import {
  getSettingPolicy,
  prepareSetting,
  type SettingAuthority,
  validateSettingsRuntimeConstraints,
} from "../lib/settings-policy.js";
import {
  getEffectivePermissions,
  isFullEffectiveAdmin,
  requirePermission,
} from "../permissions.js";

export const settingsBodySchema = z.record(z.string().min(1), z.unknown());

export const HTML_TAG_PATTERN = /<[a-z/!?][^>]*>/i;

async function encryptIfSensitive(key: string, value: string): Promise<string> {
  if (!env.DATA_ENCRYPTION_KEY || !getSettingPolicy(key)?.encrypted) return value;
  return encrypt(value, env.DATA_ENCRYPTION_KEY);
}

function hasSettingAuthority(
  authority: SettingAuthority,
  effectivePermissions: ReadonlySet<string>,
  fullAdmin: boolean,
): boolean {
  if (authority === "none") return false;
  if (authority === "full-admin") return fullAdmin;
  return effectivePermissions.has(authority);
}

async function decryptIfNeeded(
  request: FastifyRequest,
  key: string,
  value: string,
): Promise<string | null> {
  const decrypted = await decryptSettingWithRotation(value);
  if (decrypted === null) {
    request.log.error(
      { key },
      "settings: stored setting could not be decrypted; check DATA_ENCRYPTION_KEY and DATA_ENCRYPTION_KEY_PREVIOUS",
    );
    void reportError(
      new SafeError("Failed to decrypt setting", {
        kind: "operational",
        code: "SETTING_DECRYPTION_FAILED",
        statusCode: 500,
      }),
      {
        source: "http",
        route: request.routeOptions?.url,
        method: request.method,
        statusCode: 500,
        subsystem: "settings",
      },
    );
    return null;
  }
  if (decrypted.reencrypted) {
    await db
      .update(schema.settings)
      .set({ value: decrypted.reencrypted, updatedAt: new Date() })
      .where(and(eq(schema.settings.key, key), eq(schema.settings.value, value)));
  }
  return decrypted.value;
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/v1/settings: Get all settings as a key-value object
  //
  // The read has no route-level limit. Registering one replaces the global
  // RATE_LIMIT_PER_MIN limiter in index.ts for this route, which pinned a
  // 300/min cap that ignored the operator setting and 429'd normal page
  // loads (#5418). Writes below keep their tighter route limit.
  app.get("/api/v1/settings", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requirePermission("settings:read")(request, reply);
    if (!user) return reply;

    const effectivePermissions = new Set<string>(await getEffectivePermissions(user));
    const fullAdmin = await isFullEffectiveAdmin(user);
    const rows = await db.select().from(schema.settings);

    const settings: Record<string, string> = {};
    for (const row of rows) {
      const policy = getSettingPolicy(row.key);
      if (!policy || !hasSettingAuthority(policy.read, effectivePermissions, fullAdmin)) continue;
      if (policy.storageKey && policy.storageKey !== row.key) continue;
      if (policy.redacted) {
        settings[row.key] = "********";
        continue;
      }
      const decrypted = await decryptIfNeeded(request, row.key, row.value);
      if (decrypted === null) continue;
      settings[row.key] = decrypted;
    }

    // A synthetic flag read by the web UI, never stored or writable. Omitted
    // when off so the settings map stays equal to the stored rows.
    if (env.DISABLE_AI_TOOLS) {
      settings.disableAiTools = "true";
    }

    return reply.send({ settings });
  });

  // PUT /api/v1/settings: Save settings (admin only)
  const updateSettings = async (request: FastifyRequest, reply: FastifyReply) => {
    const admin = await requirePermission("settings:write")(request, reply);
    if (!admin) return reply;

    const parsed = settingsBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: "Request body must be a JSON object with key-value pairs",
        code: "VALIDATION_ERROR",
      });
    }
    const body = parsed.data;
    const effectivePermissions = new Set<string>(await getEffectivePermissions(admin));
    const fullAdmin = await isFullEffectiveAdmin(admin);

    // Pass 1: validate all entries before writing any
    const entries: Array<{ key: string; strValue: string }> = [];
    const canonicalKeys = new Set<string>();
    const maskedKeys = new Set<string>();

    for (const [requestedKey, value] of Object.entries(body)) {
      if (typeof requestedKey !== "string" || requestedKey.length === 0) continue;
      const rawValue = typeof value === "string" ? value : (JSON.stringify(value) ?? "");

      if (HTML_TAG_PATTERN.test(requestedKey) || HTML_TAG_PATTERN.test(rawValue)) {
        return reply.status(400).send({
          error: "Settings keys and values must not contain HTML tags",
          code: "VALIDATION_ERROR",
        });
      }

      const prepared = prepareSetting(requestedKey, value);
      if (!prepared.success) {
        return reply.status(400).send({
          error: prepared.error,
          code: prepared.code,
          // Which setting, so a client can name it in its own language (#1445).
          setting: requestedKey,
          ...(prepared.details ? { details: prepared.details } : {}),
        });
      }

      const { key, value: strValue, policy } = prepared;

      if (policy.write === "none") {
        return reply.status(400).send({
          error: `Setting "${requestedKey}" cannot be modified via the API`,
          code: "READONLY_SETTING",
        });
      }

      if (!hasSettingAuthority(policy.write, effectivePermissions, fullAdmin)) {
        const fullAdminRequired = policy.write === "full-admin";
        return reply.status(403).send({
          error: fullAdminRequired
            ? "Full administrator authority required"
            : `Setting "${requestedKey}" requires ${policy.write}`,
          code: fullAdminRequired ? "ESCALATION_DENIED" : "FORBIDDEN",
        });
      }

      // A redacted secret comes back from GET as the literal mask, so a client that
      // reads settings, edits one field, and saves the whole object echoes the mask
      // back. Treat the mask as "leave this secret unchanged" instead of encrypting
      // and persisting "********", which would destroy the real secret (e.g. the OIDC
      // client secret or SIEM webhook auth, neither of which is read-only).
      if (policy.redacted && strValue === "********") {
        maskedKeys.add(key);
        continue;
      }

      if (canonicalKeys.has(key)) {
        return reply.status(400).send({
          error: `Setting "${requestedKey}" duplicates "${key}" in the same request`,
          code: "VALIDATION_ERROR",
        });
      }
      canonicalKeys.add(key);

      entries.push({ key, strValue });
    }

    // Enforcing MFA requires a licensed enrollment path. Keep this shared with
    // config import so no settings write path can create an unsatisfiable login rule.
    const runtimeValidation = await validateSettingsRuntimeConstraints(
      entries.map(({ key, strValue }) => ({ key, value: strValue })),
    );
    if (!runtimeValidation.success) {
      return reply.status(runtimeValidation.statusCode).send({
        error: runtimeValidation.error,
        code: runtimeValidation.code,
        setting: runtimeValidation.setting,
        ...(runtimeValidation.validationErrors
          ? { validationErrors: runtimeValidation.validationErrors }
          : {}),
      });
    }

    const writesAnalytics = entries.some((e) => e.key === "analyticsEnabled");
    // Read before the write, so a switch from off to on can be told apart from
    // a save that leaves it on.
    const analyticsWasOff =
      writesAnalytics && !(await import("../lib/analytics-gate.js")).analyticsEnabled();

    // Pass 2: write all entries now that all have passed validation
    if (entries.length > 0) {
      const sortedEntries = [...entries].sort((a, b) =>
        a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
      );
      const preparedWrites: Array<{ key: string; storedValue: string }> = [];
      for (const { key, strValue } of sortedEntries) {
        preparedWrites.push({
          key,
          storedValue: await encryptIfSensitive(key, strValue),
        });
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        for (const { key, storedValue } of preparedWrites) {
          await tx
            .insert(schema.settings)
            .values({ key, value: storedValue, updatedAt: now })
            .onConflictDoUpdate({
              target: schema.settings.key,
              set: { value: storedValue, updatedAt: now },
            });
          if (key === "passwordRequireDigit") {
            await tx
              .delete(schema.settings)
              .where(eq(schema.settings.key, "passwordRequireNumber"));
          }
        }
      });

      await auditFromRequest(request)("SETTINGS_UPDATED", {
        adminId: admin.id,
        username: admin.username,
        keys: entries.map((e) => e.key),
      });
    }

    // When a redacted secret is preserved via its mask during key rotation,
    // re-encrypt any existing DATA_ENCRYPTION_KEY_PREVIOUS ciphertext under
    // DATA_ENCRYPTION_KEY (#2852).
    if (maskedKeys.size > 0 && env.DATA_ENCRYPTION_KEY && env.DATA_ENCRYPTION_KEY_PREVIOUS) {
      for (const maskedKey of maskedKeys) {
        if (canonicalKeys.has(maskedKey)) continue;
        const [existingRow] = await db
          .select({ value: schema.settings.value })
          .from(schema.settings)
          .where(eq(schema.settings.key, maskedKey));
        if (!existingRow) continue;
        const decrypted = await decryptSettingWithRotation(existingRow.value);
        if (decrypted === null) {
          request.log.warn(
            { key: maskedKey },
            "settings: preserved secret could not be decrypted for key rotation; check DATA_ENCRYPTION_KEY and DATA_ENCRYPTION_KEY_PREVIOUS",
          );
          continue;
        }
        if (decrypted.reencrypted) {
          await db
            .update(schema.settings)
            .set({ value: decrypted.reencrypted, updatedAt: new Date() })
            .where(
              and(eq(schema.settings.key, maskedKey), eq(schema.settings.value, existingRow.value)),
            );
        }
      }
    }

    if (writesAnalytics) {
      // The setting is already persisted. A Redis hiccup here must not turn a
      // successful save into a 500; the TTL refresh converges replicas anyway.
      try {
        const { refreshAnalyticsGate, publishAnalyticsGateInvalidation } = await import(
          "../lib/analytics-gate.js"
        );
        await refreshAnalyticsGate(); // this replica, immediately
        await publishAnalyticsGateInvalidation(); // all other replicas
      } catch (err) {
        request.log.warn({ err }, "analytics gate invalidation failed (save still applied)");
      }
      // The boot census is dropped while analytics is off, so turning it back
      // on is when this instance gets counted again. The gate decides, so a
      // save that leaves it off sends nothing.
      if (analyticsWasOff && (await import("../lib/analytics-gate.js")).analyticsEnabled()) {
        const { trackInstanceStarted } = await import("../lib/instance-started.js");
        await trackInstanceStarted();
      }
    }

    return reply.send({ ok: true, updatedCount: entries.length });
  };
  app.put(
    "/api/v1/settings",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    updateSettings,
  );

  // GET /api/v1/settings/:key: Get a specific setting
  //
  // Same as the list read above: the global limiter is the ceiling.
  app.get(
    "/api/v1/settings/:key",
    async (request: FastifyRequest<{ Params: { key: string } }>, reply: FastifyReply) => {
      const user = await requirePermission("settings:read")(request, reply);
      if (!user) return reply;

      const { key } = request.params;
      const policy = getSettingPolicy(key);
      if (!policy) {
        return reply.status(404).send({
          error: `Setting "${key}" not found`,
          code: "NOT_FOUND",
        });
      }
      const effectivePermissions = new Set<string>(await getEffectivePermissions(user));
      const fullAdmin = await isFullEffectiveAdmin(user);
      if (!hasSettingAuthority(policy.read, effectivePermissions, fullAdmin)) {
        return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
      }

      const storageKey = policy.storageKey ?? key;
      const [row] = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, storageKey));

      if (!row) {
        return reply.status(404).send({
          error: `Setting "${key}" not found`,
          code: "NOT_FOUND",
        });
      }

      let value = "********";
      if (!policy.redacted) {
        const decrypted = await decryptIfNeeded(request, storageKey, row.value);
        if (decrypted === null) {
          return reply.status(500).send({
            error: "Failed to decrypt setting",
            code: "DECRYPTION_FAILED",
          });
        }
        value = decrypted;
      }

      return reply.send({
        key: storageKey,
        value,
        updatedAt: row.updatedAt.toISOString(),
      });
    },
  );

  app.log.info("Settings routes registered");
}
