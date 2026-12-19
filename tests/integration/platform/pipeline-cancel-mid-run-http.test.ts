/**
 * Mid-run pipeline cancel through the real HTTP stack (#837).
 *
 * `pipeline-cancel.test.ts` drives `requestCancel` directly against flows it
 * builds, and `pipeline-cancel-http.test.ts` cancels route-created rows only
 * after resetting them to nonterminal, so nothing is actually processing when
 * the cancel POST lands. Neither proves the chain a user runs: a client starts
 * a pipeline, the active step is genuinely mid-run, the cancel POST reaches
 * the real routes, the worker aborts the step, and both surfaces the client
 * watches agree on the outcome:
 *
 *   - `GET /api/v1/jobs/:clientJobId` (the poll alternative) reports canceled.
 *   - `GET /api/v1/jobs/:clientJobId/progress` (the SSE stream) delivers a
 *     canceled terminal frame to the connected client and replays the same
 *     frame on reconnect.
 *
 * The slow lever is a test-only tool registered the way
 * `factory-multi-input.test.ts` registers its tools: a `TOOLS[]` entry for the
 * pipeline's validation and modality checks, plus a process fn on the pipeline
 * registry, both removed at teardown. Its slow mode waits on the worker's
 * abort signal, so "mid-run" is a fact rather than a timing guess, and it
 * needs no external binary (unlike the video tools a real run would use).
 */
import { randomUUID } from "node:crypto";
import { TOOLS } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { db, schema } from "../../../apps/api/src/db/index.js";
import {
  registerToolProcessFn,
  type ToolProcessCtx,
} from "../../../apps/api/src/routes/tool-factory.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const TOOL_ID = "wt-midrun-cancel";
const PNG = readFixture(fixtures.image.base.png200);

/** Slow steps report here so the test cancels only once the step is running. */
let onSlowStepStarted: (() => void) | null = null;

const stepSettingsSchema = z.object({
  mode: z.enum(["fast", "slow"]),
  tag: z.string(),
});

// Fast returns the input straight through. Slow blocks on the worker's abort
// signal, bounded so a lost cancel fails this test instead of hanging the
// shard until the job deadline. The registration is the same pipeline seam a
// custom-route tool uses; no HTTP route is needed for a pipeline-only tool.
registerToolProcessFn({
  toolId: TOOL_ID,
  settingsSchema: stepSettingsSchema,
  process: async (
    inputBuffer: Buffer,
    settings: unknown,
    _filename: string,
    ctx?: ToolProcessCtx,
  ) => {
    const { mode } = stepSettingsSchema.parse(settings);
    if (mode === "slow") {
      onSlowStepStarted?.();
      await new Promise<void>((resolve, reject) => {
        const signal = ctx?.signal;
        if (!signal) {
          reject(new Error("wt-midrun-cancel requires an abort signal"));
          return;
        }
        if (signal.aborted) {
          reject(new Error("aborted before start"));
          return;
        }
        const timer = setTimeout(resolve, 20_000);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("aborted by signal"));
          },
          { once: true },
        );
      });
    }
    return {
      buffer: inputBuffer,
      filename: "step.png",
      contentType: "image/png",
    };
  },
});

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

type JobRow = typeof schema.jobs.$inferSelect;

async function jobRow(jobId: string): Promise<JobRow | undefined> {
  const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  return row;
}

/** Parse the `data:` frames out of an SSE response body, minus heartbeats. */
function sseFrames(body: string): Array<Record<string, unknown>> {
  return body
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>)
    .filter((frame) => frame.type !== "heartbeat");
}

beforeAll(async () => {
  // The pipeline route resolves steps through the shared catalog for modality
  // and permission checks; the test entry is removed again in afterAll.
  TOOLS.push({
    id: TOOL_ID,
    name: "Mid-run Cancel (test)",
    description: "Test-only pipeline step that waits on the worker abort signal",
    category: "utilities",
    icon: "Timer",
    route: `/${TOOL_ID}`,
    modality: "image",
    acceptedInputs: [],
    executionHint: "long",
  } as (typeof TOOLS)[number]);

  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  const entry = TOOLS.findIndex((tool) => tool.id === TOOL_ID);
  if (entry !== -1) TOOLS.splice(entry, 1);
  await testApp.cleanup();
});

describe("mid-run pipeline cancel over HTTP (#837)", () => {
  it("cancels an active step and settles the job and progress endpoints canceled", async () => {
    const clientJobId = randomUUID();
    const tag = `mid-${clientJobId.slice(0, 8)}`;
    const started = new Promise<void>((resolve) => {
      onSlowStepStarted = resolve;
    });

    try {
      const { body, contentType } = createMultipartPayload([
        { name: "file", filename: "photo.png", contentType: "image/png", content: PNG },
        {
          name: "pipeline",
          content: JSON.stringify({
            steps: [
              { toolId: TOOL_ID, settings: { mode: "slow", tag: `${tag}-s0` } },
              { toolId: TOOL_ID, settings: { mode: "fast", tag: `${tag}-s1` } },
            ],
          }),
        },
        { name: "clientJobId", content: clientJobId },
      ]);

      // The route blocks in its sync wait until the flow settles, so the
      // request is left pending while the step runs and the cancel lands.
      const executePromise = app.inject({
        method: "POST",
        url: "/api/v1/pipeline/execute",
        headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
        body,
      });

      // The active step is running and blocked on its abort signal. Only now
      // is the cancel genuinely mid-run rather than racing a fast tool.
      await started;

      // Open the progress stream while the run is live, the way the Automate
      // page does, so the terminal frame reaches a connected client.
      const progressPromise = app.inject({
        method: "GET",
        url: `/api/v1/jobs/${clientJobId}/progress`,
        headers: { authorization: `Bearer ${adminToken}` },
      });

      const cancel = await app.inject({
        method: "POST",
        url: `/api/v1/jobs/${clientJobId}/cancel`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(cancel.statusCode).toBe(200);
      expect(JSON.parse(cancel.body)).toEqual({ canceled: true });

      // The abort surfaced to the sync route as the structural canceled 422
      // the web client settles on, not a 202 or a generic failure.
      const execute = await executePromise;
      expect(execute.statusCode).toBe(422);
      expect(JSON.parse(execute.body)).toMatchObject({ error: "Canceled", canceled: true });

      // Poll endpoint: the client-facing alias row is canceled with the
      // Canceled reason, and no stale processing state survives.
      const jobRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${clientJobId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(jobRes.statusCode).toBe(200);
      const job = JSON.parse(jobRes.body) as {
        status: string;
        error?: { message?: string };
        progressUrl?: string;
      };
      expect(job.status).toBe("canceled");
      expect(job.error?.message).toBe("Canceled");
      expect(job.progressUrl).toBe(`/api/v1/jobs/${clientJobId}/progress`);

      // Authoritative flow row and active step row settled canceled.
      const alias = await jobRow(clientJobId);
      const flowId = ((alias?.settings ?? {}) as { pipelineFlowId?: string }).pipelineFlowId;
      expect(typeof flowId).toBe("string");
      expect((await jobRow(flowId as string))?.status).toBe("canceled");
      expect((await jobRow(`${flowId}-s0`))?.status).toBe("canceled");
      // The queued second step never ran; it was skipped as canceled.
      expect((await jobRow(`${flowId}-s1`))?.status).toBe("canceled");

      // Progress endpoint: the connected stream delivers the same canceled
      // outcome the poll endpoint reports.
      const progress = await progressPromise;
      const liveFrames = sseFrames(progress.body);
      expect(liveFrames.length).toBeGreaterThan(0);
      expect(liveFrames.at(-1)).toMatchObject({
        jobId: clientJobId,
        type: "single",
        phase: "failed",
        error: "Canceled",
      });
      expect(liveFrames.some((frame) => frame.phase === "complete")).toBe(false);

      // A client that reconnects after the terminal frame replays the same
      // canceled state instead of a live or completed run.
      const replayRes = await app.inject({
        method: "GET",
        url: `/api/v1/jobs/${clientJobId}/progress`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const replayFrames = sseFrames(replayRes.body);
      expect(replayFrames.at(-1)).toMatchObject({
        jobId: clientJobId,
        type: "single",
        phase: "failed",
        error: "Canceled",
        code: "CANCELED",
      });
    } finally {
      onSlowStepStarted = null;
    }
  });
});
