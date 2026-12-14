/**
 * HTTP control routes for jobs.
 *
 * GET /api/v1/jobs                  the caller's jobs, newest first
 * GET /api/v1/jobs/:jobId          status, progress, result, and error
 * POST /api/v1/jobs/:jobId/cancel
 *
 * The list serves two surfaces (#1110, #1058). The tray asks for the default
 * view: running rows plus finished ones whose result can still be downloaded.
 * The history page sends `includeExpired=true` to keep finished rows after
 * their files were swept, and `status`/`toolId` to filter.
 *
 * Reads and cancellation are authorized at this boundary. Authentication alone
 * is not enough: a caller may see or cancel a job only if they own it
 * (jobs.user_id === their id) or hold `files:all` (admins and editors, the same
 * "act across all users" permission that governs the file library). Without
 * this check any authenticated user could read or cancel any other user's job
 * by guessing its id. The list filters by owner; the single-job routes 404 on
 * both missing and non-owned so a caller cannot learn which ids exist.
 */
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { batchAliasTarget } from "../jobs/batch-alias.js";
import { requestCancel } from "../jobs/cancel.js";
import { getMaxAgeMs } from "../lib/cleanup.js";
import { formatZodErrors, stripInternalPaths } from "../lib/errors.js";
import { jobRetentionDeadline } from "../lib/retention.js";
import { hasEffectivePermission } from "../permissions.js";
import { requireAuth } from "../plugins/auth.js";
import { canReadJob } from "./progress.js";

// Cancel takes no body; the web callers send none.
const CANCEL_BODY_LIMIT_BYTES = 1024;

/**
 * Job types that name a run the user started. Children and aliases are left
 * out: batch children (`${parentId}-f${i}`) and pipeline steps would turn one
 * run into five rows, and an alias row only points at its parent (#1110).
 */
const PARENT_JOB_TYPES = ["single", "tool", "ai-tool", "batch", "pipeline"] as const;
const RUNNING_STATUSES = ["queued", "processing"] as const;
// Canceled runs can still carry a partial result (a ZIP of the files that did
// finish), so they stay listable while its download link exists.
const FINISHED_STATUSES = ["completed", "canceled"] as const;
// The history page also lists failed runs; the tray leaves them out because
// it only offers rows with something to download.
const HISTORY_STATUSES = ["completed", "failed", "canceled"] as const;

const jobsListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // Filters exist for the history page. The tray sends neither and keeps its
  // windowed view.
  status: z.enum(["running", "completed", "failed", "canceled"]).optional(),
  toolId: z.string().trim().min(1).max(64).optional(),
  // `getMaxAgeMs` is the shared temp-file age; 0 means files are never swept.
  includeExpired: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

/**
 * The result fields the tray reads, taken from the row as the worker wrote
 * them. The download URL is never rebuilt here: its filename is URL-encoded on
 * the row, and reconstructing it from outputRefs would drift.
 */
function storedResult(progress: unknown): {
  downloadUrl: string;
  previewUrl?: string;
  originalSize?: number;
  processedSize?: number;
} | null {
  if (!progress || typeof progress !== "object") return null;
  const result = (progress as { result?: unknown }).result;
  if (!result || typeof result !== "object") return null;
  const record = result as Record<string, unknown>;
  const downloadUrl = record.downloadUrl;
  if (typeof downloadUrl !== "string" || downloadUrl.length === 0) return null;
  return {
    downloadUrl,
    ...(typeof record.previewUrl === "string" && { previewUrl: record.previewUrl }),
    ...(typeof record.originalSize === "number" && { originalSize: record.originalSize }),
    ...(typeof record.processedSize === "number" && { processedSize: record.processedSize }),
  };
}

export function registerJobRoutes(app: FastifyInstance): void {
  // The list behind both the tray and the history page, and the filters that
  // let one endpoint serve both. Ownership mirrors cancel: own rows, or
  // anyone's with files:all. AUTH_ENABLED=false still resolves to the
  // anonymous user row, so the same scope applies without a session.
  app.get(
    "/api/v1/jobs",
    async (
      request: FastifyRequest<{
        Querystring: {
          page?: string;
          limit?: string;
          status?: string;
          toolId?: string;
          includeExpired?: string;
        };
      }>,
      reply: FastifyReply,
    ) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const parsed = jobsListQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query parameters",
          code: "VALIDATION_ERROR",
          details: formatZodErrors(parsed.error.issues),
        });
      }
      const { page, limit, status, toolId, includeExpired } = parsed.data;

      const [maxAgeMs, canReadAll] = await Promise.all([
        getMaxAgeMs(),
        hasEffectivePermission(user, "files:all"),
      ]);
      const cutoff = maxAgeMs > 0 ? new Date(Date.now() - maxAgeMs) : null;
      const now = new Date();

      // What every row must satisfy: ownership, a parent row, and not an alias.
      const scope = and(
        canReadAll ? undefined : eq(schema.jobs.userId, user.id),
        inArray(schema.jobs.type, PARENT_JOB_TYPES),
        // Alias rows are pointers, not runs: a tool run with a clientJobId and
        // a pipeline's client row both carry one of these.
        sql`coalesce(${schema.jobs.settings}->>'artifactJobId', ${schema.jobs.settings}->>'pipelineFlowId') is null`,
      );

      const statusWhere =
        status === "running"
          ? inArray(schema.jobs.status, RUNNING_STATUSES)
          : status
            ? eq(schema.jobs.status, status)
            : undefined;

      // Running runs are always listed. Finished ones only while their bytes
      // are still there and inside the retention window, unless the caller
      // asked for the history view, which keeps rows after the sweep so the
      // page can say where a result went (#1058).
      const visibility = includeExpired
        ? or(
            inArray(schema.jobs.status, RUNNING_STATUSES),
            inArray(schema.jobs.status, HISTORY_STATUSES),
          )
        : or(
            inArray(schema.jobs.status, RUNNING_STATUSES),
            and(
              inArray(schema.jobs.status, FINISHED_STATUSES),
              isNull(schema.jobs.purgedAt),
              sql`${schema.jobs.progress}->'result'->>'downloadUrl' is not null`,
              // A team override's deadline always wins; without one, the shared
              // temp-file age is the window (#1110).
              or(isNull(schema.jobs.deleteAfter), gt(schema.jobs.deleteAfter, now)),
              cutoff
                ? or(
                    isNotNull(schema.jobs.deleteAfter),
                    gte(
                      sql`coalesce(${schema.jobs.completedAt}, ${schema.jobs.createdAt})`,
                      cutoff,
                    ),
                  )
                : undefined,
            ),
          );

      const where = and(
        scope,
        statusWhere,
        toolId ? eq(schema.jobs.toolId, toolId) : undefined,
        visibility,
      );

      const rows = await db
        .select({
          jobId: schema.jobs.id,
          toolId: schema.jobs.toolId,
          type: schema.jobs.type,
          status: schema.jobs.status,
          progress: schema.jobs.progress,
          error: schema.jobs.error,
          createdAt: schema.jobs.createdAt,
          completedAt: schema.jobs.completedAt,
          deleteAfter: schema.jobs.deleteAfter,
          purgedAt: schema.jobs.purgedAt,
          durationMs: schema.jobs.durationMs,
        })
        .from(schema.jobs)
        .where(where)
        .orderBy(desc(schema.jobs.createdAt))
        .limit(limit)
        .offset((page - 1) * limit);

      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.jobs)
        .where(where);

      // The history page's tool filter offers only tools with rows, so it stays
      // usable on a large catalog. Scoped like the list, unfiltered by status,
      // and skipped for the tray's poll, which never renders it.
      const toolRows = includeExpired
        ? await db
            .selectDistinct({ toolId: schema.jobs.toolId })
            .from(schema.jobs)
            .where(and(scope, isNotNull(schema.jobs.toolId)))
            .orderBy(schema.jobs.toolId)
        : [];

      return reply.send({
        jobs: rows.map((row) => {
          const progress = row.progress ?? { percent: 0 };
          const message =
            row.error && typeof row.error.message === "string"
              ? stripInternalPaths(row.error.message)
              : null;
          // The sweep marks a row only after its prefixes are gone, so a swept
          // row has no bytes left to link and must not carry a stale URL.
          const swept = row.purgedAt !== null;
          const result = swept ? null : storedResult(progress);
          return {
            jobId: row.jobId,
            toolId: row.toolId,
            type: row.type,
            status: row.status,
            createdAt: row.createdAt,
            completedAt: row.completedAt,
            durationMs: row.durationMs,
            expiresAt: jobRetentionDeadline(row, maxAgeMs),
            swept,
            progress: {
              percent: progress.percent ?? 0,
              ...(progress.stage && { stage: progress.stage }),
            },
            ...(result && { result }),
            ...(message !== null && { error: { message } }),
          };
        }),
        total: countResult?.count ?? 0,
        page,
        limit,
        retentionHours: Math.round(maxAgeMs / 3_600_000),
        toolIds: toolRows
          .map((row) => row.toolId)
          .filter((value): value is string => typeof value === "string"),
      });
    },
  );

  // Poll alternative to the SSE stream. `status` is the stored job status:
  // queued, processing, completed, failed, or canceled. A canceled job can
  // carry a partial result (for example a ZIP of finished files), so `result`
  // is read from the row whatever the status.
  //
  // The read has no route-level limit. Registering one would replace the
  // global RATE_LIMIT_PER_MIN limiter in index.ts for this route and pin
  // 300/min regardless of the operator setting (#5623). Cancel below is a
  // write and keeps its tighter limit.
  app.get(
    "/api/v1/jobs/:jobId",
    async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const { jobId } = request.params;

      const readJob = async (id: string) => {
        const [row] = await db
          .select({
            userId: schema.jobs.userId,
            type: schema.jobs.type,
            settings: schema.jobs.settings,
            status: schema.jobs.status,
            progress: schema.jobs.progress,
            error: schema.jobs.error,
            createdAt: schema.jobs.createdAt,
          })
          .from(schema.jobs)
          .where(eq(schema.jobs.id, id));
        return row;
      };

      // A batch started with a clientJobId runs under a server id; the client
      // polls by its own id, which lands on the alias row. Status and
      // ownership come from the batch it points at.
      let job = await readJob(jobId);
      const aliasTarget = job ? batchAliasTarget(job) : null;
      if (aliasTarget && aliasTarget !== jobId) job = await readJob(aliasTarget);

      if (!job || !(await canReadJob(job, user))) {
        return reply.status(404).send({ error: "Job not found" });
      }

      const progress = job.progress ?? { percent: 0 };
      const message = job.error && typeof job.error.message === "string" ? job.error.message : null;
      return reply.send({
        jobId,
        status: job.status,
        createdAt: job.createdAt,
        progress: {
          percent: progress.percent ?? 0,
          ...(progress.stage && { stage: progress.stage }),
        },
        ...(progress.result && { result: progress.result }),
        ...(message !== null && {
          error: {
            message: stripInternalPaths(message),
            ...(job.error?.code && { code: job.error.code }),
          },
        }),
        progressUrl: `/api/v1/jobs/${jobId}/progress`,
      });
    },
  );

  app.post(
    "/api/v1/jobs/:jobId/cancel",
    {
      config: { rateLimit: { max: 300, timeWindow: "1 minute" } },
      bodyLimit: CANCEL_BODY_LIMIT_BYTES,
      // The route takes no body; refuse anonymous requests before Fastify
      // buffers one up to the upload-sized bodyLimit (#4632). Runs after
      // the instance-level auth hook, so request.user is already set.
      preParsing: async (request, reply) => {
        if (!requireAuth(request, reply)) return reply;
      },
    },
    async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const { jobId } = request.params;

      const [job] = await db
        .select({ userId: schema.jobs.userId, settings: schema.jobs.settings })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, jobId));

      if (!job || (job.userId !== user.id && !(await hasEffectivePermission(user, "files:all")))) {
        return reply.status(404).send({ error: "Job not found" });
      }
      // An AI bundle install is admin work: stopping one takes the same
      // permission as the install route, not just ownership or files:all (#4763).
      const settings = job.settings as { featureInstall?: unknown } | null;
      if (settings?.featureInstall && !(await hasEffectivePermission(user, "features:manage"))) {
        return reply.status(404).send({ error: "Job not found" });
      }

      const canceled = await requestCancel(jobId);
      return reply.send({ canceled });
    },
  );
}
