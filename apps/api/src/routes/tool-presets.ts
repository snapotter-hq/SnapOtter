/**
 * Saved tool presets.
 *
 * A preset is one named settings payload for one tool, owned by the caller.
 * The tool page saves the settings it currently has and loads them back into
 * the same form state; a preset never bypasses the tool request path.
 *
 * GET    /api/v1/tool-presets?toolId=<id>  -- list the caller's presets for one tool
 * POST   /api/v1/tool-presets              -- save a new preset
 * PATCH  /api/v1/tool-presets/:id          -- rename and/or replace settings
 * DELETE /api/v1/tool-presets/:id          -- delete a preset
 *
 * Scoping mirrors the file library: a caller sees and changes their own rows,
 * and `files:all` reaches every owner's rows. Presets are personal data, so a
 * write that finds no row the caller may reach answers 404 rather than 403,
 * the same as a missing file.
 */
import { randomUUID } from "node:crypto";
import { TOOLS } from "@snapotter/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { isUniqueViolation } from "../lib/pg-errors.js";
import { isStorableJson } from "../lib/storable-json.js";
import { hasEffectivePermission, requireFileAccess } from "../permissions.js";
import type { AuthUser } from "../plugins/auth.js";

/** A tool's settings payload is small; a huge blob is a client bug, not a preset. */
export const MAX_PRESET_SETTINGS_BYTES = 16 * 1024;

const KNOWN_TOOL_IDS = new Set(TOOLS.map((tool) => tool.id));

const toolIdSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((id) => KNOWN_TOOL_IDS.has(id), { message: "Unknown tool id" });

const nameSchema = z.string().trim().min(1, "Preset name is required").max(80);

const settingsSchema = z.record(z.string(), z.unknown());

const createSchema = z.object({
  toolId: toolIdSchema,
  name: nameSchema,
  settings: settingsSchema,
});

const updateSchema = z
  .object({
    name: nameSchema.optional(),
    settings: settingsSchema.optional(),
  })
  .refine((body) => body.name !== undefined || body.settings !== undefined, {
    message: "Nothing to update",
  });

const listQuerySchema = z.object({ toolId: toolIdSchema });

function settingsProblem(settings: Record<string, unknown>): string | null {
  if (!isStorableJson(settings)) {
    return "Preset settings can't contain NUL characters or unpaired surrogates";
  }
  if (JSON.stringify(settings).length > MAX_PRESET_SETTINGS_BYTES) {
    return `Preset settings must be under ${MAX_PRESET_SETTINGS_BYTES} bytes`;
  }
  return null;
}

function presetPayload(row: typeof schema.toolPresets.$inferSelect) {
  return {
    id: row.id,
    toolId: row.toolId,
    name: row.name,
    settings: row.settings,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A row the caller may read or write: their own, or anyone's with `files:all`. */
async function findReachablePreset(
  user: AuthUser,
  id: string,
): Promise<typeof schema.toolPresets.$inferSelect | null> {
  const [row] = await db.select().from(schema.toolPresets).where(eq(schema.toolPresets.id, id));
  if (!row) return null;
  if (row.userId === user.id) return row;
  return (await hasEffectivePermission(user, "files:all")) ? row : null;
}

function validationError(reply: FastifyReply, message: string) {
  return reply.status(400).send({ error: message, code: "VALIDATION_ERROR" });
}

export async function toolPresetRoutes(app: FastifyInstance): Promise<void> {
  // Reads rely on the global rate limiter; a route-level limit would replace
  // the operator's RATE_LIMIT_PER_MIN (#5418).
  app.get("/api/v1/tool-presets", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireFileAccess(request, reply);
    if (!user) return reply;

    const parsed = listQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      return validationError(reply, parsed.error.issues[0]?.message ?? "Invalid tool id");
    }

    const canReadAll = await hasEffectivePermission(user, "files:all");
    const rows = await db
      .select()
      .from(schema.toolPresets)
      .where(
        and(
          eq(schema.toolPresets.toolId, parsed.data.toolId),
          canReadAll ? undefined : eq(schema.toolPresets.userId, user.id),
        ),
      )
      .orderBy(desc(schema.toolPresets.updatedAt));

    return reply.send({ presets: rows.map(presetPayload) });
  });

  // Writes rely on the global limiter too: a route-level limit would replace
  // the operator's RATE_LIMIT_PER_MIN and require a documented 429 (#5418).
  app.post("/api/v1/tool-presets", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireFileAccess(request, reply);
    if (!user) return reply;

    const parsed = createSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return validationError(reply, parsed.error.issues[0]?.message ?? "Invalid preset");
    }

    const problem = settingsProblem(parsed.data.settings);
    if (problem) return validationError(reply, problem);

    const id = randomUUID();
    try {
      const [row] = await db
        .insert(schema.toolPresets)
        .values({
          id,
          userId: user.id,
          toolId: parsed.data.toolId,
          name: parsed.data.name,
          settings: parsed.data.settings,
        })
        .returning();
      return reply.status(201).send({ preset: presetPayload(row) });
    } catch (err) {
      if (isUniqueViolation(err)) {
        return reply.status(409).send({
          error: "A preset with that name already exists for this tool",
          code: "PRESET_NAME_TAKEN",
        });
      }
      throw err;
    }
  });

  app.patch(
    "/api/v1/tool-presets/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireFileAccess(request, reply);
      if (!user) return reply;

      const parsed = updateSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return validationError(reply, parsed.error.issues[0]?.message ?? "Invalid preset");
      }
      if (parsed.data.settings) {
        const problem = settingsProblem(parsed.data.settings);
        if (problem) return validationError(reply, problem);
      }

      const row = await findReachablePreset(user, request.params.id);
      if (!row) {
        return reply.status(404).send({ error: "Preset not found", code: "PRESET_NOT_FOUND" });
      }

      try {
        const [updated] = await db
          .update(schema.toolPresets)
          .set({
            ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
            ...(parsed.data.settings !== undefined ? { settings: parsed.data.settings } : {}),
          })
          .where(eq(schema.toolPresets.id, row.id))
          .returning();
        return reply.send({ preset: presetPayload(updated) });
      } catch (err) {
        if (isUniqueViolation(err)) {
          return reply.status(409).send({
            error: "A preset with that name already exists for this tool",
            code: "PRESET_NAME_TAKEN",
          });
        }
        throw err;
      }
    },
  );

  app.delete(
    "/api/v1/tool-presets/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireFileAccess(request, reply);
      if (!user) return reply;

      const row = await findReachablePreset(user, request.params.id);
      if (!row) {
        return reply.status(404).send({ error: "Preset not found", code: "PRESET_NOT_FOUND" });
      }

      await db.delete(schema.toolPresets).where(eq(schema.toolPresets.id, row.id));
      return reply.send({ ok: true });
    },
  );
}
