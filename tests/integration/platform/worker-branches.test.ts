/**
 * Integration tests for BullMQ worker branches that the tool-route suites
 * never reach: OTel span wrapping, tool_used / pipeline_executed analytics on
 * success and on every failure class, scratchPath + extraOutputs output
 * resolution, the generated-PDF producer scrub hook, cancel vs timeout
 * terminal classification, pipeline finalize (missing row, failed step,
 * success, last-step-without-output), batch-child outcome recording,
 * batch-finalize manifest assembly, and the system pool's unknown-job path.
 *
 * Follows the worker-timeout.test.ts harness: no HTTP app is built. Tools are
 * registered directly in the process registry, jobs are enqueued via
 * enqueueToolJob, and the real workers drain them against this fork's
 * Postgres + Redis.
 *
 * The analytics gate is forced ON (test seams + non-production baked
 * override) so the worker's analytics blocks execute; trackEvent itself is
 * mocked, so nothing leaves the process.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  ANALYTICS_EVENTS,
  ONBOARDING_FIRST_PROCESSED_KEY,
  TOOLS,
  ToolInputError,
} from "@snapotter/shared";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Makes the finalize die before its own failure handling (readBatchCounters
// runs outside the packaging try/catch), so the worker failed-handler safety
// net is the only thing standing between a crash and a hung degraded client.
const batchProgressMock = vi.hoisted(() => ({
  failCountersForParentId: null as string | null,
  failRecordOutcomeForParentId: null as string | null,
  recordOutcomeCalls: [] as Array<{ parentId: string; filename: string; error?: string }>,
}));

vi.mock("../../../apps/api/src/jobs/batch-progress.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../apps/api/src/jobs/batch-progress.js")>();
  return {
    ...actual,
    readBatchCounters: async (parentId: string) => {
      if (batchProgressMock.failCountersForParentId === parentId) {
        throw new Error("injected counters outage");
      }
      return actual.readBatchCounters(parentId);
    },
    recordChildOutcome: async (
      parentId: string,
      totalFiles: number,
      filename: string,
      error?: string,
    ) => {
      batchProgressMock.recordOutcomeCalls.push({ parentId, filename, error });
      if (batchProgressMock.failRecordOutcomeForParentId === parentId) {
        throw new Error("injected record outcome outage");
      }
      return actual.recordChildOutcome(parentId, totalFiles, filename, error);
    },
  };
});

const progressMock = vi.hoisted(() => ({
  failCancelGuardedOnceFor: new Set<string>(),
  failPublishEphemeralFor: null as string | null,
  failUpdateSingleFor: null as string | null,
}));

vi.mock("../../../apps/api/src/routes/progress.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/routes/progress.js")>();
  return {
    ...actual,
    cancelSingleJobGuarded: async (args: Parameters<typeof actual.cancelSingleJobGuarded>[0]) => {
      if (progressMock.failCancelGuardedOnceFor.delete(args.jobId)) {
        throw new Error("injected cancel guarded outage");
      }
      return actual.cancelSingleJobGuarded(args);
    },
    publishEphemeral: (payload: Parameters<typeof actual.publishEphemeral>[0]) => {
      if (progressMock.failPublishEphemeralFor === payload.jobId) {
        throw new Error("injected ephemeral publish outage");
      }
      return actual.publishEphemeral(payload);
    },
    updateSingleFileProgress: async (
      progress: Parameters<typeof actual.updateSingleFileProgress>[0],
    ) => {
      if (progressMock.failUpdateSingleFor === progress.jobId) {
        throw new Error("injected update single progress outage");
      }
      return actual.updateSingleFileProgress(progress);
    },
    updateSingleFileProgressAtomically: async (
      progress: Parameters<typeof actual.updateSingleFileProgressAtomically>[0],
      mutateAuthoritative: Parameters<typeof actual.updateSingleFileProgressAtomically>[1],
    ) => {
      if (progressMock.failUpdateSingleFor === progress.jobId) {
        return actual.updateSingleFileProgressAtomically(progress, async (tx) => {
          await mutateAuthoritative(tx);
          throw new Error("injected update single progress outage");
        });
      }
      return actual.updateSingleFileProgressAtomically(progress, mutateAuthoritative);
    },
  };
});

const reported = vi.hoisted(() => ({ errors: [] as unknown[] }));

vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>();
  return {
    ...actual,
    reportError: async (
      err: unknown,
      ctx: Parameters<typeof actual.reportError>[1],
    ): Promise<void> => {
      reported.errors.push(err);
      return actual.reportError(err, ctx);
    },
  };
});

import type { ToolJobData } from "../../../apps/api/src/jobs/types.js";
import type { ToolProcessCtx } from "../../../apps/api/src/routes/tool-factory.js";
import { waitForTerminalFrame } from "../../helpers/terminal-frame.js";

// The jobs.progress column is typed without the batch counters the worker
// persists into the same jsonb value; the cast lets a seed row carry them.
type JobProgress = NonNullable<typeof schema.jobs.$inferInsert.progress>;

// Capture the worker's analytics emissions without a PostHog client.
// importOriginal keeps the rest of the module real (captureException etc.).
vi.mock("../../../apps/api/src/lib/analytics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/analytics.js")>();
  return { ...actual, trackEvent: vi.fn(async () => {}) };
});

const { eq } = await import("drizzle-orm");
const { env } = await import("../../../apps/api/src/config.js");
const { db, schema } = await import("../../../apps/api/src/db/index.js");
const { runMigrations } = await import("../../../apps/api/src/db/migrate.js");
const { markBatchCanceled } = await import("../../../apps/api/src/jobs/batch-progress.js");
const { requestCancel, startCancelListener, stopCancelListener } = await import(
  "../../../apps/api/src/jobs/cancel.js"
);
const { sharedRedis } = await import("../../../apps/api/src/jobs/connection.js");
const { registerAiJobHandler } = await import("../../../apps/api/src/jobs/ai-handlers.js");
const { enqueueToolJob } = await import("../../../apps/api/src/jobs/enqueue.js");
const { closeQueues, getQueue } = await import("../../../apps/api/src/jobs/queues.js");
const { bullPrefix } = await import("../../../apps/api/src/jobs/types.js");
const { closeWorkers, startWorkers } = await import("../../../apps/api/src/jobs/worker.js");
const { trackEvent } = await import("../../../apps/api/src/lib/analytics.js");
const { __resetGateForTests, __setReaderForTests, refreshAnalyticsGate } = await import(
  "../../../apps/api/src/lib/analytics-gate.js"
);
const { getObjectBuffer, getObjectSize, putObject } = await import(
  "../../../apps/api/src/lib/object-storage.js"
);
const { logger } = await import("../../../apps/api/src/lib/logger.js");
const { InputValidationError } = await import("../../../apps/api/src/modality/contract.js");
const { MAX_BUFFERED_OUTPUT_BYTES } = await import("../../../apps/api/src/jobs/output-resolve.js");
const { registerToolProcessFn } = await import("../../../apps/api/src/routes/tool-factory.js");

const trackEventMock = vi.mocked(trackEvent);

// ── Test-only tools ─────────────────────────────────────────────

const passthroughSchema = { parse: (v: unknown) => v } as never;

const unusedLegacyProcess = async (): Promise<{
  buffer: Buffer;
  filename: string;
  contentType: string;
}> => {
  throw new Error("legacy process must not run when processV2 is registered");
};

// Intentionally broken PDF: the %PDF header is enough for filename and scrub
// dispatch, but no renderer can produce a preview from it.
const PDF_JUNK = Buffer.from("%PDF-1.4\n% deliberately truncated: no body, no xref\n");

// "image-to-pdf" is a real catalog id and a member of SCRUB_PDF_PRODUCER_TOOLS.
// The registry is empty in this harness (no HTTP routes are loaded), so
// registering it here drives the producer-scrub branch for the primary output
// and the per-extra-output scrub ternary, plus scratchPath resolution for both
// the primary output and an extra output.
registerToolProcessFn({
  toolId: "image-to-pdf",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async (ctx) => {
    const primaryPath = join(ctx.scratchDir, "out.pdf");
    await writeFile(primaryPath, PDF_JUNK);
    const notesPath = join(ctx.scratchDir, "notes.txt");
    await writeFile(notesPath, "hello notes");
    ctx.report(50, "halfway");
    return {
      scratchPath: primaryPath,
      filename: "out.pdf",
      contentType: "application/pdf",
      resultPayload: { pages: 1 },
      extraOutputs: [
        { name: "extra.pdf", buffer: PDF_JUNK, contentType: "application/pdf" },
        { name: "notes.txt", scratchPath: notesPath, contentType: "text/plain" },
      ],
    };
  },
});

// Emits a sparse scratch file just over the 1.5 GiB buffering cap. stat()
// reports the full size without the test writing real bytes, which drives the
// worker's streamed-output branch: putObjectStream instead of readFile, no
// poster preview, byte counts from the stream (issue #841, Sentry NODE-2Z).
registerToolProcessFn({
  toolId: "wt-huge",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async (ctx) => {
    const hugePath = join(ctx.scratchDir, "huge.bin");
    await writeFile(hugePath, "");
    await truncate(hugePath, MAX_BUFFERED_OUTPUT_BYTES + 1);
    return {
      scratchPath: hugePath,
      filename: "huge.bin",
      contentType: "application/octet-stream",
    };
  },
});

registerToolProcessFn({
  toolId: "wt-no-output",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async () => ({ filename: "x.bin", contentType: "application/octet-stream" }),
});

registerToolProcessFn({
  toolId: "wt-bad-extra",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async () => ({
    buffer: Buffer.from("primary"),
    filename: "primary.bin",
    contentType: "application/octet-stream",
    extraOutputs: [{ name: "bad.bin", contentType: "application/octet-stream" }],
  }),
});

registerToolProcessFn({
  toolId: "wt-invalid",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async () => {
    throw new InputValidationError("That file looks wrong", 422);
  },
});

let toolInputRuns = 0;
const DEFAULT_TOOL_INPUT_MESSAGE = "remote resources are disabled: http://127.0.0.1:9/x.png";
registerToolProcessFn({
  toolId: "wt-tool-input",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async ({ settings }) => {
    toolInputRuns++;
    const message =
      (settings as { message?: string } | undefined)?.message ?? DEFAULT_TOOL_INPUT_MESSAGE;
    throw new ToolInputError(message);
  },
});

registerToolProcessFn({
  toolId: "wt-echo",
  settingsSchema: passthroughSchema,
  process: async (inputBuffer: Buffer, _settings: unknown, filename: string) => ({
    buffer: inputBuffer,
    filename,
    contentType: "image/png",
  }),
});

registerToolProcessFn({
  toolId: "wt-boom",
  settingsSchema: passthroughSchema,
  process: async () => {
    throw new Error("boom");
  },
});

// Never resolves on its own; rejects when the worker's AbortSignal fires
// (either a user cancel or the timeout guard).
registerToolProcessFn({
  toolId: "wt-sleepy",
  settingsSchema: passthroughSchema,
  process: (_inputBuffer: Buffer, _settings: unknown, _filename: string, ctx?: ToolProcessCtx) =>
    new Promise<{ buffer: Buffer; filename: string; contentType: string }>((_resolve, reject) => {
      const signal = ctx?.signal;
      if (!signal) {
        reject(new Error("wt-sleepy requires an abort signal"));
        return;
      }
      if (signal.aborted) {
        reject(new Error("aborted before start"));
        return;
      }
      signal.addEventListener("abort", () => reject(new Error("aborted by signal")), {
        once: true,
      });
    }),
});

// Workspace dir + migrations (test-server.ts normally does this; this harness
// bypasses the app the same way worker-timeout.test.ts does).
mkdirSync(process.env.WORKSPACE_PATH ?? "", { recursive: true });
await runMigrations();

// ── Helpers ─────────────────────────────────────────────────────

type JobRow = typeof schema.jobs.$inferSelect;

async function waitFor<T>(probe: () => Promise<T | undefined>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`);
    await delay(150);
  }
}

async function jobRow(jobId: string): Promise<JobRow | undefined> {
  const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  return row;
}

async function terminalRow(jobId: string, timeoutMs = 20_000): Promise<JobRow> {
  return waitFor(async () => {
    const row = await jobRow(jobId);
    return row && row.status !== "queued" && row.status !== "processing" ? row : undefined;
  }, timeoutMs);
}

/**
 * Batch outcome counters as recordChildOutcome leaves them. The worker
 * writes them after the child's own jobs row has settled, so a bare read
 * right after terminalRow() can observe the pre-write state (#1107). Polls
 * until the counter exists and, for a failure, until its error entry has
 * been pushed too (the counter is bumped before the list).
 */
async function batchOutcome(
  parentId: string,
  counter: "done" | "failed",
): Promise<{ count: string; errors: Array<{ filename: string; error: string }> }> {
  const base = `${bullPrefix()}:batch:${parentId}`;
  return waitFor(async () => {
    const count = await sharedRedis().get(`${base}:${counter}`);
    if (count === null) return undefined;
    const errors = await sharedRedis().lrange(`${base}:errors`, 0, -1);
    if (counter === "failed" && errors.length === 0) return undefined;
    return { count, errors: errors.map((e) => JSON.parse(e)) };
  }, 10_000);
}

/**
 * Re-reads the BullMQ job hash after getState() reports a terminal ZSET
 * membership (#2900). BullMQ's moveToFailed / moveToCompleted Lua script
 * updates attemptsMade, failedReason, and returnvalue atomically with the
 * state transition, so a getJob() call that ran before getState() can hold a
 * pre-transition snapshot if the script lands between the two Redis calls.
 */
async function failedQueueJob(
  pool: Parameters<typeof getQueue>[0],
  jobId: string,
  timeoutMs = 10_000,
) {
  return waitFor(async () => {
    const queueJob = await getQueue(pool).getJob(jobId);
    if (!queueJob || (await queueJob.getState()) !== "failed") return undefined;
    return await getQueue(pool).getJob(jobId);
  }, timeoutMs);
}

async function settledQueueJob(
  pool: Parameters<typeof getQueue>[0],
  jobId: string,
  timeoutMs = 20_000,
) {
  return waitFor(async () => {
    const job = await getQueue(pool).getJob(jobId);
    if (!job) return undefined;
    const state = await job.getState();
    if (state !== "completed" && state !== "failed") return undefined;
    const settled = await getQueue(pool).getJob(jobId);
    return settled ? { state, returnvalue: settled.returnvalue } : undefined;
  }, timeoutMs);
}

/** Poll the mocked trackEvent until minCount events for this distinctId exist. */
async function emittedEvents(
  event: string,
  distinctId: string,
  minCount = 1,
): Promise<Record<string, unknown>[]> {
  return waitFor(async () => {
    const calls = trackEventMock.mock.calls
      .filter((call) => call[0] === event && call[2] === distinctId)
      .map((call) => call[1]);
    return calls.length >= minCount ? calls : undefined;
  }, 10_000);
}

function toolJob(
  overrides: Partial<ToolJobData> & Pick<ToolJobData, "jobId" | "toolId">,
): ToolJobData {
  return {
    jobId: overrides.jobId,
    toolId: overrides.toolId,
    userId: overrides.userId ?? null,
    pool: overrides.pool ?? "image",
    inputRefs: overrides.inputRefs ?? [],
    filename: overrides.filename ?? "input.png",
    settings: overrides.settings ?? {},
    kind: overrides.kind ?? "tool",
    analyticsDistinctId: overrides.analyticsDistinctId ?? overrides.jobId,
    stepIndex: overrides.stepIndex,
    totalSteps: overrides.totalSteps,
    prevJobId: overrides.prevJobId,
    parentId: overrides.parentId,
    totalFiles: overrides.totalFiles,
    fileId: overrides.fileId,
    saveMode: overrides.saveMode,
    clientJobId: overrides.clientJobId,
    _otel: overrides._otel,
  };
}

async function seedInput(jobId: string, filename: string, bytes: Buffer): Promise<string> {
  const ref = `uploads/${jobId}/${filename}`;
  await putObject(ref, bytes);
  return ref;
}

const TRACEPARENT = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

beforeAll(async () => {
  // Force the analytics gate ON so the worker's tool_used/pipeline_executed
  // blocks run. The baked override only applies outside production builds,
  // and both kill-switch env vars are pinned to their "on" values so a local
  // .env cannot flip the gate. trackEvent is mocked above: no egress.
  vi.stubEnv("SNAPOTTER_TELEMETRY", "1");
  vi.stubEnv("ANALYTICS_ENABLED", "true");
  vi.stubEnv("ANALYTICS_BAKED_OVERRIDE", "on");
  __setReaderForTests(async () => true);
  await refreshAnalyticsGate();

  await startCancelListener();
  startWorkers();
});

afterAll(async () => {
  await closeWorkers();
  await stopCancelListener();
  await closeQueues();
  __resetGateForTests();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  trackEventMock.mockClear();
});

describe("tool job success path", () => {
  it("resolves scratchPath outputs, scrubs generated PDFs, stores extras, and emits tool_used", async () => {
    const jobId = randomUUID();
    const input = Buffer.from("fake-png-input");
    const inputRef = await seedInput(jobId, "photo.png", input);

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "image-to-pdf",
        inputRefs: [inputRef],
        filename: "photo.png",
        // Exercises the traceparent extraction + span-wrapped run path.
        _otel: { traceparent: TRACEPARENT },
      }),
    );

    const row = await terminalRow(jobId, 25_000);
    expect(row.status).toBe("completed");
    expect(row.attempts).toBe(1);
    expect(row.outputRefs).toEqual([
      `outputs/${jobId}/out.pdf`,
      `outputs/${jobId}/extra.pdf`,
      `outputs/${jobId}/notes.txt`,
    ]);
    expect(row.bytesIn).toBe(input.length);
    expect(row.bytesOut).toBeGreaterThan(0);

    // Primary and extras really landed in object storage. The PDF bytes may
    // or may not have been producer-scrubbed depending on PyMuPDF
    // availability (the scrub is best-effort by design), but the output is
    // always a %PDF payload.
    const primary = await getObjectBuffer(`outputs/${jobId}/out.pdf`);
    expect(primary.subarray(0, 4).toString("utf8")).toBe("%PDF");
    const extraPdf = await getObjectBuffer(`outputs/${jobId}/extra.pdf`);
    expect(extraPdf.subarray(0, 4).toString("utf8")).toBe("%PDF");
    const notes = await getObjectBuffer(`outputs/${jobId}/notes.txt`);
    expect(notes.toString("utf8")).toBe("hello notes");

    const result = (row.progress?.result ?? {}) as Record<string, unknown>;
    expect(result.downloadUrl).toBe(`/api/v1/download/${jobId}/out.pdf`);
    expect(result.pages).toBe(1);
    // No fileId on the job, so no library auto-save happened.
    expect(result).not.toHaveProperty("savedFileId");

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("complete");
    expect(frame.percent).toBe(100);

    const catalog = TOOLS.find((tool) => tool.id === "image-to-pdf");
    expect(catalog).toBeDefined();
    const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
    expect(events).toHaveLength(1);
    const props = events[0];
    expect(props.status).toBe("completed");
    expect(props.tool_id).toBe("image-to-pdf");
    expect(props.is_batch).toBe(false);
    expect(props.is_ai_tool).toBe(false);
    expect(props.input_format).toBe("png");
    expect(props.output_format).toBe("pdf");
    expect(props.bytes_in).toBe(input.length);
    expect(props.category).toBe(catalog?.category);
    expect(props.execution_hint).toBe(catalog?.executionHint);

    // First successful processing stamps the onboarding survey gate
    // (fire-and-forget write, so poll).
    await waitFor(async () => {
      const [setting] = await db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.key, ONBOARDING_FIRST_PROCESSED_KEY));
      return setting ?? undefined;
    }, 10_000);
  }, 30_000);
});

describe("streamed over-cap output", () => {
  it("streams an output past the buffering cap to storage with correct sizes and no preview", async () => {
    const size = MAX_BUFFERED_OUTPUT_BYTES + 1;
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.bin", Buffer.from("x"));

    await enqueueToolJob(
      toolJob({ jobId, toolId: "wt-huge", inputRefs: [inputRef], filename: "in.bin" }),
    );

    // Streaming 1.5 GiB of sparse zeros through putObjectStream takes real
    // wall-clock; the fast-pool timeout (120s default) has ample headroom.
    const row = await terminalRow(jobId, 110_000);
    expect(row.status).toBe("completed");
    expect(row.outputRefs).toEqual([`outputs/${jobId}/huge.bin`]);
    // Byte accounting comes from the stream, not a buffer that never existed.
    expect(row.bytesOut).toBe(size);
    expect(await getObjectSize(`outputs/${jobId}/huge.bin`)).toBe(size);

    const result = (row.progress?.result ?? {}) as Record<string, unknown>;
    expect(result.processedSize).toBe(size);
    expect(result.downloadUrl).toBe(`/api/v1/download/${jobId}/huge.bin`);
    // Poster previews need the bytes in memory; a streamed result ships without.
    expect(result).not.toHaveProperty("previewUrl");
  }, 120_000);
});

describe("tool job failure paths", () => {
  it("fails a tool returning neither buffer nor scratchPath after exhausting retries", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.png", Buffer.from("x"));

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "wt-no-output",
        inputRefs: [inputRef],
        filename: "in.png",
        // Failure with a span: exercises the span error-recording branch.
        _otel: { traceparent: TRACEPARENT },
      }),
    );

    const row = await terminalRow(jobId, 25_000);
    expect(row.status).toBe("failed");
    // Image pool defaults to 2 attempts; the terminal row reflects the final one.
    expect(row.attempts).toBe(2);
    expect(row.error?.message).toBe("Tool wt-no-output returned neither buffer nor scratchPath");

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("failed");
    expect(frame.error).toBe("Tool wt-no-output returned neither buffer nor scratchPath");

    // Only the final attempt reports (#4450), with the coarse "bug"
    // classification, the "processing" code for uncoded errors, and the
    // input size.
    const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
    expect(events).toHaveLength(1);
    const props = events[0];
    expect(props.status).toBe("failed");
    expect(props.error_code).toBe("processing");
    expect(props.error_kind).toBe("bug");
    expect(props.bytes_in).toBe(1);
    // Not a catalog tool, so the base props fall back.
    expect(props.category).toBe("unknown");
    expect(props.execution_hint).toBe("fast");

    // The queue job is terminally failed (this is what fired the pool's
    // failed-handler on the final attempt). Poll for it: the durable row and
    // analytics flip inside the processor's failure handling, before the
    // rejection propagates into BullMQ's own active -> failed move.
    await failedQueueJob("image", jobId);
  }, 30_000);

  it("fails when an extra output has neither buffer nor scratchPath", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.png", Buffer.from("x"));

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "wt-bad-extra",
        pool: "ai",
        inputRefs: [inputRef],
        filename: "in.png",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("failed");
    // AI pool enqueues with a single attempt: no retry.
    expect(row.attempts).toBe(1);
    expect(row.error?.message).toBe('Extra output "bad.bin" has neither buffer nor scratchPath');
  });

  it("classifies a worker-side InputValidationError as user input, not a bug, and does not retry it (#1176)", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.png", Buffer.from("x"));
    const errorSpy = vi.spyOn(logger, "error");

    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "wt-invalid",
          // Image pool enqueues with attempts: 2; validation errors must settle on attempt 1.
          pool: "image",
          inputRefs: [inputRef],
          filename: "in.png",
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("failed");
      expect(row.attempts).toBe(1);
      expect(row.error).toMatchObject({ message: "That file looks wrong", httpStatus: 422 });

      const failedJob = await failedQueueJob("image", jobId);
      expect(failedJob.attemptsMade).toBe(1);

      const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
      expect(events).toHaveLength(1);
      const props = events[0];
      expect(props.status).toBe("failed");
      expect(props.error_kind).toBe("input");
      expect(props.error_code).toBe("processing");

      expect(
        errorSpy.mock.calls.some(
          ([ctx, msg]) =>
            msg === "tool job failed" && (ctx as { jobId?: string } | undefined)?.jobId === jobId,
        ),
      ).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("does not retry a worker-side ToolInputError or log it as a server fault (#1176)", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(
      jobId,
      "in.html",
      Buffer.from("<img src='http://127.0.0.1:9/x.png'>"),
    );
    const errorSpy = vi.spyOn(logger, "error");
    toolInputRuns = 0;
    reported.errors.length = 0;

    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "wt-tool-input",
          // Docs pool enqueues with attempts: 2.
          pool: "docs",
          inputRefs: [inputRef],
          filename: "in.html",
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("failed");
      expect(row.attempts).toBe(1);
      expect(toolInputRuns).toBe(1);
      expect(row.error).toMatchObject({
        message: "remote resources are disabled: http://127.0.0.1:9/x.png",
        httpStatus: 400,
      });

      // Pin #2900: if moveToFailed lands between getJob() and getState(), the
      // Job instance on which getState() was called still holds the pre-script
      // attemptsMade=0 snapshot. failedQueueJob must re-read getJob() after
      // getState() reports "failed".
      const docsQueue = getQueue("docs");
      const realGetJob = docsQueue.getJob.bind(docsQueue);
      let injectedSplitRead = false;
      const getJobSpy = vi.spyOn(docsQueue, "getJob").mockImplementation(async (id) => {
        const job = await realGetJob(id);
        if (job && id === jobId && !injectedSplitRead) {
          const realGetState = job.getState.bind(job);
          job.getState = async () => {
            const state = await realGetState();
            if (state === "failed" && !injectedSplitRead) {
              injectedSplitRead = true;
              job.attemptsMade = 0;
            }
            return state;
          };
        }
        return job;
      });
      const failedJob = await failedQueueJob("docs", jobId).finally(() => {
        getJobSpy.mockRestore();
      });
      expect(failedJob.attemptsMade).toBe(1);

      const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        status: "failed",
        error_kind: "input",
        error_code: "processing",
      });

      expect(
        errorSpy.mock.calls.some(
          ([ctx, msg]) =>
            msg === "tool job failed" && (ctx as { jobId?: string } | undefined)?.jobId === jobId,
        ),
      ).toBe(false);
      expect(
        reported.errors.some(
          (e) =>
            (e as { isToolInputError?: boolean; message?: string } | null)?.isToolInputError ===
              true &&
            (e as Error).message === "remote resources are disabled: http://127.0.0.1:9/x.png",
        ),
      ).toBe(true);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("records a ToolInputError on the ai pool as rejected input, without a server-fault log", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "small.png", Buffer.from("x"));
    const errorSpy = vi.spyOn(logger, "error");

    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "wt-tool-input",
          // The ai pool is where an image handed to a sidecar raises this, and
          // it enqueues with a single attempt.
          pool: "ai",
          inputRefs: [inputRef],
          filename: "small.png",
          settings: { message: "That image is too small" },
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("failed");
      expect(row.attempts).toBe(1);
      expect(row.error).toMatchObject({
        message: "That image is too small",
        httpStatus: 400,
      });

      const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: "failed", error_kind: "input" });

      expect(
        errorSpy.mock.calls.some(
          ([ctx, msg]) =>
            msg === "tool job failed" && (ctx as { jobId?: string } | undefined)?.jobId === jobId,
        ),
      ).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("does not retry INPUT_MISSING when a queued input has vanished (#1176)", async () => {
    const jobId = randomUUID();
    reported.errors.length = 0;

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "wt-echo",
        // Image pool enqueues with attempts: 2; a missing input stays missing.
        pool: "image",
        inputRefs: [`uploads/${jobId}/vanished.png`],
        filename: "vanished.png",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("failed");
    expect(row.attempts).toBe(1);
    expect(row.error?.message).toBe("Input file is no longer available. Upload it again.");

    const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      status: "failed",
      error_code: "INPUT_MISSING",
      error_kind: "operational",
    });

    const failedJob = await failedQueueJob("image", jobId);
    expect(failedJob.attemptsMade).toBe(1);

    const missingReports = reported.errors.filter(
      (e) => (e as { code?: string } | null)?.code === "INPUT_MISSING",
    );
    expect(missingReports).toHaveLength(1);
  });

  it("cancels an active job: canceled row, ephemeral terminal frame, cancelled analytics", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.png", Buffer.from("x"));

    await enqueueToolJob(
      toolJob({ jobId, toolId: "wt-sleepy", inputRefs: [inputRef], filename: "in.png" }),
    );

    // The row flips to "processing" inside the processor, so the BullMQ job
    // is active by the time we request the cancel.
    await waitFor(async () => {
      const row = await jobRow(jobId);
      return row?.status === "processing" ? row : undefined;
    });
    expect(await requestCancel(jobId)).toBe(true);

    const row = await terminalRow(jobId);
    expect(row.status).toBe("canceled");
    expect(row.error?.message).toBe("Canceled");
    // UnrecoverableError: canceled jobs are never retried.
    expect(row.attempts).toBe(1);

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("failed");
    expect(frame.error).toBe("Canceled");

    const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
    const props = events[0];
    expect(props.status).toBe("failed");
    expect(props.error_code).toBe("cancelled");
    expect(props.error_kind).toBe("cancelled");
  });

  it("times out a job on both attempts and emits timeout analytics", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "in.png", Buffer.from("x"));
    const mutableEnv = env as { JOB_TIMEOUT_FAST_S: number };
    const originalTimeout = mutableEnv.JOB_TIMEOUT_FAST_S;
    mutableEnv.JOB_TIMEOUT_FAST_S = 1;

    try {
      await enqueueToolJob(
        toolJob({ jobId, toolId: "wt-sleepy", inputRefs: [inputRef], filename: "in.png" }),
      );

      const row = await terminalRow(jobId, 25_000);
      expect(row.status).toBe("failed");
      expect(row.attempts).toBe(2);
      expect(row.error?.message).toMatch(/timed out after 1s/i);

      // The first attempt's timeout is retried, so only the second reports (#4450).
      const events = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, jobId);
      expect(events).toHaveLength(1);
      const props = events[0];
      expect(props.status).toBe("failed");
      expect(props.error_code).toBe("timeout");
      expect(props.error_kind).toBe("timeout");
      expect(props.bytes_in).toBe(1);
    } finally {
      mutableEnv.JOB_TIMEOUT_FAST_S = originalTimeout;
    }
  }, 30_000);
});

describe("pipeline finalize", () => {
  it("reports a failed pipeline step through reportError while returning a failure marker (#951)", async () => {
    const flowId = `pf-step-${randomUUID()}`;
    const stepId = `${flowId}-s0`;
    const inputRef = await seedInput(stepId, "step.png", Buffer.from("step-bytes"));
    await db.insert(schema.jobs).values({
      id: stepId,
      type: "pipeline-step",
      toolId: "wt-boom",
      pool: "image",
      status: "queued",
      inputRefs: [inputRef],
    });

    reported.errors.length = 0;
    await getQueue("image").add(
      "wt-boom",
      toolJob({
        jobId: stepId,
        toolId: "wt-boom",
        kind: "pipeline-step",
        stepIndex: 0,
        totalSteps: 1,
        inputRefs: [inputRef],
        filename: "step.png",
      }),
      { jobId: stepId, attempts: 1 },
    );

    const row = await terminalRow(stepId);
    expect(row.status).toBe("failed");
    expect(row.error?.message).toBe("boom");

    const settled = await settledQueueJob("image", stepId);
    expect(settled.state).toBe("completed");
    expect(settled.returnvalue?.resultPayload).toEqual({ failed: true, error: "boom" });
    expect(reported.errors.some((e) => e instanceof Error && e.message === "boom")).toBe(true);
  });

  it("fails the pipeline when a step row is missing", async () => {
    const jobId = `pf-${randomUUID()}`;
    reported.errors.length = 0;

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 1,
        filename: "chain.png",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("failed");
    expect(row.error?.message).toBe("Step 1: Step 1 row not found");

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("failed");
    expect(frame.error).toBe("Step 1: Step 1 row not found");
    expect(
      reported.errors.some((e) => e instanceof Error && e.message === "Step 1 row not found"),
    ).toBe(true);

    const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
    const props = events[0];
    expect(props.status).toBe("failed");
    expect(props.step_count).toBe(1);
    expect(props.tool_ids).toEqual([]);
    expect(props.is_batch).toBe(false);
    expect(props.file_count).toBe(1);
  });

  it("commits a canceled run and emits canceled analytics when a flagged step was canceled", async () => {
    const jobId = `pf-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "canceled",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      error: { message: "Canceled" },
    });
    // The realistic sub-1h shape: the flag is still live alongside the
    // canceled step. The label no longer depends on the flag (#809); the
    // expired-flag twin below pins that.
    await markBatchCanceled(jobId);

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 1,
        filename: "chain.png",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("canceled");
    expect(row.error?.message).toBe("Canceled");

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("failed");
    expect(frame.error).toBe("Canceled");

    const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
    const props = events[0];
    expect(props.status).toBe("canceled");
    expect(props.is_batch).toBe(false);
    expect(props.file_count).toBe(1);
  });

  it("commits a canceled run when the cancel flag expired before the finalize (#809)", async () => {
    const jobId = `pf-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "canceled",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      error: { message: "Canceled" },
    });
    // No markBatchCanceled: a tail longer than the flag's 1h TTL reaches the
    // finalize after the flag expired. The durable canceled row alone must
    // prove the cancel (#809).

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 1,
        filename: "chain.png",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("canceled");
    expect(row.error?.message).toBe("Canceled");

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.phase).toBe("failed");
    expect(frame.error).toBe("Canceled");

    const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
    expect(events[0].status).toBe("canceled");
  });

  it("propagates a failed step, records the batch outcome, and emits failed analytics", async () => {
    const jobId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "completed",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      outputRefs: ["outputs/seed/mid.png"],
      bytesIn: 10,
      bytesOut: 8,
    });
    await db.insert(schema.jobs).values({
      id: `${jobId}-s1`,
      type: "pipeline-step",
      status: "failed",
      toolId: "compress",
      pool: "image",
      inputRefs: [],
      error: { message: "kaboom" },
    });

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 2,
        filename: "b.png",
        parentId: batchParent,
        totalFiles: 1,
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("failed");
    expect(row.error?.message).toBe("Step 2: kaboom");

    // Child outcome recorded against the pipeline-batch parent. Outcomes are
    // nonterminal since #750 (only batch-finalize publishes the terminal
    // frame, after the durable ZIP exists), so the record shows up in the
    // Redis counters and the parent row's persisted counts.
    const outcome = await batchOutcome(batchParent, "failed");
    expect(outcome.count).toBe("1");
    expect(outcome.errors).toEqual([{ filename: "b.png", error: "Step 2: kaboom" }]);
    const parentRow = await waitFor(async () => {
      const candidate = await jobRow(batchParent);
      return candidate?.status === "processing" ? candidate : undefined;
    });
    expect(parentRow.progress).toMatchObject({
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 1,
    });

    const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
    const props = events[0];
    expect(props.status).toBe("failed");
    expect(props.step_count).toBe(2);
    // Only steps that completed are counted in the tool list.
    expect(props.tool_ids).toEqual(["resize"]);
  });

  it("assembles the pipeline result, copies the last output, and emits completed analytics", async () => {
    const jobId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    const finalBytes = Buffer.from("final-bytes");
    await putObject("outputs/seed-success/final.png", finalBytes);
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "completed",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      outputRefs: ["outputs/seed-success/mid.png"],
      bytesIn: 10,
      bytesOut: 8,
    });
    await db.insert(schema.jobs).values({
      id: `${jobId}-s1`,
      type: "pipeline-step",
      status: "completed",
      toolId: "compress",
      pool: "image",
      inputRefs: [],
      outputRefs: ["outputs/seed-success/final.png"],
      bytesIn: 8,
      bytesOut: 5,
    });

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 2,
        filename: "chain.png",
        parentId: batchParent,
        totalFiles: 1,
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("completed");
    expect(row.outputRefs).toEqual([`outputs/${jobId}/final.png`]);
    expect(row.bytesIn).toBe(10);
    expect(row.bytesOut).toBe(5);

    // The last step's output was copied under the pipeline job id so the
    // legacy download URL resolves.
    const copied = await getObjectBuffer(`outputs/${jobId}/final.png`);
    expect(copied.toString("utf8")).toBe("final-bytes");

    const result = (row.progress?.result ?? {}) as Record<string, unknown>;
    expect(result.downloadUrl).toBe(`/api/v1/download/${jobId}/final.png`);
    expect(result.stepsCompleted).toBe(2);
    // PNG is browser-previewable, so no preview is generated for the result.
    expect(result).not.toHaveProperty("previewUrl");
    const steps = (result.steps ?? []) as Array<{ step: number; toolId: string; size: number }>;
    expect(steps).toEqual([
      { step: 1, toolId: "resize", size: 8 },
      { step: 2, toolId: "compress", size: 5 },
    ]);

    // Success recorded against the pipeline-batch parent; the record stays
    // nonterminal since #750 (the batch-finalize owns the terminal frame).
    const outcome = await batchOutcome(batchParent, "done");
    expect(outcome.count).toBe("1");
    expect(outcome.errors).toEqual([]);
    const parentRow = await waitFor(async () => {
      const candidate = await jobRow(batchParent);
      return candidate?.status === "processing" ? candidate : undefined;
    });
    expect(parentRow.progress).toMatchObject({
      totalFiles: 1,
      completedFiles: 1,
      failedFiles: 0,
    });

    const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
    const props = events[0];
    expect(props.status).toBe("completed");
    expect(props.tool_ids).toEqual(["resize", "compress"]);
    expect(props.is_batch).toBe(false);
    expect(props.file_count).toBe(1);
  });

  it("hard-fails the finalize job when the last step has no output ref", async () => {
    const jobId = `pf-${randomUUID()}`;
    const clientJobId = `pfc-${randomUUID()}`;
    await db.insert(schema.jobs).values([
      {
        id: `${jobId}-s0`,
        type: "pipeline-step",
        status: "completed",
        toolId: "noop",
        pool: "image",
        inputRefs: [],
        outputRefs: [],
      },
      {
        id: jobId,
        type: "pipeline",
        status: "processing",
        toolId: "pipeline",
        pool: "image",
        inputRefs: [],
      },
      // The client-facing row the SSE replays, stamped with the flow pointer as
      // routes/pipeline.ts creates it (#771, #2741).
      {
        id: clientJobId,
        type: "single",
        status: "processing",
        inputRefs: [],
        progress: { percent: 0, stage: "Preparing pipeline..." },
        settings: { pipelineFlowId: jobId },
      },
    ]);

    await getQueue("image").add(
      "pipeline-finalize",
      toolJob({
        jobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 1,
        filename: "chain.png",
        clientJobId,
      }),
      { jobId, attempts: 1 },
    );

    // This branch throws instead of writing a failure row, so the BullMQ job
    // itself fails after the pool's retry budget.
    const failedJob = await failedQueueJob("image", jobId, 25_000);
    expect(failedJob.failedReason).toContain("Last step has no output");

    // A degraded or 202 client is riding the SSE under clientJobId; without
    // a terminal frame it spins forever (#766 safety net, the pipeline twin
    // of the batch-finalize net from #750).
    const frame = await waitForTerminalFrame(clientJobId);
    expect(frame.type).toBe("single");
    expect(frame.phase).toBe("failed");
    expect(String(frame.error).length).toBeGreaterThan(0);

    // The client row goes terminal too, so replay after the Redis key
    // expires stays failed instead of resurrecting a processing spinner.
    const clientRow = await waitFor(async () => {
      const row = await jobRow(clientJobId);
      return row?.status === "failed" ? row : undefined;
    });
    expect(clientRow.completedAt).not.toBeNull();
  }, 30_000);

  it("the failed-handler safety net settles a crashed canceled finalize as canceled (#836)", async () => {
    const jobId = `pf-${randomUUID()}`;
    const clientJobId = `pfc-${randomUUID()}`;
    await db.insert(schema.jobs).values([
      {
        id: `${jobId}-s0`,
        type: "pipeline-step",
        status: "completed",
        toolId: "resize",
        pool: "image",
        inputRefs: [],
        outputRefs: ["outputs/seed/mid.png"],
        bytesIn: 10,
        bytesOut: 8,
      },
      {
        id: `${jobId}-s1`,
        type: "pipeline-step",
        status: "canceled",
        toolId: "compress",
        pool: "image",
        inputRefs: [],
        error: { message: "Canceled" },
      },
      {
        id: jobId,
        type: "pipeline",
        status: "processing",
        toolId: "pipeline",
        pool: "image",
        inputRefs: [],
      },
      {
        id: clientJobId,
        type: "single",
        status: "processing",
        inputRefs: [],
        progress: { percent: 0, stage: "Preparing pipeline..." },
        settings: { pipelineFlowId: jobId },
      },
    ]);
    await markBatchCanceled(clientJobId);

    // Fault both guarded writes inside the finalize and throw from the
    // ephemeral publish so the finalize job hard-fails with neither row
    // settled; the failed-handler safety net must consult the step rows and
    // settle both as canceled rather than "Pipeline processing failed".
    progressMock.failCancelGuardedOnceFor.add(jobId);
    progressMock.failCancelGuardedOnceFor.add(clientJobId);
    progressMock.failPublishEphemeralFor = clientJobId;
    try {
      await getQueue("image").add(
        "pipeline-finalize",
        toolJob({
          jobId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 2,
          filename: "chain.png",
          clientJobId,
        }),
        { jobId, attempts: 1 },
      );

      const frame = await waitForTerminalFrame(clientJobId);
      expect(frame.type).toBe("single");
      expect(frame.phase).toBe("failed");
      expect(frame.error).toBe("Canceled");

      const flowRow = await terminalRow(jobId);
      expect(flowRow.status).toBe("canceled");
      expect(flowRow.error?.message).toBe("Canceled");

      const aliasRow = await terminalRow(clientJobId);
      expect(aliasRow.status).toBe("canceled");
      expect(aliasRow.error?.message).toBe("Canceled");
    } finally {
      progressMock.failCancelGuardedOnceFor.clear();
      progressMock.failPublishEphemeralFor = null;
    }
  }, 30_000);

  it("the failed-handler safety net keeps the failed label when an earlier step failed before a canceled step (#836)", async () => {
    const jobId = `pf-${randomUUID()}`;
    const clientJobId = `pfc-${randomUUID()}`;
    await db.insert(schema.jobs).values([
      {
        id: `${jobId}-s0`,
        type: "pipeline-step",
        status: "failed",
        toolId: "resize",
        pool: "image",
        inputRefs: [],
        error: { message: "boom" },
      },
      {
        id: `${jobId}-s1`,
        type: "pipeline-step",
        status: "canceled",
        toolId: "compress",
        pool: "image",
        inputRefs: [],
        error: { message: "Canceled" },
      },
      {
        id: jobId,
        type: "pipeline",
        status: "processing",
        toolId: "pipeline",
        pool: "image",
        inputRefs: [],
      },
      {
        id: clientJobId,
        type: "single",
        status: "processing",
        inputRefs: [],
        progress: { percent: 0, stage: "Preparing pipeline..." },
        settings: { pipelineFlowId: jobId },
      },
    ]);

    progressMock.failUpdateSingleFor = clientJobId;
    try {
      await getQueue("image").add(
        "pipeline-finalize",
        toolJob({
          jobId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 2,
          filename: "chain.png",
          clientJobId,
        }),
        { jobId, attempts: 1 },
      );

      const frame = await waitForTerminalFrame(clientJobId);
      expect(frame.phase).toBe("failed");
      expect(frame.error).toBe("Pipeline processing failed");

      const flowRow = await terminalRow(jobId);
      expect(flowRow.status).toBe("failed");
      expect(flowRow.error?.message).toBe("Pipeline processing failed");

      const aliasRow = await terminalRow(clientJobId);
      expect(aliasRow.status).toBe("failed");
      expect(aliasRow.error?.message).toBe("Pipeline processing failed");
    } finally {
      progressMock.failUpdateSingleFor = null;
    }
  }, 30_000);

  it("commits the failed pipeline row and clientJobId alias row atomically and survives a terminal write fault on a pipeline-batch child (#3167)", async () => {
    const singleJobId = `pf-${randomUUID()}`;
    const clientJobId = `pfc-${randomUUID()}`;
    await db.insert(schema.jobs).values([
      {
        id: `${singleJobId}-s0`,
        type: "pipeline-step",
        status: "failed",
        toolId: "pdf-compress",
        pool: "image",
        inputRefs: [],
        error: {
          message: "qpdf is not installed",
          code: "ENGINE_UNAVAILABLE",
          details: "Check QPDF_PATH",
          httpStatus: 503,
        },
      },
      {
        id: singleJobId,
        type: "pipeline",
        status: "processing",
        toolId: "pipeline",
        pool: "image",
        inputRefs: [],
      },
      {
        id: clientJobId,
        type: "single",
        status: "processing",
        inputRefs: [],
        progress: { percent: 0, stage: "Preparing pipeline..." },
        settings: { pipelineFlowId: singleJobId },
      },
    ]);

    await getQueue("image").add(
      "pipeline-finalize",
      toolJob({
        jobId: singleJobId,
        toolId: "pipeline",
        kind: "pipeline-finalize",
        totalSteps: 1,
        filename: "doc.pdf",
        clientJobId,
      }),
      { jobId: singleJobId, attempts: 1 },
    );

    const frame = await waitForTerminalFrame(clientJobId);
    expect(frame).toMatchObject({
      jobId: clientJobId,
      type: "single",
      phase: "failed",
      percent: 0,
      error: "Step 1: qpdf is not installed",
      code: "ENGINE_UNAVAILABLE",
      details: "Check QPDF_PATH",
      httpStatus: 503,
    });

    const flowRow = await terminalRow(singleJobId);
    expect(flowRow.status).toBe("failed");
    expect(flowRow.error).toEqual({
      message: "Step 1: qpdf is not installed",
      code: "ENGINE_UNAVAILABLE",
      details: "Check QPDF_PATH",
      httpStatus: 503,
    });

    const aliasRow = await terminalRow(clientJobId);
    expect(aliasRow.status).toBe("failed");
    expect(aliasRow.error).toEqual({
      message: "Step 1: qpdf is not installed",
      code: "ENGINE_UNAVAILABLE",
      details: "Check QPDF_PATH",
      httpStatus: 503,
    });

    // Pipeline-batch child: a terminal DB write fault rolls back the transaction
    // without aborting recordChildOutcome, analytics, or the returned failure
    // marker that lets batch-finalize run.
    const batchChildId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${batchChildId}-s0`,
      type: "pipeline-step",
      status: "failed",
      toolId: "pdf-compress",
      pool: "image",
      inputRefs: [],
      error: {
        message: "qpdf is not installed",
        code: "ENGINE_UNAVAILABLE",
        details: "Check QPDF_PATH",
        httpStatus: 503,
      },
    });

    progressMock.failUpdateSingleFor = batchChildId;
    reported.errors.length = 0;
    try {
      await enqueueToolJob(
        toolJob({
          jobId: batchChildId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 1,
          filename: "doc.pdf",
          parentId: batchParent,
          totalFiles: 1,
        }),
      );

      const settledJob = await settledQueueJob("image", batchChildId);
      expect(settledJob.state).toBe("completed");
      expect(settledJob.returnvalue?.resultPayload).toMatchObject({
        error: "Step 1: qpdf is not installed",
        code: "ENGINE_UNAVAILABLE",
        details: "Check QPDF_PATH",
        httpStatus: 503,
        stepsCompleted: 0,
        steps: [],
      });

      const outcome = await batchOutcome(batchParent, "failed");
      expect(outcome.count).toBe("1");
      expect(outcome.errors).toEqual([
        { filename: "doc.pdf", error: "Step 1: qpdf is not installed" },
      ]);

      const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, batchChildId);
      expect(events[0].status).toBe("failed");

      const childRow = await jobRow(batchChildId);
      expect(childRow?.status).toBe("queued");
      expect(await sharedRedis().get(`${bullPrefix()}:terminal:${batchChildId}`)).toBeNull();

      expect(
        reported.errors.some(
          (e) => e instanceof Error && e.message === "injected update single progress outage",
        ),
      ).toBe(true);
    } finally {
      progressMock.failUpdateSingleFor = null;
    }
  }, 30_000);

  it("survives a batch counter fault after settling a canceled pipeline-batch file (#836)", async () => {
    const jobId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "canceled",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      error: { message: "Canceled" },
    });

    batchProgressMock.failRecordOutcomeForParentId = batchParent;
    reported.errors.length = 0;
    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 1,
          filename: "chain.png",
          parentId: batchParent,
          totalFiles: 1,
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("canceled");
      expect(row.error?.message).toBe("Canceled");

      const returned = await waitFor(async () => {
        const job = await getQueue("image").getJob(jobId);
        return job?.returnvalue ?? undefined;
      });
      expect((returned.resultPayload as { canceled?: boolean }).canceled).toBe(true);

      const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
      expect(events[0].status).toBe("canceled");

      expect(
        reported.errors.some(
          (e) => e instanceof Error && e.message === "injected record outcome outage",
        ),
      ).toBe(true);
    } finally {
      batchProgressMock.failRecordOutcomeForParentId = null;
    }
  }, 30_000);

  it("survives a batch counter fault after settling a failed pipeline-batch file (#2620)", async () => {
    const jobId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "failed",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      error: { message: "kaboom" },
    });

    batchProgressMock.failRecordOutcomeForParentId = batchParent;
    reported.errors.length = 0;
    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 1,
          filename: "chain.png",
          parentId: batchParent,
          totalFiles: 1,
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("failed");
      expect(row.error?.message).toBe("Step 1: kaboom");

      const settledJob = await settledQueueJob("image", jobId);
      expect(settledJob.state).toBe("completed");
      expect(settledJob.returnvalue?.resultPayload).toMatchObject({
        error: "Step 1: kaboom",
        stepsCompleted: 0,
        steps: [],
      });

      const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
      expect(events[0].status).toBe("failed");

      expect(
        reported.errors.some(
          (e) => e instanceof Error && e.message === "injected record outcome outage",
        ),
      ).toBe(true);
    } finally {
      batchProgressMock.failRecordOutcomeForParentId = null;
    }
  }, 30_000);

  it("survives a batch counter fault after settling a completed pipeline-batch file (#2620)", async () => {
    const jobId = `pf-${randomUUID()}`;
    const batchParent = `bp-${randomUUID()}`;
    await putObject("outputs/seed-2620/final.png", Buffer.from("final-2620"));
    await db.insert(schema.jobs).values({
      id: `${jobId}-s0`,
      type: "pipeline-step",
      status: "completed",
      toolId: "resize",
      pool: "image",
      inputRefs: [],
      outputRefs: ["outputs/seed-2620/final.png"],
      bytesIn: 10,
      bytesOut: 10,
    });

    batchProgressMock.failRecordOutcomeForParentId = batchParent;
    reported.errors.length = 0;
    try {
      await enqueueToolJob(
        toolJob({
          jobId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 1,
          filename: "chain.png",
          parentId: batchParent,
          totalFiles: 1,
        }),
      );

      const row = await terminalRow(jobId);
      expect(row.status).toBe("completed");
      expect(row.outputRefs).toEqual([`outputs/${jobId}/final.png`]);

      const settledJob = await settledQueueJob("image", jobId);
      expect(settledJob.state).toBe("completed");
      expect(settledJob.returnvalue?.outputRefs).toEqual([`outputs/${jobId}/final.png`]);
      expect(settledJob.returnvalue?.resultPayload).toMatchObject({
        stepsCompleted: 1,
        steps: [{ step: 1, toolId: "resize", size: 10 }],
      });

      const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, jobId);
      expect(events[0].status).toBe("completed");

      expect(
        reported.errors.some(
          (e) => e instanceof Error && e.message === "injected record outcome outage",
        ),
      ).toBe(true);
    } finally {
      batchProgressMock.failRecordOutcomeForParentId = null;
    }
  }, 30_000);

  it("survives a completion DB write fault on a pipeline-batch child without running the single-file safety net and recovers the artifact in batch-finalize (#3190)", async () => {
    const batchParent = `bp-${randomUUID()}`;
    const batchChildId = `${batchParent}-f0`;
    await putObject("outputs/seed-3190/final.png", Buffer.from("final-3190"));
    await db.insert(schema.jobs).values([
      {
        id: batchParent,
        type: "batch",
        toolId: "pipeline-batch",
        pool: "system",
        status: "queued",
        inputRefs: [],
        settings: { flowChildCount: 1, stepCount: 1 },
      },
      {
        id: `${batchChildId}-s0`,
        type: "pipeline-step",
        status: "completed",
        toolId: "resize",
        pool: "image",
        inputRefs: ["uploads/seed-3190/in.png"],
        outputRefs: ["outputs/seed-3190/final.png"],
        bytesIn: 10,
        bytesOut: 10,
      },
      {
        id: batchChildId,
        type: "pipeline-finalize",
        status: "queued",
        toolId: "pipeline",
        pool: "image",
        inputRefs: ["uploads/seed-3190/in.png"],
        settings: {},
      },
    ]);

    progressMock.failUpdateSingleFor = batchChildId;
    reported.errors.length = 0;
    try {
      await getQueue("image").add(
        "pipeline-finalize",
        toolJob({
          jobId: batchChildId,
          toolId: "pipeline",
          kind: "pipeline-finalize",
          totalSteps: 1,
          filename: "in.png",
          parentId: batchParent,
          totalFiles: 1,
        }),
        { jobId: batchChildId, attempts: 1 },
      );

      const settledJob = await settledQueueJob("image", batchChildId);
      expect(settledJob.state).toBe("completed");
      expect(settledJob.returnvalue?.outputRefs).toEqual([`outputs/${batchChildId}/final.png`]);

      const outcome = await batchOutcome(batchParent, "done");
      expect(outcome.count).toBe("1");

      const events = await emittedEvents(ANALYTICS_EVENTS.PIPELINE_EXECUTED, batchChildId);
      expect(events[0].status).toBe("completed");

      const childRow = await jobRow(batchChildId);
      expect(childRow?.status).toBe("queued");
      expect(childRow?.error).toBeNull();
      expect(await sharedRedis().get(`${bullPrefix()}:terminal:${batchChildId}`)).toBeNull();

      expect(
        reported.errors.some(
          (e) => e instanceof Error && e.message === "injected update single progress outage",
        ),
      ).toBe(true);
    } finally {
      progressMock.failUpdateSingleFor = null;
    }

    await getQueue("system").add(
      "batch-finalize",
      toolJob({
        jobId: batchParent,
        toolId: "pipeline-batch",
        kind: "batch-finalize",
        pool: "system",
        totalFiles: 1,
        settings: { flowChildCount: 1, fileIndexMap: [0] },
        filename: "",
      }),
      { jobId: batchParent, attempts: 1 },
    );

    const parentFrame = await waitForTerminalFrame(batchParent);
    expect(parentFrame.status).toBe("completed");
    expect(parentFrame.failedFiles).toBe(0);
    const frameResult = (parentFrame.result ?? {}) as Record<string, unknown>;
    expect(frameResult.fileResults).toEqual({ "0": "final.png" });

    const parentRow = await terminalRow(batchParent);
    expect(parentRow.status).toBe("completed");
    const zipKey = (parentRow.outputRefs ?? [])[0];
    const zipBytes = await getObjectBuffer(zipKey);
    const entries = new AdmZip(zipBytes).getEntries();
    expect(entries.map((e) => e.entryName)).toEqual(["final.png"]);
    expect(entries[0].getData().toString("utf8")).toBe("final-3190");
  }, 30_000);
});

describe("batch children and finalize", () => {
  it("records one success and one failure, then the finalize emits the terminal batch frame", async () => {
    const parentId = `bparent-${randomUUID()}`;
    const okId = `${parentId}-f0`;
    const boomId = `${parentId}-f1`;
    const okRef = await seedInput(okId, "a.png", Buffer.from("aaa"));
    const boomRef = await seedInput(boomId, "b.png", Buffer.from("bbb"));
    reported.errors.length = 0;

    await enqueueToolJob(
      toolJob({
        jobId: okId,
        toolId: "wt-echo",
        kind: "batch-child",
        parentId,
        totalFiles: 2,
        inputRefs: [okRef],
        filename: "a.png",
      }),
    );
    await enqueueToolJob(
      toolJob({
        jobId: boomId,
        toolId: "wt-boom",
        kind: "batch-child",
        parentId,
        totalFiles: 2,
        inputRefs: [boomRef],
        filename: "b.png",
      }),
    );

    // The successful child completed normally with its own output.
    const okRow = await terminalRow(okId);
    expect(okRow.status).toBe("completed");
    expect(okRow.outputRefs).toEqual([`outputs/${okId}/a_wt-echo.png`]);
    expect((await getObjectBuffer(`outputs/${okId}/a_wt-echo.png`)).toString("utf8")).toBe("aaa");
    const okEvents = await emittedEvents(ANALYTICS_EVENTS.TOOL_USED, okId);
    expect(okEvents[0].is_batch).toBe(true);
    expect(okEvents[0].status).toBe("completed");

    // The failed child resolves with a failure marker instead of throwing so
    // the parent flow still advances, while still reporting the error (#951).
    const boomResult = await waitFor(async () => {
      const job = await getQueue("image").getJob(boomId);
      return job?.returnvalue ?? undefined;
    });
    expect(boomResult.resultPayload).toEqual({ failed: true, error: "boom" });
    expect(reported.errors.some((e) => e instanceof Error && e.message === "boom")).toBe(true);

    // Child outcomes alone stay nonterminal since #750; only the finalize
    // publishes the terminal frame, once the durable ZIP exists. The ok
    // child's counter lands after its row settles, so poll it (#1107).
    const done = await batchOutcome(parentId, "done");
    expect(done.count).toBe("1");
    const failed = await batchOutcome(parentId, "failed");
    expect(failed.count).toBe("1");
    expect(failed.errors).toEqual([{ filename: "b.png", error: "boom" }]);
    expect(await sharedRedis().get(`${bullPrefix()}:terminal:${parentId}`)).toBeNull();

    // The parent row already exists (the nonterminal persist created it), so
    // enqueue the finalize the way the flow producer does: queue-only.
    await getQueue("system").add(
      "batch-finalize",
      toolJob({
        jobId: parentId,
        toolId: "wt-echo",
        kind: "batch-finalize",
        pool: "system",
        totalFiles: 2,
        settings: { flowChildCount: 2, fileIndexMap: [0, 1] },
        filename: "",
      }),
      { jobId: parentId, attempts: 1 },
    );

    const parentFrame = await waitForTerminalFrame(parentId);
    expect(parentFrame.status).toBe("completed"); // one success => batch completed
    expect(parentFrame.totalFiles).toBe(2);
    expect(parentFrame.completedFiles).toBe(2);
    expect(parentFrame.failedFiles).toBe(1);
    const errors = (parentFrame.errors ?? []) as Array<{ filename: string; error: string }>;
    expect(errors).toEqual([{ filename: "b.png", error: "boom" }]);

    // The terminal frame carries the durable result a degraded client needs.
    const frameResult = (parentFrame.result ?? {}) as Record<string, unknown>;
    expect(String(frameResult.downloadUrl)).toContain(`/api/v1/download/${parentId}/`);
    expect(frameResult.fileResults).toEqual({ "0": "a_wt-echo.png" });

    // The durable batch parent row carries the failure summary and the ZIP.
    const parentRow = await waitFor(async () => {
      const row = await jobRow(parentId);
      return row?.status === "completed" ? row : undefined;
    });
    expect(parentRow.error?.message).toBe("1 file(s) failed");
    const zipKey = (parentRow.outputRefs ?? [])[0];
    expect(zipKey).toContain(`outputs/${parentId}/`);
    const zipBytes = await getObjectBuffer(zipKey);
    const entries = new AdmZip(zipBytes).getEntries();
    expect(entries.map((e) => e.entryName)).toEqual(["a_wt-echo.png"]);
    expect(entries[0].getData().toString("utf8")).toBe("aaa");
  }, 30_000);

  it("survives a batch counter fault in batch-child without corrupting a succeeded child or hard-failing a failed child (#2620)", async () => {
    const parentId = `bparent-fault-${randomUUID()}`;
    const okId = `${parentId}-f0`;
    const boomId = `${parentId}-f1`;
    const okRef = await seedInput(okId, "a.png", Buffer.from("aaa"));
    const boomRef = await seedInput(boomId, "b.png", Buffer.from("bbb"));

    batchProgressMock.failRecordOutcomeForParentId = parentId;
    batchProgressMock.recordOutcomeCalls.length = 0;
    reported.errors.length = 0;
    try {
      await enqueueToolJob(
        toolJob({
          jobId: okId,
          toolId: "wt-echo",
          kind: "batch-child",
          parentId,
          totalFiles: 2,
          inputRefs: [okRef],
          filename: "a.png",
        }),
      );
      // Flow children run with attempts: 1 in production (batch.ts:587) so the
      // first failure is final and processToolJob commits the failed DB row.
      await db.insert(schema.jobs).values({
        id: boomId,
        type: "batch-child",
        toolId: "wt-boom",
        pool: "image",
        status: "queued",
        inputRefs: [boomRef],
      });
      await getQueue("image").add(
        "wt-boom",
        toolJob({
          jobId: boomId,
          toolId: "wt-boom",
          kind: "batch-child",
          parentId,
          totalFiles: 2,
          inputRefs: [boomRef],
          filename: "b.png",
        }),
        { jobId: boomId, attempts: 1 },
      );

      const okRow = await terminalRow(okId);
      expect(okRow.status).toBe("completed");
      expect(okRow.outputRefs).toEqual([`outputs/${okId}/a_wt-echo.png`]);

      // Pin #2900: if moveToCompleted lands between getJob() and getState(),
      // the Job instance on which getState() was called still holds the
      // pre-script returnvalue=null snapshot.
      const imageQueue = getQueue("image");
      const realGetJob = imageQueue.getJob.bind(imageQueue);
      let injectedSplitRead = false;
      const getJobSpy = vi.spyOn(imageQueue, "getJob").mockImplementation(async (id) => {
        const job = await realGetJob(id);
        if (job && id === okId && !injectedSplitRead) {
          const realGetState = job.getState.bind(job);
          job.getState = async () => {
            const state = await realGetState();
            if (state === "completed" && !injectedSplitRead) {
              injectedSplitRead = true;
              job.returnvalue = null as never;
            }
            return state;
          };
        }
        return job;
      });
      const okSettled = await settledQueueJob("image", okId).finally(() => {
        getJobSpy.mockRestore();
      });
      expect(okSettled.state).toBe("completed");
      expect(okSettled.returnvalue?.outputRefs).toEqual([`outputs/${okId}/a_wt-echo.png`]);
      expect(okSettled.returnvalue?.resultPayload).toBeUndefined();

      const boomRow = await terminalRow(boomId);
      expect(boomRow.status).toBe("failed");
      expect(boomRow.error?.message).toBe("boom");

      const boomSettled = await settledQueueJob("image", boomId);
      expect(boomSettled.state).toBe("completed");
      expect(boomSettled.returnvalue?.resultPayload).toEqual({ failed: true, error: "boom" });

      const callsForParent = batchProgressMock.recordOutcomeCalls.filter(
        (c) => c.parentId === parentId,
      );
      expect(callsForParent.filter((c) => c.filename === "a.png")).toEqual([
        { parentId, filename: "a.png", error: undefined },
      ]);
      expect(callsForParent.filter((c) => c.filename === "b.png")).toEqual([
        { parentId, filename: "b.png", error: "boom" },
      ]);

      expect(
        reported.errors.filter(
          (e) => e instanceof Error && e.message === "injected record outcome outage",
        ).length,
      ).toBe(2);

      // Once Redis recovers, batch-finalize builds the ZIP manifest from the
      // durable child DB rows rather than the missed Redis counters (#2620).
      batchProgressMock.failRecordOutcomeForParentId = null;
      await enqueueToolJob(
        toolJob({
          jobId: parentId,
          toolId: "wt-echo",
          kind: "batch-finalize",
          pool: "system",
          totalFiles: 2,
          settings: { flowChildCount: 2, fileIndexMap: [0, 1] },
          filename: "",
        }),
      );
      const parentRow = await terminalRow(parentId);
      expect(parentRow.status).toBe("completed");
      expect(parentRow.error).toEqual({
        message: "1 file(s) failed",
        details: [{ filename: "b.png", error: "boom" }],
      });
      const parentFrame = await waitForTerminalFrame(parentId);
      expect(parentFrame.errors).toEqual([{ filename: "b.png", error: "boom" }]);
      const zipKey = (parentRow.outputRefs ?? [])[0];
      const entries = new AdmZip(await getObjectBuffer(zipKey)).getEntries();
      expect(entries.map((e) => e.entryName)).toEqual(["a_wt-echo.png"]);
      expect(entries[0].getData().toString("utf8")).toBe("aaa");
    } finally {
      batchProgressMock.failRecordOutcomeForParentId = null;
    }
  }, 30_000);

  it("retains per-file errors and sharedFailureReason when all children fail and Redis outcome writes failed (#2629)", async () => {
    const parentId = `bparent-allfail-${randomUUID()}`;
    const boom0Id = `${parentId}-f0`;
    const boom1Id = `${parentId}-f1`;
    const boom0Ref = await seedInput(boom0Id, "a.png", Buffer.from("aaa"));
    const boom1Ref = await seedInput(boom1Id, "b.png", Buffer.from("bbb"));

    batchProgressMock.failRecordOutcomeForParentId = parentId;
    try {
      for (const [id, ref, filename] of [
        [boom0Id, boom0Ref, "a.png"],
        [boom1Id, boom1Ref, "b.png"],
      ] as const) {
        await db.insert(schema.jobs).values({
          id,
          type: "batch-child",
          toolId: "wt-boom",
          pool: "image",
          status: "queued",
          inputRefs: [ref],
        });
        await getQueue("image").add(
          "wt-boom",
          toolJob({
            jobId: id,
            toolId: "wt-boom",
            kind: "batch-child",
            parentId,
            totalFiles: 2,
            inputRefs: [ref],
            filename,
          }),
          { jobId: id, attempts: 1 },
        );
      }

      expect((await terminalRow(boom0Id)).status).toBe("failed");
      expect((await terminalRow(boom1Id)).status).toBe("failed");

      batchProgressMock.failRecordOutcomeForParentId = null;
      await enqueueToolJob(
        toolJob({
          jobId: parentId,
          toolId: "wt-boom",
          kind: "batch-finalize",
          pool: "system",
          totalFiles: 2,
          settings: { flowChildCount: 2, fileIndexMap: [0, 1] },
          filename: "",
        }),
      );

      const parentRow = await terminalRow(parentId);
      expect(parentRow.status).toBe("failed");
      expect(parentRow.error).toEqual({
        message: "boom",
        details: [
          { filename: "a.png", error: "boom" },
          { filename: "b.png", error: "boom" },
          { filename: "", error: "boom" },
        ],
      });

      const parentFrame = await waitForTerminalFrame(parentId);
      expect(parentFrame.status).toBe("failed");
      expect(parentFrame.errors).toEqual([
        { filename: "a.png", error: "boom" },
        { filename: "b.png", error: "boom" },
        { filename: "", error: "boom" },
      ]);
    } finally {
      batchProgressMock.failRecordOutcomeForParentId = null;
    }
  }, 30_000);

  it("the failed-handler safety net publishes a terminal failed frame when the finalize crashes", async () => {
    const parentId = `bnet-${randomUUID()}`;
    // The parent row a real batch route inserts before enqueueing the flow.
    await db.insert(schema.jobs).values({
      id: parentId,
      type: "batch",
      status: "processing",
      pool: "system",
      inputRefs: [],
      progress: { percent: 50, totalFiles: 1, completedFiles: 1, failedFiles: 0 } as JobProgress,
    });
    await putObject("outputs/seed-net/ok.png", Buffer.from("net-bytes"));
    await db.insert(schema.jobs).values({
      id: `${parentId}-f0`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: ["uploads/seed-net/in0.png"],
      outputRefs: ["outputs/seed-net/ok.png"],
    });

    batchProgressMock.failCountersForParentId = parentId;
    try {
      await getQueue("system").add(
        "batch-finalize",
        toolJob({
          jobId: parentId,
          toolId: "wt-echo",
          kind: "batch-finalize",
          pool: "system",
          totalFiles: 1,
          settings: { flowChildCount: 1 },
          filename: "",
        }),
        { jobId: parentId, attempts: 1 },
      );

      // Without the net nobody publishes a terminal frame: the crash happens
      // before the finalize's own failure handling.
      const frame = await waitForTerminalFrame(parentId);
      expect(frame.type).toBe("batch");
      expect(frame.status).toBe("failed");
      // The blank-name synthetic entry is what the client displays; without
      // it this frame would read as "all files failed".
      expect(frame.errors).toEqual([{ filename: "", error: "Failed to package batch results" }]);

      const row = await waitFor(async () => {
        const candidate = await jobRow(parentId);
        return candidate?.status === "failed" ? candidate : undefined;
      });
      expect(row.error?.message).toBe("Failed to package batch results");
    } finally {
      batchProgressMock.failCountersForParentId = null;
    }
  }, 30_000);

  it("assembles the ordered manifest across completed, failed, and missing children", async () => {
    const jobId = `bf-${randomUUID()}`;
    // The finalize streams every successful output into the durable ZIP
    // (#750), so the fabricated ref must exist as a real object.
    await putObject("outputs/seed/ok.png", Buffer.from("ok-bytes"));
    await db.insert(schema.jobs).values({
      id: `${jobId}-f0`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: ["uploads/seed/in0.png"],
      outputRefs: ["outputs/seed/ok.png"],
    });
    await db.insert(schema.jobs).values({
      id: `${jobId}-f1`,
      type: "batch-child",
      status: "failed",
      toolId: "wt-boom",
      pool: "image",
      inputRefs: ["uploads/seed/orig.png"],
      error: { message: "child died" },
    });
    // No -f2 row: reported as "Child job row not found".
    await db.insert(schema.jobs).values({
      id: `${jobId}-f3`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: ["uploads/seed/empty-out.png"],
      outputRefs: [],
    });
    await db.insert(schema.jobs).values({
      id: `${jobId}-f4`,
      type: "pipeline-finalize",
      status: "queued",
      toolId: "pipeline",
      pool: "image",
      inputRefs: ["uploads/seed/pipe-in.png"],
      settings: { stepCount: 1 },
    });
    reported.errors.length = 0;

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "batch",
        kind: "batch-finalize",
        pool: "system",
        settings: { flowChildCount: 5 },
        filename: "batch.zip",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("completed");

    const result = await waitFor(async () => {
      const job = await getQueue("system").getJob(jobId);
      return job?.returnvalue ?? undefined;
    });
    const manifest =
      (
        (result.resultPayload ?? {}) as {
          manifest?: Array<{ index: number; filename: string; outputRef?: string; error?: string }>;
        }
      ).manifest ?? [];
    expect(manifest).toEqual([
      { index: 0, filename: "ok.png", outputRef: "outputs/seed/ok.png" },
      { index: 1, filename: "orig.png", error: "child died" },
      { index: 2, filename: "file-2", error: "Child job row not found" },
      { index: 3, filename: "empty-out.png", error: "Processing failed" },
      { index: 4, filename: "pipe-in.png", error: "Step 1: Step 1 row not found" },
    ]);
    expect(
      reported.errors.some((e) => e instanceof Error && e.message === "Child job row not found"),
    ).toBe(true);
    expect(
      reported.errors.some(
        (e) => e instanceof Error && e.message === "Completed child job has no output",
      ),
    ).toBe(true);
    expect(
      reported.errors.some((e) => e instanceof Error && e.message === "Step 1 row not found"),
    ).toBe(true);
  });

  it("settles an all-canceled batch as canceled when the cancel flag expired (#809)", async () => {
    const jobId = `bf-${randomUUID()}`;
    for (const i of [0, 1]) {
      await db.insert(schema.jobs).values({
        id: `${jobId}-f${i}`,
        type: "batch-child",
        status: "canceled",
        toolId: "wt-echo",
        pool: "image",
        inputRefs: [`uploads/seed-809/in${i}.png`],
        error: { message: "Canceled" },
      });
    }
    // No cancel flag: it expired before the finalize ran. The durable
    // canceled rows alone must prove the cancel (#809).

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "batch",
        kind: "batch-finalize",
        pool: "system",
        totalFiles: 2,
        settings: { flowChildCount: 2 },
        filename: "",
      }),
    );

    const row = await terminalRow(jobId);
    expect(row.status).toBe("canceled");
    expect(row.outputRefs ?? []).toEqual([]);

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.status).toBe("failed");
    const errors = (frame.errors ?? []) as Array<{ filename: string; error: string }>;
    expect(errors[0]).toEqual({ filename: "", error: "Canceled" });

    const result = await waitFor(async () => {
      const job = await getQueue("system").getJob(jobId);
      return job?.returnvalue ?? undefined;
    });
    const payload = result.resultPayload as { canceled?: boolean; allFailed?: boolean };
    expect(payload.canceled).toBe(true);
    expect(payload.allFailed).toBe(true);
  });

  it("keeps the partial ZIP and settles canceled when the flag expired mid-batch (#809)", async () => {
    const jobId = `bf-${randomUUID()}`;
    await putObject("outputs/seed-809/ok.png", Buffer.from("ok-bytes"));
    await db.insert(schema.jobs).values({
      id: `${jobId}-f0`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: ["uploads/seed-809/in0.png"],
      outputRefs: ["outputs/seed-809/ok.png"],
    });
    await db.insert(schema.jobs).values({
      id: `${jobId}-f1`,
      type: "batch-child",
      status: "canceled",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: ["uploads/seed-809/in1.png"],
      error: { message: "Canceled" },
    });

    await enqueueToolJob(
      toolJob({
        jobId,
        toolId: "batch",
        kind: "batch-finalize",
        pool: "system",
        totalFiles: 2,
        settings: { flowChildCount: 2 },
        filename: "",
      }),
    );

    // The parent row is canceled (the authoritative outcome), while the
    // announced frame keeps the completed-with-result shape so the client
    // settles on the partial ZIP.
    const row = await terminalRow(jobId);
    expect(row.status).toBe("canceled");
    expect(row.outputRefs?.length).toBe(1);

    const zip = new AdmZip(await getObjectBuffer((row.outputRefs ?? [])[0]));
    expect(zip.getEntries().map((e) => e.entryName)).toEqual(["ok.png"]);

    const frame = await waitForTerminalFrame(jobId);
    expect(frame.status).toBe("completed");
    const frameResult = (frame.result ?? {}) as { downloadUrl?: string };
    expect(frameResult.downloadUrl).toContain(`/api/v1/download/${jobId}/`);

    const result = await waitFor(async () => {
      const job = await getQueue("system").getJob(jobId);
      return job?.returnvalue ?? undefined;
    });
    expect((result.resultPayload as { canceled?: boolean }).canceled).toBe(true);
  });

  it("fails a batch whose child output vanished as a missing file, not a storage write failure (#4664)", async () => {
    const parentId = `bgone-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: parentId,
      type: "batch",
      status: "processing",
      pool: "system",
      inputRefs: [],
      progress: { percent: 50, totalFiles: 1, completedFiles: 1, failedFiles: 0 } as JobProgress,
    });
    // The row names an output that was never stored (or was reclaimed).
    await db.insert(schema.jobs).values({
      id: `${parentId}-f0`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: [`uploads/${parentId}-f0/in0.png`],
      outputRefs: [`outputs/${parentId}-f0/gone.png`],
    });

    await getQueue("system").add(
      "batch-finalize",
      toolJob({
        jobId: parentId,
        toolId: "wt-echo",
        kind: "batch-finalize",
        pool: "system",
        totalFiles: 1,
        settings: { flowChildCount: 1 },
        filename: "",
      }),
      { jobId: parentId, attempts: 1 },
    );

    const row = await terminalRow(parentId);
    expect(row.status).toBe("failed");
    const error = row.error as { message?: string; code?: string } | null;
    expect(error?.code).toBe("batch-output-missing");
    expect(error?.message).toBe(
      "A processed file went missing before the batch could be packaged. Run the batch again.",
    );
    const failed = await failedQueueJob("system", parentId);
    expect(failed?.failedReason).not.toMatch(/write to its storage/);
  });

  it("answers a re-run finalize from the stored ZIP after the first run reclaimed the children (#4664)", async () => {
    const parentId = `bdup-${randomUUID()}`;
    await db.insert(schema.jobs).values({
      id: parentId,
      type: "batch",
      status: "processing",
      pool: "system",
      inputRefs: [],
      progress: { percent: 50, totalFiles: 1, completedFiles: 1, failedFiles: 0 } as JobProgress,
    });
    const childOutput = `outputs/${parentId}-f0/ok.png`;
    await putObject(childOutput, Buffer.from("dup-bytes"));
    await db.insert(schema.jobs).values({
      id: `${parentId}-f0`,
      type: "batch-child",
      status: "completed",
      toolId: "wt-echo",
      pool: "image",
      inputRefs: [`uploads/${parentId}-f0/in0.png`],
      outputRefs: [childOutput],
    });
    const finalize = toolJob({
      jobId: parentId,
      toolId: "wt-echo",
      kind: "batch-finalize",
      pool: "system",
      totalFiles: 1,
      settings: { flowChildCount: 1 },
      filename: "",
    });

    await getQueue("system").add("batch-finalize", finalize, { jobId: parentId, attempts: 1 });
    const first = await settledQueueJob("system", parentId);
    expect(first.state).toBe("completed");
    const committed = await terminalRow(parentId);
    expect(committed.status).toBe("completed");
    // The reclaim runs unawaited after the terminal write.
    await waitFor(async () =>
      (await getObjectSize(childOutput).catch(() => null)) === null ? true : undefined,
    );

    // A stall re-queue after a restart runs the same finalize again.
    const rerunId = `${parentId}-rerun`;
    await getQueue("system").add("batch-finalize", finalize, { jobId: rerunId, attempts: 1 });
    const rerun = await settledQueueJob("system", rerunId);
    expect(rerun.state).toBe("completed");
    const firstZip = (first.returnvalue as { resultPayload?: { zip?: unknown } }).resultPayload
      ?.zip;
    expect(firstZip).toBeDefined();
    expect((rerun.returnvalue as { resultPayload?: { zip?: unknown } }).resultPayload?.zip).toEqual(
      firstZip,
    );
    const after = await jobRow(parentId);
    expect(after?.status).toBe("completed");
    expect(after?.outputRefs).toEqual(committed.outputRefs);
    const zip = new AdmZip(await getObjectBuffer((after?.outputRefs ?? [])[0]));
    expect(zip.getEntries().map((e) => e.entryName)).toEqual(["ok.png"]);
  });

  it("rejects unknown jobs on the system pool and terminally fails them", async () => {
    const jobId = randomUUID();

    await enqueueToolJob(
      toolJob({ jobId, toolId: "wt-not-a-system-job", pool: "system", filename: "none" }),
    );

    const failedJob = await failedQueueJob("system", jobId, 25_000);
    expect(failedJob.failedReason).toContain("Unknown system job: wt-not-a-system-job");
  }, 30_000);
});

// ── AI handler vs registry process fn dispatch (#2076) ──────────

// The shape all thirteen AI tools register: an AI job handler plus a registry
// process fn. A pipeline step or batch child has no second phase, so it must
// run the process fn that owns the whole job; only the standalone ai-tool kind
// takes the handler. Before #2076 the handler won every kind, which is how the
// pipeline behaviour of those tools drifted from their tool page.
registerAiJobHandler("wt-ai-both", async () => ({
  buffer: Buffer.from("from-the-ai-handler"),
  filename: "handler.png",
  contentType: "image/png",
}));

registerToolProcessFn({
  toolId: "wt-ai-both",
  settingsSchema: passthroughSchema,
  process: unusedLegacyProcess,
  processV2: async () => ({
    buffer: Buffer.from("from-the-process-fn"),
    filename: "process.png",
    contentType: "image/png",
  }),
});

describe("AI handler vs registry process fn (#2076)", () => {
  it.each(["pipeline-step", "batch-child"] as const)(
    "runs the process fn for a %s job",
    async (kind) => {
      const jobId = randomUUID();
      const inputRef = await seedInput(jobId, "photo.png", Buffer.from("fake-png-input"));

      await enqueueToolJob(toolJob({ jobId, toolId: "wt-ai-both", inputRefs: [inputRef], kind }));

      const row = await terminalRow(jobId, 25_000);
      expect(row.status).toBe("completed");
      expect(row.outputRefs).toEqual([`outputs/${jobId}/process.png`]);
      expect((await getObjectBuffer(`outputs/${jobId}/process.png`)).toString("utf8")).toBe(
        "from-the-process-fn",
      );
    },
    30_000,
  );

  it("runs the AI handler for the standalone ai-tool kind", async () => {
    const jobId = randomUUID();
    const inputRef = await seedInput(jobId, "photo.png", Buffer.from("fake-png-input"));

    await enqueueToolJob(
      toolJob({ jobId, toolId: "wt-ai-both", inputRefs: [inputRef], kind: "ai-tool", pool: "ai" }),
    );

    const row = await terminalRow(jobId, 25_000);
    expect(row.status).toBe("completed");
    expect(row.outputRefs).toEqual([`outputs/${jobId}/handler.png`]);
    expect((await getObjectBuffer(`outputs/${jobId}/handler.png`)).toString("utf8")).toBe(
      "from-the-ai-handler",
    );
  }, 30_000);
});
