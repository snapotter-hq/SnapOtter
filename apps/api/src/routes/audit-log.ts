import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { formatZodErrors } from "../lib/errors.js";
import { requirePermission } from "../permissions.js";

/**
 * Parses a query date into a Date, rejecting values JavaScript cannot read.
 * Kept permissive on layout so existing `YYYY-MM-DD` callers keep working,
 * while `from=notadate` becomes a 400 instead of an silently dropped filter.
 */
const queryDate = z
  .string()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "must be a valid date")
  .transform((value) => new Date(value));

/**
 * Query contract for GET /api/v1/audit-log, matching the OpenAPI parameter
 * schema: page and limit are positive integers, limit caps at
 * AUDIT_LOG_MAX_LIMIT (default 100, 0 = no cap), and the date filters must
 * parse. Invalid values return 400 rather than clamping or ignoring, so a typo
 * can't return a successful-looking unfiltered page (#4353). A builder keeps
 * the configured cap out of a module-level constant, so a test can pin a
 * non-default one without mutating the process env (#4359).
 */
export function buildAuditLogQuerySchema(maxLimit: number) {
  const limit =
    maxLimit > 0
      ? z.coerce
          .number()
          .int()
          .min(1)
          .max(maxLimit, `must be at most ${maxLimit}`)
          .default(Math.min(50, maxLimit))
      : z.coerce.number().int().min(1).default(50);

  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit,
    action: z.string().optional(),
    ip: z.string().optional(),
    from: queryDate.optional(),
    to: queryDate.optional(),
  });
}

export const auditLogQuerySchema = buildAuditLogQuerySchema(env.AUDIT_LOG_MAX_LIMIT);

export function parseFilters(query: { action?: string; ip?: string; from?: Date; to?: Date }) {
  const conditions = [];

  if (query.action) {
    conditions.push(eq(schema.auditLog.action, query.action));
  }
  if (query.ip) {
    conditions.push(eq(schema.auditLog.ipAddress, query.ip));
  }
  if (query.from) {
    conditions.push(gte(schema.auditLog.createdAt, query.from));
  }
  if (query.to) {
    conditions.push(lte(schema.auditLog.createdAt, query.to));
  }

  return conditions;
}

export function serializeEntry(e: typeof schema.auditLog.$inferSelect) {
  return {
    id: e.id,
    actorId: e.actorId,
    actorUsername: e.actorUsername,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    details: e.details ?? null,
    ipAddress: e.ipAddress,
    requestId: e.requestId ?? null,
    createdAt: e.createdAt.toISOString(),
  };
}

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/v1/audit-log",
    async (
      request: FastifyRequest<{
        Querystring: {
          page?: string;
          limit?: string;
          action?: string;
          ip?: string;
          from?: string;
          to?: string;
        };
      }>,
      reply: FastifyReply,
    ) => {
      const user = await requirePermission("audit:read")(request, reply);
      if (!user) return reply;

      const parsed = auditLogQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query parameters",
          code: "VALIDATION_ERROR",
          details: formatZodErrors(parsed.error.issues),
        });
      }

      const { page, limit, action, ip, from, to } = parsed.data;
      const offset = (page - 1) * limit;
      const conditions = parseFilters({ action, ip, from, to });
      const where = conditions.length > 0 ? and(...conditions) : undefined;

      const entries = await db
        .select()
        .from(schema.auditLog)
        .where(where)
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(limit)
        .offset(offset);

      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.auditLog)
        .where(where);

      return reply.send({
        entries: entries.map(serializeEntry),
        total: countResult?.count ?? 0,
        page,
        limit,
      });
    },
  );

  app.log.info("Audit log routes registered");
}
