/**
 * Per-user preferences.
 *
 * Lets any authenticated user read and write their own preferences (e.g. the
 * default home view). Distinct from /v1/settings, which is the admin-only
 * instance configuration. Values are stored per (userId, key) in the
 * user_preferences table.
 */
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { isStorableJson } from "../lib/storable-json.js";
import { requireAuth } from "../plugins/auth.js";

const putSchema = z.record(z.string(), z.unknown());

export async function preferencesRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/v1/preferences - the current user's preferences as a key->value map
  //
  // No route-level limit: it would replace the global RATE_LIMIT_PER_MIN
  // limiter and pin 300/min regardless of the operator setting (#5623). The
  // PUT below is a write and keeps its tighter limit.
  app.get("/api/v1/preferences", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = requireAuth(request, reply);
    if (!user) return reply;

    const rows = await db
      .select()
      .from(schema.userPreferences)
      .where(eq(schema.userPreferences.userId, user.id));

    const preferences: Record<string, unknown> = {};
    for (const row of rows) {
      preferences[row.key] = (row.value as { value: unknown }).value;
    }
    return reply.send({ preferences });
  });

  // PUT /api/v1/preferences - upsert one or more of the current user's preferences
  app.put(
    "/api/v1/preferences",
    { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const parsed = putSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid preferences body" });
      }
      if (!isStorableJson(parsed.data)) {
        return reply.status(400).send({
          error: "Preferences can't contain NUL characters or unpaired surrogates",
          code: "VALIDATION_ERROR",
        });
      }

      const entries = Object.entries(parsed.data).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (entries.length > 0) {
        await db.transaction(async (tx) => {
          for (const [key, value] of entries) {
            await tx
              .insert(schema.userPreferences)
              .values({ userId: user.id, key, value: { value } })
              .onConflictDoUpdate({
                target: [schema.userPreferences.userId, schema.userPreferences.key],
                set: { value: { value } },
              });
          }
        });
      }
      return reply.send({ ok: true });
    },
  );
}
