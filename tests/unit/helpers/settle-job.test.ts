import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  dbRow: undefined as
    | {
        status: string;
        pool: string | null;
        progress?: unknown;
        error: { message?: string; httpStatus?: number; code?: string } | null;
      }
    | undefined,
  queueState: "missing" as string,
  canceled: false,
  requestCancel: vi.fn(async () => {
    state.canceled = true;
    state.dbRow = state.dbRow ? { ...state.dbRow, status: "canceled" } : undefined;
    state.queueState = "failed";
  }),
}));

vi.mock("drizzle-orm", () => ({ eq: () => ({}) }));

vi.mock("../../../apps/api/src/db/index.js", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => (state.dbRow ? [state.dbRow] : []),
      }),
    }),
  },
  schema: {
    jobs: {
      id: "id",
      status: "status",
      pool: "pool",
      progress: "progress",
      error: "error",
    },
  },
}));

vi.mock("../../../apps/api/src/jobs/cancel.js", () => ({
  requestCancel: state.requestCancel,
}));

vi.mock("../../../apps/api/src/jobs/enqueue.js", () => ({
  waitForJob: vi.fn(async () => null),
}));

vi.mock("../../../apps/api/src/jobs/queues.js", () => ({
  getQueue: () => ({
    getJob: async () =>
      state.queueState === "missing"
        ? undefined
        : {
            getState: async () => state.queueState,
          },
  }),
}));

import {
  AcceptedJobTimeoutError,
  DEFAULT_ASYNC_FALLBACK_TIMEOUT_MS,
  settleAcceptedResponse,
  settleAsyncFallback,
} from "../../integration/settle-job.js";

beforeEach(() => {
  state.dbRow = undefined;
  state.queueState = "missing";
  state.canceled = false;
  state.requestCancel.mockClear();
});

describe("settleAsyncFallback", () => {
  it("bounds its default timeout under the 60s integration test timeout", () => {
    // Integration tests default SYNC_WAIT_MS to 30_000ms before returning 202.
    // Leaving headroom under 60_000ms lets settleAsyncFallback cancel a stuck
    // job and report AcceptedJobTimeoutError before Vitest kills the test.
    expect(DEFAULT_ASYNC_FALLBACK_TIMEOUT_MS).toBeLessThanOrEqual(25_000);
  });

  it("returns false immediately for non-202 responses", async () => {
    await expect(settleAsyncFallback({ statusCode: 200, body: "{}" })).resolves.toBe(false);
    expect(state.requestCancel).not.toHaveBeenCalled();
  });

  it("returns true when a 202 job reaches completed", async () => {
    state.dbRow = { status: "completed", pool: "image", error: null };
    await expect(
      settleAsyncFallback({
        statusCode: 202,
        body: JSON.stringify({ async: true, jobId: "job-done" }),
      }),
    ).resolves.toBe(true);
    expect(state.requestCancel).not.toHaveBeenCalled();
  });

  it("returns true when a 202 job fails cleanly with an error message", async () => {
    state.dbRow = { status: "failed", pool: "image", error: { message: "Unsupported format" } };
    await expect(
      settleAsyncFallback({
        statusCode: 202,
        body: JSON.stringify({ async: true, jobId: "job-fail" }),
      }),
    ).resolves.toBe(true);
    expect(state.requestCancel).not.toHaveBeenCalled();
  });

  it("cancels a stuck 202 job and throws AcceptedJobTimeoutError with last known state", async () => {
    state.dbRow = { status: "processing", pool: "image", error: null };
    state.queueState = "active";

    let caught: unknown;
    try {
      await settleAsyncFallback(
        {
          statusCode: 202,
          body: JSON.stringify({ async: true, jobId: "job-stuck-1" }),
        },
        15,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AcceptedJobTimeoutError);
    const message = (caught as Error).message;
    expect(message).toContain("job-stuck-1");
    expect(message).toContain("database=processing");
    expect(message).toContain("queue=active");
    expect(message).toContain("afterCancel=canceled");
    expect(state.requestCancel).toHaveBeenCalledWith("job-stuck-1");
  });
});

describe("settleAcceptedResponse", () => {
  it("cancels a stuck 202 job and throws AcceptedJobTimeoutError with last known state", async () => {
    state.dbRow = { status: "queued", pool: "doc", progress: null, error: null };
    state.queueState = "waiting";

    let caught: unknown;
    try {
      await settleAcceptedResponse(
        {
          statusCode: 202,
          body: JSON.stringify({ jobId: "job-stuck-2" }),
        },
        15,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AcceptedJobTimeoutError);
    const message = (caught as Error).message;
    expect(message).toContain("job-stuck-2");
    expect(message).toContain("database=queued");
    expect(message).toContain("queue=waiting");
    expect(message).toContain("afterCancel=canceled");
    expect(state.requestCancel).toHaveBeenCalledWith("job-stuck-2");
  });
});
