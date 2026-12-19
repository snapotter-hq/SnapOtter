import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deletePrefix: vi.fn(),
  rows: [] as Array<unknown[]>,
}));

vi.mock("../../../../apps/api/src/lib/object-storage.js", () => ({
  deletePrefix: mocks.deletePrefix,
}));
vi.mock("../../../../apps/api/src/lib/logger.js", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../../../apps/api/src/db/index.js", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(async () => {
          const next = mocks.rows.shift();
          if (!next) throw new Error("db down");
          return next;
        }),
      })),
    })),
  },
  schema: {
    users: { id: "users.id", legalHold: "users.legalHold", team: "users.team" },
    teams: { id: "teams.id", legalHold: "teams.legalHold" },
  },
}));

const {
  batchChildDirs,
  batchChildInputPrefixes,
  reclaimBatchChildInputs,
  reclaimBatchChildStorage,
  reclaimFinishedBatchChildInput,
} = await import("../../../../apps/api/src/jobs/batch-reclaim.js");

const dirs = ["b-f0", "b-f1"];

beforeEach(() => {
  mocks.deletePrefix.mockReset().mockResolvedValue(undefined);
  mocks.rows = [];
});

describe("reclaimBatchChildStorage (#1241)", () => {
  it("deletes uploads and outputs for every dir when no user is involved", async () => {
    await reclaimBatchChildStorage({ parentId: "b", userId: null, dirs });
    expect(mocks.deletePrefix.mock.calls.map(([p]) => p)).toEqual([
      "uploads/b-f0",
      "outputs/b-f0",
      "uploads/b-f1",
      "outputs/b-f1",
    ]);
  });

  it("deletes when neither the user nor their team is held", async () => {
    mocks.rows = [[{ legalHold: false, team: "t1" }], [{ legalHold: false }]];
    await reclaimBatchChildStorage({ parentId: "b", userId: "u1", dirs });
    expect(mocks.deletePrefix).toHaveBeenCalledTimes(4);
  });

  it("keeps everything when the user is under legal hold", async () => {
    mocks.rows = [[{ legalHold: true, team: "t1" }]];
    await reclaimBatchChildStorage({ parentId: "b", userId: "u1", dirs });
    expect(mocks.deletePrefix).not.toHaveBeenCalled();
  });

  it("keeps everything when the user's team is under legal hold", async () => {
    mocks.rows = [[{ legalHold: false, team: "t1" }], [{ legalHold: true }]];
    await reclaimBatchChildStorage({ parentId: "b", userId: "u1", dirs });
    expect(mocks.deletePrefix).not.toHaveBeenCalled();
  });

  it("keeps everything when the hold lookup fails", async () => {
    await reclaimBatchChildStorage({ parentId: "b", userId: "u1", dirs });
    expect(mocks.deletePrefix).not.toHaveBeenCalled();
  });

  it("runs deletes in parallel, capped, so a large batch isn't a long serial walk (#4184)", async () => {
    let inFlight = 0;
    let peak = 0;
    mocks.deletePrefix.mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
    });
    const many = Array.from({ length: 40 }, (_, i) => `b-f${i}`);
    await reclaimBatchChildStorage({ parentId: "b", userId: null, dirs: many });
    expect(mocks.deletePrefix).toHaveBeenCalledTimes(80);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it("keeps going past a failed delete", async () => {
    mocks.deletePrefix.mockRejectedValueOnce(new Error("EBUSY"));
    await reclaimBatchChildStorage({ parentId: "b", userId: null, dirs });
    expect(mocks.deletePrefix).toHaveBeenCalledTimes(4);
  });
});

describe("batchChildDirs", () => {
  it("covers flow children, steps, and dirs named by keys, ignoring foreign dirs", () => {
    const out = batchChildDirs("b.1", 1, 2, [
      "outputs/b.1-f0-s5/x.png",
      "outputs/b.1/batch.zip",
      "outputs/other-f0/y.png",
      undefined,
    ]);
    expect(out.sort()).toEqual(["b.1-f0", "b.1-f0-s0", "b.1-f0-s1", "b.1-f0-s5"]);
  });
});

describe("batchChildInputPrefixes (#4179)", () => {
  it("frees only a tool child's upload, leaving its output for the ZIP", () => {
    expect(batchChildInputPrefixes("b-f3")).toEqual(["uploads/b-f3"]);
  });

  it("covers every pipeline step's upload and intermediate output", () => {
    expect(batchChildInputPrefixes("b-f3", 2)).toEqual([
      "uploads/b-f3-s0",
      "outputs/b-f3-s0",
      "uploads/b-f3-s1",
      "outputs/b-f3-s1",
    ]);
  });

  it("never names the child's own output directory, which batch-finalize still packages", () => {
    expect(batchChildInputPrefixes("b-f3")).not.toContain("outputs/b-f3");
    expect(batchChildInputPrefixes("b-f3", 3)).not.toContain("outputs/b-f3");
  });
});

describe("reclaimBatchChildInputs (#4179)", () => {
  it("deletes a finished child's upload so the cap frees while the batch runs", async () => {
    await reclaimBatchChildInputs({ parentId: "b", userId: null, childId: "b-f1" });
    expect(mocks.deletePrefix.mock.calls.map(([p]) => p)).toEqual(["uploads/b-f1"]);
  });

  it("deletes a pipeline child's step uploads and intermediate outputs", async () => {
    await reclaimBatchChildInputs({ parentId: "b", userId: null, childId: "b-f1", stepCount: 2 });
    expect(mocks.deletePrefix.mock.calls.map(([p]) => p)).toEqual([
      "uploads/b-f1-s0",
      "outputs/b-f1-s0",
      "uploads/b-f1-s1",
      "outputs/b-f1-s1",
    ]);
  });

  it("keeps the input when the user is under legal hold", async () => {
    mocks.rows = [[{ legalHold: true, team: "t1" }]];
    await reclaimBatchChildInputs({ parentId: "b", userId: "u1", childId: "b-f1" });
    expect(mocks.deletePrefix).not.toHaveBeenCalled();
  });

  it("keeps going past a failed delete, leaving the rest to the batch-terminal reclaim", async () => {
    mocks.deletePrefix.mockRejectedValueOnce(new Error("EBUSY"));
    await reclaimBatchChildInputs({ parentId: "b", userId: null, childId: "b-f1", stepCount: 1 });
    expect(mocks.deletePrefix).toHaveBeenCalledTimes(2);
  });
});

describe("reclaimFinishedBatchChildInput (#4179)", () => {
  it("returns before the delete settles, so a child's completion is not held behind it", () => {
    let release: (() => void) | undefined;
    mocks.deletePrefix.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const returned = reclaimFinishedBatchChildInput({
      parentId: "b",
      userId: null,
      childId: "b-f1",
    });

    expect(returned).toBeUndefined();
    expect(mocks.deletePrefix).toHaveBeenCalledWith("uploads/b-f1");
    release?.();
  });

  it("does nothing for a job that is not a batch child", () => {
    reclaimFinishedBatchChildInput({ parentId: undefined, userId: null, childId: "job-1" });
    expect(mocks.deletePrefix).not.toHaveBeenCalled();
  });

  it("logs a fault instead of surfacing an unhandled rejection", async () => {
    const { logger } = await import("../../../../apps/api/src/lib/logger.js");
    mocks.deletePrefix.mockRejectedValue(new Error("EBUSY"));

    reclaimFinishedBatchChildInput({ parentId: "b", userId: null, childId: "b-f1" });

    await vi.waitFor(() =>
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ jobId: "b", prefix: "uploads/b-f1" }),
        expect.stringContaining("storage sweep"),
      ),
    );
  });
});
