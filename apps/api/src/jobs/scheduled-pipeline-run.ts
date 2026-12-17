/**
 * One run of a scheduled pipeline (#180): scan the schedule's input folder,
 * push each new file through the linked pipeline's steps, and write the
 * results to its output folder.
 *
 * Steps run through the same tool registry contract a pipeline step uses in
 * worker-tool-job.ts (`getToolConfig(toolId).processV2`), with the first step's
 * modality input handler standing in for the upload intake the execute route
 * does. Every run re-checks the schedule owner's access to every step, so a
 * revoked tool or a disabled account stops the schedule at its next tick.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { TOOLS } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { friendlyError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { configuredUploadLimit } from "../lib/ocr-pdf-ingress.js";
import { resolveToolPool } from "../lib/pool.js";
import {
  archiveProcessedWatchInput,
  type EligibleWatchFile,
  readWatchFile,
  resolveWatchFolders,
  scanWatchInputFiles,
  userWatchBase,
  writeWatchOutputAtomically,
} from "../lib/watch-folders.js";
import { inputHandlerForInput } from "../modality/input-handler.js";
import { resolvePipelineStepToolId, validateSavedPipelineSteps } from "../routes/pipeline.js";
import { type AnyToolRouteConfig, getToolConfig } from "../routes/tool-factory.js";
import { hasAiPathJobHandler } from "./ai-handlers.js";
import { buildOutputName } from "./postprocess.js";
import {
  claimScheduledRun,
  nextRunFor,
  type ScheduledPipelineRow,
  startRunHeartbeat,
  watchFoldersEnabled,
} from "./scheduled-pipelines.js";
import { timeoutMsFor } from "./worker-tool-job.js";

/**
 * Files processed per run. The system pool runs one job at a time, so a huge
 * backlog is worked through over several ticks instead of holding the pool
 * for hours; whatever is left is picked up next time. Only successes count:
 * a file that fails stays eligible every tick, and if failures took slots a
 * hundred of them would keep every file after them in the sort order from
 * ever running. The run budget below still bounds the time they cost.
 */
export const SCHEDULE_MAX_FILES_PER_RUN = 100;

/**
 * Wall-clock budget per run. The system pool is shared with batch finalizing
 * and housekeeping, so a run stops starting files once it has held the pool
 * this long; the rest wait for the next tick.
 */
export const SCHEDULE_RUN_BUDGET_MS = 10 * 60_000;

const MAX_RECORDED_ERROR_LENGTH = 500;

export type ScheduledRunResult =
  | { skipped: "watch-folders-disabled" | "not-claimed" }
  | { status: "completed" | "failed"; processed: number; failed: number; remaining: number };

interface RunnableStep {
  toolId: string;
  resolvedToolId: string;
  config: AnyToolRouteConfig;
  settings: unknown;
}

function scratchRoot(): string {
  return env.SCRATCH_PATH || join(tmpdir(), "snapotter-scratch");
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "Processing failed";
}

function truncate(message: string): string {
  return message.length > MAX_RECORDED_ERROR_LENGTH
    ? `${message.slice(0, MAX_RECORDED_ERROR_LENGTH - 3)}...`
    : message;
}

/**
 * Resolve the pipeline into runnable steps for the schedule's owner, or throw
 * with the reason it can't run. Uses the same validation as saving a
 * pipeline, so the owner losing a tool, the account being disabled, or a step
 * whose settings no longer parse all stop the run before any file is touched.
 */
async function loadRunnableSteps(
  row: ScheduledPipelineRow,
): Promise<{ steps: RunnableStep[]; watchBase: string }> {
  const [pipeline] = await db
    .select()
    .from(schema.pipelines)
    .where(eq(schema.pipelines.id, row.pipelineId));
  if (!pipeline) throw new Error("The linked pipeline no longer exists");

  const [owner] = await db
    .select({ id: schema.users.id, username: schema.users.username, role: schema.users.role })
    .from(schema.users)
    .where(eq(schema.users.id, row.userId));
  if (!owner) throw new Error("The schedule's owner no longer exists");

  const problem = await validateSavedPipelineSteps(owner, pipeline.steps);
  if (problem) {
    const message =
      typeof problem.body.error === "string" ? problem.body.error : "Invalid pipeline";
    throw new Error(message);
  }

  const steps = pipeline.steps.map((step, i) => {
    const resolvedToolId = resolvePipelineStepToolId(step);
    const config = getToolConfig(resolvedToolId);
    if (!config?.processV2 || hasAiPathJobHandler(resolvedToolId)) {
      throw new Error(`Step ${i + 1} (${step.toolId}) can't run on a schedule`);
    }
    return {
      toolId: step.toolId,
      resolvedToolId,
      config,
      // validateSavedPipelineSteps already proved this parses.
      settings: config.settingsSchema.parse(step.settings),
    };
  });
  return { steps, watchBase: userWatchBase(owner) };
}

/** Output name: the input's stem with the extension the last step produced. */
function outputNameFor(inputName: string, producedName: string): string {
  const inputExt = extname(inputName);
  const stem = inputExt ? inputName.slice(0, -inputExt.length) : inputName;
  return `${stem}${extname(producedName)}`;
}

/**
 * Keep two inputs from writing the same output file in one run: `photo.png`
 * and `photo.jpg` both become `photo.webp`, and the second write would replace
 * the first. The later one gets `-2`, `-3` and so on. Compared without case so
 * a case-insensitive output volume can't merge them either.
 */
function uniqueOutputName(name: string, used: Set<string>): string {
  const ext = extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem}-${n}${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

async function runFileThroughSteps(
  file: EligibleWatchFile,
  steps: RunnableStep[],
  scheduleId: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const uploadLimit = configuredUploadLimit(env.MAX_UPLOAD_SIZE_MB);
  if (uploadLimit !== undefined && file.size > uploadLimit) {
    throw new Error(`File is larger than the ${env.MAX_UPLOAD_SIZE_MB} MB upload limit`);
  }

  const runId = `schedule-${scheduleId}-${randomUUID()}`;
  const scratchDir = join(scratchRoot(), runId);
  const log = logger.child({ scheduleId, filename: file.name });
  await mkdir(scratchDir, { recursive: true });
  try {
    const first = steps[0];
    const modality = TOOLS.find((t) => t.id === first.resolvedToolId)?.modality ?? "image";
    const prepared = await inputHandlerForInput(modality, first.config.inputKinds).prepare(
      await readWatchFile(file),
      file.name,
      {
        scratchDir,
        lenient: first.config.skipStructuralValidation,
        svgDensity: first.config.svgDensity,
        log,
      },
    );
    let buffer = prepared.buffer;
    let filename = prepared.filename;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const stepScratch = join(scratchDir, `s${i}`);
      await mkdir(stepScratch, { recursive: true });
      const ac = new AbortController();
      const timeoutMs = timeoutMsFor(resolveToolPool(step.resolvedToolId), step.resolvedToolId);
      const timer = timeoutMs > 0 ? setTimeout(() => ac.abort("timeout"), timeoutMs) : null;
      try {
        // processV2 is always set in the registry (createToolRoute and
        // registerToolProcessFn fill it); loadRunnableSteps checked it too.
        const process = step.config.processV2 as NonNullable<AnyToolRouteConfig["processV2"]>;
        // A step that ignores the abort signal must not hold the run, and the
        // pool behind it, forever: the timeout rejects the wait itself.
        const timedOut = new Promise<never>((_, reject) => {
          ac.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
        });
        const work = process({
          jobId: `${runId}-s${i}`,
          inputs: [{ buffer, filename, ref: `watch:${file.name}` }],
          settings: step.settings,
          scratchDir: stepScratch,
          signal: ac.signal,
          report: () => {},
          log,
        });
        work.catch(() => {});
        const result = await Promise.race([work, timedOut]);
        if (ac.signal.aborted) throw new Error(`Step ${i + 1} (${step.toolId}) timed out`);
        const output =
          result.buffer ?? (result.scratchPath ? await readFile(result.scratchPath) : null);
        if (!output) throw new Error(`Step ${i + 1} (${step.toolId}) produced no output`);
        filename = buildOutputName(
          result.filename,
          filename,
          step.resolvedToolId,
          result.contentType,
        );
        buffer = output;
      } catch (err) {
        if (ac.signal.aborted) throw new Error(`Step ${i + 1} (${step.toolId}) timed out`);
        throw new Error(`Step ${i + 1} (${step.toolId}): ${friendlyError(errorMessage(err))}`);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return { buffer, filename: outputNameFor(file.name, filename) };
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function recordOutcome(
  row: ScheduledPipelineRow,
  outcome: {
    status: "completed" | "failed";
    processed: number;
    error: string | null;
    processedFiles?: Record<string, string>;
  },
): Promise<void> {
  const [latest] = await db
    .select()
    .from(schema.scheduledPipelines)
    .where(eq(schema.scheduledPipelines.id, row.id));
  if (!latest) return;
  await db
    .update(schema.scheduledPipelines)
    .set({
      lastRunStatus: outcome.status,
      lastRunProcessedCount: outcome.processed,
      lastRunError: outcome.error === null ? null : truncate(outcome.error),
      ...(outcome.processedFiles && { processedFiles: outcome.processedFiles }),
      // The row may have been edited during the run; the next fire time
      // follows whatever it says now.
      nextRunAt: nextRunFor(latest),
      updatedAt: new Date(),
    })
    .where(eq(schema.scheduledPipelines.id, row.id));
}

/**
 * Run one schedule now. A scheduled tick only runs an enabled schedule; a
 * manual run (Run now) runs a disabled one too. Either way a live run of the
 * same schedule makes this a no-op.
 */
export async function runScheduledPipeline(
  scheduleId: string,
  opts: { manual?: boolean } = {},
): Promise<ScheduledRunResult> {
  if (!watchFoldersEnabled()) return { skipped: "watch-folders-disabled" };

  const row = await claimScheduledRun(scheduleId, opts.manual === true);
  if (!row) return { skipped: "not-claimed" };

  const stopHeartbeat = startRunHeartbeat(row.id);
  try {
    let steps: RunnableStep[];
    let folders: Awaited<ReturnType<typeof resolveWatchFolders>>;
    try {
      const loaded = await loadRunnableSteps(row);
      steps = loaded.steps;
      folders = await resolveWatchFolders(env.WATCH_FOLDERS_ROOT, row.inputDir, row.outputDir, {
        create: true,
        base: loaded.watchBase,
      });
    } catch (err) {
      await recordOutcome(row, { status: "failed", processed: 0, error: errorMessage(err) });
      return { status: "failed", processed: 0, failed: 0, remaining: 0 };
    }

    const scan = await scanWatchInputFiles(
      folders.inputReal,
      row.processedAction,
      row.processedFiles,
    );

    // Keep a remembered fingerprint only while the file is still there and
    // unchanged; a deleted or edited file drops out and runs again if it
    // comes back different.
    const processedFiles: Record<string, string> = {};
    for (const [name, fingerprint] of Object.entries(scan.currentFingerprints)) {
      if (row.processedFiles[name] === fingerprint) processedFiles[name] = fingerprint;
    }

    let processed = 0;
    let attempted = 0;
    const failures: string[] = [];
    const usedOutputNames = new Set<string>();
    const startedAt = Date.now();
    for (const file of scan.eligible) {
      if (processed >= SCHEDULE_MAX_FILES_PER_RUN) break;
      if (Date.now() - startedAt > SCHEDULE_RUN_BUDGET_MS) break;
      attempted++;
      try {
        const result = await runFileThroughSteps(file, steps, row.id);
        const outputName = uniqueOutputName(result.filename, usedOutputNames);
        await writeWatchOutputAtomically(folders.outputReal, outputName, result.buffer);
        if (row.processedAction === "move") {
          await archiveProcessedWatchInput(folders.inputReal, file.name);
        } else {
          processedFiles[file.name] = file.fingerprint;
        }
        processed++;
      } catch (err) {
        failures.push(`${file.name}: ${errorMessage(err)}`);
        logger.warn(
          { err, scheduleId: row.id, filename: file.name },
          "Scheduled pipeline file failed",
        );
      }
    }

    const status = failures.length > 0 ? "failed" : "completed";
    const error =
      failures.length === 0
        ? null
        : `${failures.length} of ${attempted} files failed. ${failures[0]}`;
    await recordOutcome(row, {
      status,
      processed,
      error,
      ...(row.processedAction === "skip" && { processedFiles }),
    });
    return {
      status,
      processed,
      failed: failures.length,
      remaining: scan.eligible.length - attempted,
    };
  } catch (err) {
    logger.error({ err, scheduleId: row.id }, "Scheduled pipeline run failed");
    await recordOutcome(row, { status: "failed", processed: 0, error: errorMessage(err) }).catch(
      (writeErr) => {
        logger.error({ err: writeErr, scheduleId: row.id }, "Failed to record a scheduled run");
      },
    );
    throw err;
  } finally {
    stopHeartbeat();
  }
}
