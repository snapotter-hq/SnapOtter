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
import { extname } from "node:path";
import type { Readable } from "node:stream";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { batchAliasTarget } from "../jobs/batch-alias.js";
import { requestCancel } from "../jobs/cancel.js";
import { getMaxAgeMs } from "../lib/cleanup.js";
import { formatZodErrors, stripInternalPaths } from "../lib/errors.js";
import {
  getObjectSize,
  getObjectStream,
  isS3MissingShape,
  isStorageServiceFault,
  isValidObjectKey,
  normalizeS3ReadFault,
} from "../lib/object-storage.js";
import { jobRetentionDeadline } from "../lib/retention.js";
import { isRestrictedNoLoginInstance, JOB_CONTROL_DISABLED_CODE } from "../lib/shared-surfaces.js";
import { hasEffectivePermission } from "../permissions.js";
import { requireAuth } from "../plugins/auth.js";
import { getContentType, guardedDownloadStream, isPathTraversal } from "./files.js";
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

const INTERNAL_JOB_SETTINGS_KEYS = new Set([
  "artifactJobId",
  "pipelineFlowId",
  "batchJobId",
  "batchToolId",
  "featureInstall",
  "clientJobId",
  "stepCount",
  "flowChildCount",
  "fileIndexMap",
]);

const REDACTED_SETTING_VALUES = new Set(["<redacted>", "[redacted]"]);

const RESTORE_RESULT_NOTE_KEYS = [
  "resizedTo",
  "frames",
  "targetKb",
  "targetMet",
  "minSizeKb",
  "minSizeAlreadyAbove",
  "minSizeUpscaledTo",
  "minSizePadded",
  "deepEnhanceSkipped",
  "chartRows",
  "unreadablePages",
  "partlyUnreadablePages",
  "scannedPages",
  "warnings",
] as const;

function sanitizeSettingValue(value: unknown): unknown {
  if (typeof value === "string" && REDACTED_SETTING_VALUES.has(value)) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSettingValue(item)).filter((item) => item !== undefined);
  }
  if (value && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const next = sanitizeSettingValue(entry);
      if (next !== undefined) cleaned[key] = next;
    }
    return cleaned;
  }
  return value;
}

function sanitizeRestoredSettings(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (INTERNAL_JOB_SETTINGS_KEYS.has(key)) continue;
    const next = sanitizeSettingValue(value);
    if (next !== undefined) cleaned[key] = next;
  }
  return cleaned;
}

function restoredResult(progress: unknown): Record<string, unknown> | null {
  const base = storedResult(progress);
  if (!base) return null;
  const record = (progress as { result: Record<string, unknown> }).result;
  const full: Record<string, unknown> = { ...base };
  if (typeof record.savedFileId === "string" && record.savedFileId.length > 0) {
    full.savedFileId = record.savedFileId;
  }
  if (typeof record.zipFilename === "string" && record.zipFilename.length > 0) {
    full.zipFilename = record.zipFilename;
  }
  if (typeof record.maskUrl === "string" && record.maskUrl.length > 0) {
    full.maskUrl = record.maskUrl;
  }
  if (Array.isArray(record.steps)) {
    full.steps = record.steps;
  }
  for (const key of RESTORE_RESULT_NOTE_KEYS) {
    if (record[key] !== undefined) full[key] = record[key];
  }
  return full;
}

function rethrowIfStorageFault(err: unknown): void {
  if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
  if (isS3MissingShape(err)) return;
  const { code } = (err ?? {}) as NodeJS.ErrnoException;
  if (code === "ENOENT" || code === "ENAMETOOLONG") return;
  throw err;
}

function restoreAliasTarget(job: {
  type: string;
  settings: Record<string, unknown> | null;
}): string | null {
  const batchTarget = batchAliasTarget(job);
  if (batchTarget) return batchTarget;
  if (job.type === "single" && job.settings) {
    const artifactId = job.settings.artifactJobId;
    if (typeof artifactId === "string" && artifactId.length > 0) return artifactId;
    const flowId = job.settings.pipelineFlowId;
    if (typeof flowId === "string" && flowId.length > 0) return flowId;
  }
  return null;
}

function isValidUploadInputRef(ref: unknown): ref is string {
  return typeof ref === "string" && ref.startsWith("uploads/") && isValidObjectKey(ref);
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

      if (isRestrictedNoLoginInstance()) {
        return reply.status(403).send({
          error: "Job status and cancellation are disabled on this instance",
          code: JOB_CONTROL_DISABLED_CODE,
        });
      }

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

      if (isRestrictedNoLoginInstance()) {
        return reply.status(403).send({
          error: "Job status and cancellation are disabled on this instance",
          code: JOB_CONTROL_DISABLED_CODE,
        });
      }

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

  // Restore payload for reopening a recent operation back inside its tool or
  // pipeline builder (#138). Scoped and authorized identically to GET /jobs/:jobId.
  const readRestoreRow = async (id: string) => {
    const [row] = await db
      .select({
        id: schema.jobs.id,
        userId: schema.jobs.userId,
        toolId: schema.jobs.toolId,
        type: schema.jobs.type,
        status: schema.jobs.status,
        settings: schema.jobs.settings,
        inputRefs: schema.jobs.inputRefs,
        progress: schema.jobs.progress,
        error: schema.jobs.error,
        createdAt: schema.jobs.createdAt,
        completedAt: schema.jobs.completedAt,
        deleteAfter: schema.jobs.deleteAfter,
        purgedAt: schema.jobs.purgedAt,
      })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, id));
    return row;
  };

  app.get(
    "/api/v1/jobs/:jobId/restore",
    async (request: FastifyRequest<{ Params: { jobId: string } }>, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const { jobId } = request.params;
      if (isPathTraversal(jobId)) {
        return reply.status(404).send({ error: "Job not found" });
      }

      let job = await readRestoreRow(jobId);
      const aliasTarget = job ? restoreAliasTarget(job) : null;
      if (aliasTarget && aliasTarget !== jobId) job = await readRestoreRow(aliasTarget);

      if (!job || !(await canReadJob(job, user))) {
        return reply.status(404).send({ error: "Job not found" });
      }

      const maxAgeMs = await getMaxAgeMs();
      const swept = job.purgedAt !== null;
      const resolvedId = job.id ?? jobId;

      const isPipeline =
        job.type === "pipeline" || (job.type === "batch" && job.toolId === "pipeline-batch");
      let settings = sanitizeRestoredSettings(job.settings);
      let pipelineSteps: Array<{ toolId: string; settings: Record<string, unknown> }> | undefined;

      if (isPipeline) {
        const rawStepCount = (job.settings as { stepCount?: unknown } | null)?.stepCount;
        const stepCount =
          typeof rawStepCount === "number" && Number.isInteger(rawStepCount) && rawStepCount > 0
            ? Math.min(rawStepCount, 50)
            : 0;
        if (stepCount > 0) {
          const prefix = job.type === "pipeline" ? resolvedId : `${resolvedId}-f0`;
          const stepIds = Array.from({ length: stepCount }, (_, i) => `${prefix}-s${i}`);
          const stepRows = await db
            .select({
              id: schema.jobs.id,
              toolId: schema.jobs.toolId,
              settings: schema.jobs.settings,
            })
            .from(schema.jobs)
            .where(inArray(schema.jobs.id, stepIds));
          const byId = new Map(stepRows.map((row) => [row.id, row]));
          pipelineSteps = [];
          for (const stepId of stepIds) {
            const step = byId.get(stepId);
            if (step?.toolId) {
              pipelineSteps.push({
                toolId: step.toolId,
                settings: sanitizeRestoredSettings(step.settings),
              });
            }
          }
        }
      } else if (job.type === "batch") {
        const [firstChild] = await db
          .select({ settings: schema.jobs.settings })
          .from(schema.jobs)
          .where(eq(schema.jobs.id, `${resolvedId}-f0`));
        if (firstChild) {
          settings = sanitizeRestoredSettings(firstChild.settings);
        }
      }

      const inputs: Array<{ index: number; filename: string; url: string; size: number }> = [];
      if (!swept && Array.isArray(job.inputRefs)) {
        for (const [index, ref] of job.inputRefs.entries()) {
          if (!isValidUploadInputRef(ref)) continue;
          let size: number | null = null;
          try {
            size = await getObjectSize(ref);
          } catch (err) {
            rethrowIfStorageFault(err);
          }
          if (size === null) continue;
          const filename = ref.split("/").pop() || "input";
          inputs.push({
            index,
            filename,
            url: `/api/v1/jobs/${encodeURIComponent(resolvedId)}/inputs/${index}`,
            size,
          });
        }
      }

      const result = swept ? null : restoredResult(job.progress);
      const message =
        job.error && typeof job.error.message === "string"
          ? stripInternalPaths(job.error.message)
          : null;

      return reply.send({
        jobId: resolvedId,
        toolId: job.toolId,
        type: job.type,
        status: job.status,
        createdAt: job.createdAt,
        completedAt: job.completedAt,
        expiresAt: jobRetentionDeadline(job, maxAgeMs),
        swept,
        settings,
        ...(pipelineSteps && { pipelineSteps }),
        inputs,
        ...(result && { result }),
        ...(message !== null && { error: { message } }),
      });
    },
  );

  // Authenticated download of a job's original uploaded input (#138). Unlike
  // /api/v1/download (unauthenticated, outputs/ only), this serves uploads/
  // behind requireAuth + canReadJob so private source files never become public.
  app.get(
    "/api/v1/jobs/:jobId/inputs/:index",
    async (
      request: FastifyRequest<{ Params: { jobId: string; index: string } }>,
      reply: FastifyReply,
    ) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const { jobId, index: rawIndex } = request.params;
      if (isPathTraversal(jobId) || !/^\d+$/.test(rawIndex)) {
        return reply.status(404).send({ error: "File not found" });
      }
      const index = Number.parseInt(rawIndex, 10);
      if (!Number.isSafeInteger(index) || index < 0) {
        return reply.status(404).send({ error: "File not found" });
      }

      let job = await readRestoreRow(jobId);
      const aliasTarget = job ? restoreAliasTarget(job) : null;
      if (aliasTarget && aliasTarget !== jobId) job = await readRestoreRow(aliasTarget);

      if (!job || !(await canReadJob(job, user)) || job.purgedAt !== null) {
        return reply.status(404).send({ error: "File not found" });
      }

      const key = Array.isArray(job.inputRefs) ? job.inputRefs[index] : undefined;
      if (!isValidUploadInputRef(key)) {
        return reply.status(404).send({ error: "File not found" });
      }
      const filename = key.split("/").pop() || "input";
      if (isPathTraversal(filename)) {
        return reply.status(404).send({ error: "File not found" });
      }

      let size: number;
      try {
        size = await getObjectSize(key);
      } catch (err) {
        rethrowIfStorageFault(err);
        return reply.status(404).send({ error: "File not found" });
      }

      let stream: Readable;
      try {
        stream = await getObjectStream(key);
      } catch (err) {
        rethrowIfStorageFault(err);
        return reply.status(404).send({ error: "File not found" });
      }

      const ext = extname(filename).toLowerCase().replace(/^\./, "");
      const contentType = getContentType(ext);
      const contentDisposition = `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
      reply
        .header("X-Accel-Buffering", "no")
        .header("Cache-Control", "private, no-store")
        .header("Content-Type", contentType)
        .header("Content-Disposition", contentDisposition)
        .header("Content-Length", String(size));
      return reply.send(guardedDownloadStream(request, reply, stream, key, size));
    },
  );
}
