import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("../../../../apps/api/src/lib/logger.js", () => ({ logger: loggerMock }));

const queueInstances: Array<{
  name: string;
  options: Record<string, unknown>;
  close: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  getJobCounts: ReturnType<typeof vi.fn>;
  getJobs: ReturnType<typeof vi.fn>;
  getDelayed: ReturnType<typeof vi.fn>;
  getWaiting: ReturnType<typeof vi.fn>;
}> = [];

async function loadQueuesModule() {
  vi.resetModules();
  queueInstances.length = 0;

  vi.doMock("bullmq", () => ({
    Queue: vi.fn(function MockQueue(name: string, options: Record<string, unknown>) {
      const queue = {
        name,
        options,
        close: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        getJobCounts: vi.fn().mockResolvedValue({ active: 0, waiting: 0, delayed: 0, failed: 0 }),
        getJobs: vi.fn().mockResolvedValue([]),
        getDelayed: vi.fn().mockResolvedValue([]),
        getWaiting: vi.fn().mockResolvedValue([]),
      };
      queueInstances.push(queue);
      return queue;
    }),
  }));

  const mockConn = { mocked: "connection", quit: vi.fn().mockResolvedValue("OK") };
  const createRedisConnection = vi.fn(() => mockConn);

  vi.doMock("../../../../apps/api/src/jobs/connection.js", () => ({
    createRedisConnection,
  }));

  const mod = await import("../../../../apps/api/src/jobs/queues.js");
  return { ...mod, createRedisConnection, mockConn };
}

describe("job queues", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates one cached queue per pool with pool-specific retry attempts", async () => {
    const { getQueue } = await loadQueuesModule();

    const imageQueue = getQueue("image");
    const sameImageQueue = getQueue("image");
    const aiQueue = getQueue("ai");

    expect(sameImageQueue).toBe(imageQueue);
    expect(aiQueue).not.toBe(imageQueue);
    expect(queueInstances).toHaveLength(2);
    expect(queueInstances[0].name).toContain("image");
    expect(queueInstances[1].name).toContain("ai");
    expect(queueInstances[0].options).toMatchObject({
      defaultJobOptions: { attempts: 2 },
    });
    expect(queueInstances[1].options).toMatchObject({
      defaultJobOptions: { attempts: 1 },
    });
    expect(queueInstances[0].options.connection).toBe(queueInstances[1].options.connection);
  });

  it("aggregates counts only from queues that have been created", async () => {
    const { getQueue, queueCounts, perPoolCounts } = await loadQueuesModule();
    getQueue("image");
    getQueue("docs");

    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 2, waiting: 3, delayed: 1 });
    queueInstances[0].getDelayed.mockResolvedValueOnce([{ id: "a" }]);
    queueInstances[1].getJobCounts.mockResolvedValueOnce({ active: 5, waiting: 7, delayed: 2 });
    queueInstances[1].getDelayed.mockResolvedValueOnce([{ id: "b" }, { id: "c" }]);

    await expect(queueCounts()).resolves.toEqual({ active: 7, waiting: 10, delayed: 3 });

    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 13, waiting: 17 });
    queueInstances[1].getJobCounts.mockResolvedValueOnce({ active: 19, waiting: 23 });

    await expect(perPoolCounts()).resolves.toMatchObject({
      image: { active: 13, waiting: 17 },
      docs: { active: 19, waiting: 23 },
      ai: { active: 0, waiting: 0 },
      media: { active: 0, waiting: 0 },
      system: { active: 0, waiting: 0 },
    });
  });

  it("leaves job-scheduler runs out of the delayed count", async () => {
    const { getQueue, queueCounts } = await loadQueuesModule();
    getQueue("system");

    // On an idle server every system job scheduler parks its next run in the
    // delayed set, so the raw count never reaches 0.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 0, waiting: 0, delayed: 2 });
    queueInstances[0].getDelayed.mockResolvedValueOnce([
      { id: "repeat:job-reconciliation:1795018385612", repeatJobKey: "job-reconciliation" },
      { id: "repeat:session-purge:1795021925616", repeatJobKey: "session-purge" },
    ]);

    await expect(queueCounts()).resolves.toEqual({ active: 0, waiting: 0, delayed: 0 });
  });

  it("counts a backoff retry as delayed work next to scheduler runs", async () => {
    const { getQueue, queueCounts } = await loadQueuesModule();
    getQueue("image");
    getQueue("system");

    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 0, waiting: 0, delayed: 1 });
    queueInstances[0].getDelayed.mockResolvedValueOnce([{ id: "4d6c0f0e", attemptsMade: 1 }]);
    queueInstances[1].getJobCounts.mockResolvedValueOnce({ active: 0, waiting: 0, delayed: 1 });
    queueInstances[1].getDelayed.mockResolvedValueOnce([
      { id: "repeat:retention:1795040000000", repeatJobKey: "retention" },
    ]);

    await expect(queueCounts()).resolves.toEqual({ active: 0, waiting: 0, delayed: 1 });
  });

  it("skips listing delayed jobs for a pool with none", async () => {
    const { getQueue, queueCounts } = await loadQueuesModule();
    getQueue("image");

    await queueCounts();

    expect(queueInstances[0].getDelayed).not.toHaveBeenCalled();
  });

  it("reports oldest waiting age for per-pool health when waiting jobs exist", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-29T12:00:00.000Z"));

    const { getQueue, perPoolHealth } = await loadQueuesModule();
    getQueue("media");
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 1, waiting: 1, failed: 2 });
    queueInstances[0].getJobs.mockResolvedValueOnce([
      { timestamp: new Date("2026-06-29T11:59:45.000Z").getTime() },
    ]);

    await expect(perPoolHealth()).resolves.toMatchObject({
      media: { active: 1, waiting: 1, failed: 2, oldestWaitingMs: 15_000 },
      image: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
    });
  });

  it("closes cached queues and clears counts", async () => {
    const { getQueue, closeQueues, queueCounts } = await loadQueuesModule();
    getQueue("image");
    getQueue("ai");

    await closeQueues();

    expect(queueInstances[0].close).toHaveBeenCalledTimes(1);
    expect(queueInstances[1].close).toHaveBeenCalledTimes(1);
    await expect(queueCounts()).resolves.toEqual({ active: 0, waiting: 0, delayed: 0 });
  });

  it("treats missing count keys as zero when aggregating queueCounts", async () => {
    const { getQueue, queueCounts } = await loadQueuesModule();
    getQueue("image");

    // BullMQ can return a counts object that omits states with zero jobs;
    // every field must fall through the ?? 0 branch.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({});

    await expect(queueCounts()).resolves.toEqual({ active: 0, waiting: 0, delayed: 0 });
  });

  it("treats missing count keys as zero in perPoolCounts", async () => {
    const { getQueue, perPoolCounts } = await loadQueuesModule();
    getQueue("system");

    // active present, waiting omitted: exercises both sides of the ?? 0 pair.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 9 });

    await expect(perPoolCounts()).resolves.toMatchObject({
      system: { active: 9, waiting: 0 },
      image: { active: 0, waiting: 0 },
    });
  });

  it("returns oldestWaitingMs null in perPoolHealth when waiting count is missing", async () => {
    const { getQueue, perPoolHealth } = await loadQueuesModule();
    getQueue("docs");

    // No waiting/active/failed keys: (counts.waiting ?? 0) > 0 is false, so
    // getJobs is never consulted and every field falls back to zero/null.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({});

    await expect(perPoolHealth()).resolves.toMatchObject({
      docs: { active: 0, waiting: 0, failed: 0, oldestWaitingMs: null },
    });
    expect(queueInstances[0].getJobs).not.toHaveBeenCalled();
  });

  it("keeps oldestWaitingMs null when waiting is reported but no waiting jobs are returned", async () => {
    const { getQueue, perPoolHealth } = await loadQueuesModule();
    getQueue("media");

    // Count claims a waiting job, but getJobs returns an empty page: the
    // jobs.length > 0 guard must short-circuit and leave oldestWaitingMs null.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 0, waiting: 1, failed: 0 });
    queueInstances[0].getJobs.mockResolvedValueOnce([]);

    await expect(perPoolHealth()).resolves.toMatchObject({
      media: { active: 0, waiting: 1, failed: 0, oldestWaitingMs: null },
    });
    expect(queueInstances[0].getJobs).toHaveBeenCalledTimes(1);
  });

  it("keeps oldestWaitingMs null when the returned waiting job slot is empty", async () => {
    const { getQueue, perPoolHealth } = await loadQueuesModule();
    getQueue("image");

    // getJobs returns a page whose first slot is undefined (BullMQ can hand
    // back holes for expired jobs): the jobs[0] guard must reject it.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ active: 0, waiting: 1, failed: 0 });
    queueInstances[0].getJobs.mockResolvedValueOnce([undefined]);

    await expect(perPoolHealth()).resolves.toMatchObject({
      image: { active: 0, waiting: 1, failed: 0, oldestWaitingMs: null },
    });
    expect(queueInstances[0].getJobs).toHaveBeenCalledTimes(1);
  });

  it("defaults missing active and failed counts to zero in perPoolHealth", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-29T12:00:00.000Z"));

    const { getQueue, perPoolHealth } = await loadQueuesModule();
    getQueue("ai");

    // Only waiting is present; active and failed exercise their ?? 0 branches
    // while a real waiting job still resolves oldestWaitingMs.
    queueInstances[0].getJobCounts.mockResolvedValueOnce({ waiting: 1 });
    queueInstances[0].getJobs.mockResolvedValueOnce([
      { timestamp: new Date("2026-06-29T11:59:55.000Z").getTime() },
    ]);

    await expect(perPoolHealth()).resolves.toMatchObject({
      ai: { active: 0, waiting: 1, failed: 0, oldestWaitingMs: 5_000 },
    });
  });

  it("reports a waiting job's 1-based position, and null when it is not in the page (#4470)", async () => {
    const { getQueue, queuePositionFor } = await loadQueuesModule();
    getQueue("ai");

    queueInstances[0].getWaiting.mockResolvedValueOnce([
      { id: "ahead-1" },
      { id: "queued-job" },
      { id: "behind-1" },
    ]);
    await expect(queuePositionFor("ai", "queued-job")).resolves.toBe(2);

    queueInstances[0].getWaiting.mockResolvedValueOnce([{ id: "ahead-1" }]);
    await expect(queuePositionFor("ai", "queued-job")).resolves.toBeNull();
  });

  it("caps the waiting scan at 1000 jobs and reports no position when the lookup fails (#4470)", async () => {
    const { getQueue, queuePositionFor } = await loadQueuesModule();
    getQueue("ai");

    queueInstances[0].getWaiting.mockResolvedValueOnce([{ id: "queued-job" }]);
    await expect(queuePositionFor("ai", "queued-job")).resolves.toBe(1);
    expect(queueInstances[0].getWaiting).toHaveBeenCalledWith(0, 999);

    queueInstances[0].getWaiting.mockRejectedValueOnce(new Error("redis down"));
    await expect(queuePositionFor("ai", "queued-job")).resolves.toBeNull();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      expect.objectContaining({ pool: "ai", jobId: "queued-job" }),
      "[queue] position lookup failed",
    );
  });

  it("stops waiting on a stuck queue after 2 seconds (#4470)", async () => {
    vi.useFakeTimers();
    const { getQueue, queuePositionFor } = await loadQueuesModule();
    getQueue("ai");
    queueInstances[0].getWaiting.mockReturnValueOnce(new Promise(() => {}));

    const position = queuePositionFor("ai", "queued-job");
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(position).resolves.toBeNull();
  });
});
