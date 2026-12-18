/**
 * Scheduled pipelines (#180): run a saved pipeline over a watch folder on a
 * cron schedule.
 *
 * GET    /api/v1/schedules          -- list schedules, plus whether watch folders are on
 * POST   /api/v1/schedules          -- create a schedule
 * PATCH  /api/v1/schedules/:id      -- change any field, including enabled
 * DELETE /api/v1/schedules/:id      -- delete a schedule and its job scheduler
 * POST   /api/v1/schedules/:id/run  -- queue a run now
 *
 * Access follows the saved-pipeline routes: `pipelines:own` or `pipelines:all`
 * to reach these at all, own rows only unless `pipelines:all`, and `tools:use`
 * on top because a schedule runs tools. The linked pipeline must be one the
 * caller can see, and its steps must pass the same validation as saving it.
 *
 * Folders are relative paths under the operator's WATCH_FOLDERS_ROOT. With
 * that unset the feature is off: listing still works, but nothing can be
 * created, enabled, or run.
 */
import { randomUUID } from "node:crypto";
import { isSafeMessageError } from "@snapotter/shared";
import { count, desc, eq, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import {
  effectiveRunStatus,
  enqueueScheduledRunNow,
  isRunLeaseActive,
  nextRunFor,
  removeScheduleJob,
  type ScheduledPipelineRow,
  syncScheduleJob,
  watchFoldersEnabled,
} from "../jobs/scheduled-pipelines.js";
import { isValidCronTimezone, normalizeCronExpression } from "../lib/cron.js";
import { isStorableJson } from "../lib/storable-json.js";
import {
  assertDisjointWatchDirs,
  joinWatchBase,
  normalizeWatchSubpath,
  resolveWatchFolders,
  userWatchBase,
  watchPathsOverlap,
} from "../lib/watch-folders.js";
import { hasEffectivePermission } from "../permissions.js";
import { type AuthUser, requireAuth } from "../plugins/auth.js";
import { validateSavedPipelineSteps } from "./pipeline.js";

/** Plenty for real use; stops a script from filling Redis with schedulers. */
export const MAX_SCHEDULES_PER_USER = 50;

const nameSchema = z.string().trim().min(1, "Schedule name is required").max(100);

const createSchema = z.object({
  name: nameSchema,
  pipelineId: z.string().min(1, "pipelineId is required").max(100),
  cronExpression: z.string().max(200),
  timezone: z.string().max(100).default("UTC"),
  inputDir: z.string().max(300),
  outputDir: z.string().max(300),
  processedAction: z.enum(["skip", "move"]).default("skip"),
  enabled: z.boolean().default(true),
});

const updateSchema = z
  .object({
    name: nameSchema.optional(),
    pipelineId: z.string().min(1).max(100).optional(),
    cronExpression: z.string().max(200).optional(),
    timezone: z.string().max(100).optional(),
    inputDir: z.string().max(300).optional(),
    outputDir: z.string().max(300).optional(),
    processedAction: z.enum(["skip", "move"]).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "Nothing to update",
  });

interface ScheduleFields {
  name: string;
  pipelineId: string;
  cronExpression: string;
  timezone: string;
  inputDir: string;
  outputDir: string;
  processedAction: "skip" | "move";
  enabled: boolean;
}

type Problem = { status: number; body: Record<string, unknown> };

function validationProblem(message: string, code = "VALIDATION_ERROR"): Problem {
  return { status: 400, body: { error: message, code } };
}

function watchFoldersDisabledProblem(): Problem {
  return {
    status: 409,
    body: {
      error:
        "Watch folders are disabled on this server. An administrator must set WATCH_FOLDERS_ROOT.",
      code: "WATCH_FOLDERS_DISABLED",
    },
  };
}

function send(reply: FastifyReply, problem: Problem) {
  return reply.status(problem.status).send(problem.body);
}

/** Same gate as the saved-pipeline routes, plus `tools:use`: a schedule runs tools. */
async function requireScheduleAccess(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  const user = requireAuth(request, reply);
  if (!user) return null;
  const pipelineAccess =
    (await hasEffectivePermission(user, "pipelines:own")) ||
    (await hasEffectivePermission(user, "pipelines:all"));
  if (!pipelineAccess || !(await hasEffectivePermission(user, "tools:use"))) {
    reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }
  return user;
}

/**
 * Whether either folder is, or sits inside or around, a folder another user's
 * schedule reads or writes. The root is shared, so without this one user could
 * point a schedule at another's input or output folder.
 */
async function foldersUsedByAnotherUser(
  ownerId: string,
  inputDir: string,
  outputDir: string,
  excludeId?: string,
): Promise<boolean> {
  const rows = await db
    .select({
      id: schema.scheduledPipelines.id,
      inputDir: schema.scheduledPipelines.inputDir,
      outputDir: schema.scheduledPipelines.outputDir,
      username: schema.users.username,
      role: schema.users.role,
    })
    .from(schema.scheduledPipelines)
    .innerJoin(schema.users, eq(schema.users.id, schema.scheduledPipelines.userId))
    .where(ne(schema.scheduledPipelines.userId, ownerId));
  return rows.some((r) => {
    if (r.id === excludeId) return false;
    // Their folders as they sit under the root, not as they were written. An
    // account with no usable folder name can't run, so it holds nothing.
    let theirBase: string;
    try {
      theirBase = userWatchBase(r);
    } catch {
      return false;
    }
    const theirs = [joinWatchBase(theirBase, r.inputDir), joinWatchBase(theirBase, r.outputDir)];
    return [inputDir, outputDir].some((mine) => theirs.some((t) => watchPathsOverlap(mine, t)));
  });
}

/**
 * Validate and normalize the fields of a schedule as it will be stored: cron,
 * timezone, folders (contained in the root, created if missing), and a
 * pipeline the caller can see and run.
 */
async function checkScheduleFields(
  user: AuthUser,
  fields: ScheduleFields,
  excludeId?: string,
): Promise<{ fields: ScheduleFields; pipelineName: string } | Problem> {
  if (
    !isStorableJson({ name: fields.name, inputDir: fields.inputDir, outputDir: fields.outputDir })
  ) {
    return validationProblem("A schedule can't contain NUL characters or unpaired surrogates");
  }
  const timezone = fields.timezone.trim() || "UTC";
  if (!isValidCronTimezone(timezone)) {
    return validationProblem(`Invalid timezone "${timezone}"`, "INVALID_TIMEZONE");
  }

  const [pipeline] = await db
    .select()
    .from(schema.pipelines)
    .where(eq(schema.pipelines.id, fields.pipelineId));
  // Same visibility as GET /api/v1/pipeline/:id: the owner, a legacy pipeline
  // with no owner, or anyone with pipelines:all.
  if (
    !pipeline ||
    (pipeline.userId &&
      pipeline.userId !== user.id &&
      !(await hasEffectivePermission(user, "pipelines:all")))
  ) {
    return { status: 404, body: { error: "Pipeline not found", code: "NOT_FOUND" } };
  }
  const stepProblem = await validateSavedPipelineSteps(user, pipeline.steps);
  if (stepProblem) return stepProblem;

  let cronExpression: string;
  let inputDir: string;
  let outputDir: string;
  try {
    cronExpression = normalizeCronExpression(fields.cronExpression, timezone);
    inputDir = normalizeWatchSubpath(fields.inputDir, "inputDir");
    outputDir = normalizeWatchSubpath(fields.outputDir, "outputDir");
    assertDisjointWatchDirs(inputDir, outputDir);
    // Checked before any folder is created, so a refused request leaves none.
    const base = userWatchBase(user);
    const clash = await foldersUsedByAnotherUser(
      user.id,
      joinWatchBase(base, inputDir),
      joinWatchBase(base, outputDir),
      excludeId,
    );
    if (clash) {
      return {
        status: 400,
        body: {
          error: "These folders overlap folders another user's schedule already uses",
          code: "WATCH_FOLDERS_OVERLAP",
        },
      };
    }
    await resolveWatchFolders(env.WATCH_FOLDERS_ROOT, inputDir, outputDir, {
      create: true,
      base,
    });
  } catch (err) {
    if (isSafeMessageError(err)) {
      return {
        status: err.statusCode ?? 400,
        body: { error: err.message, code: err.code ?? "VALIDATION_ERROR" },
      };
    }
    throw err;
  }

  return {
    fields: { ...fields, timezone, cronExpression, inputDir, outputDir },
    pipelineName: pipeline.name,
  };
}

function schedulePayload(row: ScheduledPipelineRow, pipelineName: string | null) {
  const run = effectiveRunStatus(row);
  return {
    id: row.id,
    name: row.name,
    pipelineId: row.pipelineId,
    pipelineName,
    cronExpression: row.cronExpression,
    timezone: row.timezone,
    inputDir: row.inputDir,
    outputDir: row.outputDir,
    processedAction: row.processedAction,
    enabled: row.enabled,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastRunStatus: run.status,
    lastRunProcessedCount: row.lastRunProcessedCount,
    lastRunError: run.error,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function pipelineNameFor(pipelineId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: schema.pipelines.name })
    .from(schema.pipelines)
    .where(eq(schema.pipelines.id, pipelineId));
  return row?.name ?? null;
}

/** A schedule the caller may read or change: their own, or anyone's with pipelines:all. */
async function findReachableSchedule(
  user: AuthUser,
  id: string,
): Promise<ScheduledPipelineRow | Problem> {
  const [row] = await db
    .select()
    .from(schema.scheduledPipelines)
    .where(eq(schema.scheduledPipelines.id, id));
  if (!row) return { status: 404, body: { error: "Schedule not found", code: "NOT_FOUND" } };
  if (row.userId !== user.id && !(await hasEffectivePermission(user, "pipelines:all"))) {
    return {
      status: 403,
      body: { error: "Not authorized to change this schedule", code: "FORBIDDEN" },
    };
  }
  return row;
}

function isProblem(value: unknown): value is Problem {
  return typeof value === "object" && value !== null && "status" in value && "body" in value;
}

function parseError(issues: z.ZodIssue[]): Problem {
  const issue = issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  return validationProblem(`${where}${issue?.message ?? "Invalid schedule"}`);
}

export async function scheduleRoutes(app: FastifyInstance): Promise<void> {
  // Reads and writes rely on the global limiter; a route-level limit would
  // replace the operator's RATE_LIMIT_PER_MIN (#5418).
  app.get("/api/v1/schedules", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireScheduleAccess(request, reply);
    if (!user) return reply;

    const canReadAll = await hasEffectivePermission(user, "pipelines:all");
    const rows = await db
      .select({ schedule: schema.scheduledPipelines, pipelineName: schema.pipelines.name })
      .from(schema.scheduledPipelines)
      .leftJoin(schema.pipelines, eq(schema.pipelines.id, schema.scheduledPipelines.pipelineId))
      .where(canReadAll ? undefined : eq(schema.scheduledPipelines.userId, user.id))
      .orderBy(desc(schema.scheduledPipelines.createdAt));

    return reply.send({
      watchFoldersEnabled: watchFoldersEnabled(),
      schedules: rows.map((r) => schedulePayload(r.schedule, r.pipelineName)),
    });
  });

  app.post("/api/v1/schedules", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireScheduleAccess(request, reply);
    if (!user) return reply;
    if (!watchFoldersEnabled()) return send(reply, watchFoldersDisabledProblem());

    const parsed = createSchema.safeParse(request.body ?? {});
    if (!parsed.success) return send(reply, parseError(parsed.error.issues));

    const [{ total }] = await db
      .select({ total: count() })
      .from(schema.scheduledPipelines)
      .where(eq(schema.scheduledPipelines.userId, user.id));
    if (total >= MAX_SCHEDULES_PER_USER) {
      return send(
        reply,
        validationProblem(
          `You can have at most ${MAX_SCHEDULES_PER_USER} schedules`,
          "LIMIT_REACHED",
        ),
      );
    }

    const checked = await checkScheduleFields(user, parsed.data);
    if (isProblem(checked)) return send(reply, checked);

    const id = randomUUID();
    const fields = checked.fields;
    const [row] = await db
      .insert(schema.scheduledPipelines)
      .values({
        id,
        userId: user.id,
        ...fields,
        nextRunAt: nextRunFor(fields),
      })
      .returning();

    try {
      await syncScheduleJob(row);
    } catch (err) {
      // A row with no scheduler would look scheduled and never run.
      await db.delete(schema.scheduledPipelines).where(eq(schema.scheduledPipelines.id, id));
      throw err;
    }
    return reply.status(201).send({ schedule: schedulePayload(row, checked.pipelineName) });
  });

  app.patch(
    "/api/v1/schedules/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireScheduleAccess(request, reply);
      if (!user) return reply;

      const parsed = updateSchema.safeParse(request.body ?? {});
      if (!parsed.success) return send(reply, parseError(parsed.error.issues));

      const existing = await findReachableSchedule(user, request.params.id);
      if (isProblem(existing)) return send(reply, existing);

      const merged: ScheduleFields = {
        name: parsed.data.name ?? existing.name,
        pipelineId: parsed.data.pipelineId ?? existing.pipelineId,
        cronExpression: parsed.data.cronExpression ?? existing.cronExpression,
        timezone: parsed.data.timezone ?? existing.timezone,
        inputDir: parsed.data.inputDir ?? existing.inputDir,
        outputDir: parsed.data.outputDir ?? existing.outputDir,
        processedAction: parsed.data.processedAction ?? existing.processedAction,
        enabled: parsed.data.enabled ?? existing.enabled,
      };

      // Turning a schedule off is always allowed, so a user can stop it even
      // after the root is gone; anything that would let it run needs the root.
      const disablingOnly = Object.keys(parsed.data).length === 1 && parsed.data.enabled === false;
      let pipelineName: string | null;
      let fields = merged;
      if (disablingOnly) {
        pipelineName = await pipelineNameFor(existing.pipelineId);
      } else {
        if (!watchFoldersEnabled()) return send(reply, watchFoldersDisabledProblem());
        // Validated as the schedule owner, who is the one it runs as.
        const owner =
          existing.userId === user.id ? user : await scheduleOwner(existing.userId, user);
        const checked = await checkScheduleFields(owner, merged, existing.id);
        if (isProblem(checked)) return send(reply, checked);
        fields = checked.fields;
        pipelineName = checked.pipelineName;
      }

      // Different folders are a different set of files: forget what was seen.
      const foldersChanged =
        fields.inputDir !== existing.inputDir || fields.outputDir !== existing.outputDir;
      const [row] = await db
        .update(schema.scheduledPipelines)
        .set({
          ...fields,
          ...(foldersChanged && { processedFiles: {} }),
          nextRunAt: nextRunFor(fields),
        })
        .where(eq(schema.scheduledPipelines.id, existing.id))
        .returning();
      await syncScheduleJob(row);
      return reply.send({ schedule: schedulePayload(row, pipelineName) });
    },
  );

  app.delete(
    "/api/v1/schedules/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireScheduleAccess(request, reply);
      if (!user) return reply;

      const existing = await findReachableSchedule(user, request.params.id);
      if (isProblem(existing)) return send(reply, existing);

      // Scheduler first: a scheduler left behind for a deleted row would tick
      // forever, while a row left behind for a removed scheduler is just idle.
      await removeScheduleJob(existing.id);
      await db
        .delete(schema.scheduledPipelines)
        .where(eq(schema.scheduledPipelines.id, existing.id));
      return reply.send({ ok: true });
    },
  );

  app.post(
    "/api/v1/schedules/:id/run",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = await requireScheduleAccess(request, reply);
      if (!user) return reply;

      const existing = await findReachableSchedule(user, request.params.id);
      if (isProblem(existing)) return send(reply, existing);
      if (!watchFoldersEnabled()) return send(reply, watchFoldersDisabledProblem());
      if (isRunLeaseActive(existing)) {
        return reply
          .status(409)
          .send({ error: "This schedule is already running", code: "SCHEDULE_RUNNING" });
      }

      await enqueueScheduledRunNow(existing.id);
      return reply.send({ queued: true, scheduleId: existing.id });
    },
  );
}

/**
 * The owner of someone else's schedule, as an AuthUser, for an admin editing
 * it: the schedule keeps running as its owner, so their access is what counts.
 */
async function scheduleOwner(ownerId: string, fallback: AuthUser): Promise<AuthUser> {
  const [owner] = await db
    .select({ id: schema.users.id, username: schema.users.username, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.id, ownerId));
  return owner ?? fallback;
}
