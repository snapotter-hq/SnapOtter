/**
 * HTTP control routes for jobs.
 *
 * GET /api/v1/jobs/:jobId          status, progress, result, and error
 * POST /api/v1/jobs/:jobId/cancel
 *
 * Cancellation is authorized at this boundary. Authentication alone is not
 * enough: a caller may cancel a job only if they own it (jobs.user_id ===
 * their id) or hold `files:all` (admins and editors, the same "act across all
 * users" permission that governs the file library). Without this check any
 * authenticated user could cancel any other user's job by guessing its id.
 *
 * Missing and non-owned jobs both return 404 so a caller can't use the response
 * to learn which job ids exist. This mirrors the ownership handling in the
 * user-files routes.
 */
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db, schema } from "../db/index.js";
import { batchAliasTarget } from "../jobs/batch-alias.js";
import { requestCancel } from "../jobs/cancel.js";
import { stripInternalPaths } from "../lib/errors.js";
import { hasEffectivePermission } from "../permissions.js";
import { requireAuth } from "../plugins/auth.js";
import { canReadJob } from "./progress.js";

// Cancel takes no body; the web callers send none.
const CANCEL_BODY_LIMIT_BYTES = 1024;

export function registerJobRoutes(app: FastifyInstance): void {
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
