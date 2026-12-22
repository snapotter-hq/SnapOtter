import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRedis } from "../../helpers/fake-pdf-editor-redis.js";

const redis = vi.hoisted(() => ({ current: null as unknown }));
const deletePrefixMock = vi.hoisted(() => vi.fn());
const listJobDirsMock = vi.hoisted(() => vi.fn());

vi.mock("../../../apps/api/src/jobs/connection.js", () => ({
  sharedRedis: () => redis.current,
}));
vi.mock("../../../apps/api/src/lib/object-storage.js", () => ({
  deletePrefix: deletePrefixMock,
  listJobDirs: listJobDirsMock,
}));
vi.mock("../../../apps/api/src/config.js", () => ({
  env: { PDF_EDITOR_SESSION_TTL_HOURS: 24 },
}));
vi.mock("../../../apps/api/src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../../apps/api/src/lib/error-report.js", () => ({
  reportError: vi.fn(),
}));

import { pdfEditorSessionSweepJob } from "../../../apps/api/src/jobs/pdf-editor-session-sweep.js";
import {
  addAsset,
  createSession,
  getSession,
  listAssets,
  touchSession,
} from "../../../apps/api/src/lib/pdf-editor/session-store.js";

const DAY = 24 * 3_600_000;
const base = { userId: "u1", filename: "a.pdf", fileId: null, pageCount: 1, encrypted: false };

beforeEach(() => {
  redis.current = new FakeRedis();
  deletePrefixMock.mockReset();
  deletePrefixMock.mockResolvedValue(undefined);
  listJobDirsMock.mockReset();
  listJobDirsMock.mockResolvedValue([]);
  vi.useRealTimers();
});

describe("pdfEditorSessionSweepJob", () => {
  it("removes only expired sessions and their storage prefix", async () => {
    const { sessionId: old } = await createSession(base);
    const { sessionId: live } = await createSession(base);
    await addAsset(old, {
      assetId: "a",
      kind: "image",
      filename: "i.png",
      key: `uploads/pe-${old}/a-a.png`,
    });

    // Both sessions were created now; sweeping a day and a minute ahead would
    // expire both, so touch the live one at that future time instead.
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + DAY - 60_000);
    await touchSession(live);

    const result = await pdfEditorSessionSweepJob(Date.now() + 120_000);

    expect(result).toEqual({ removed: 1, failed: 0 });
    expect(deletePrefixMock).toHaveBeenCalledTimes(1);
    expect(deletePrefixMock).toHaveBeenCalledWith(`uploads/pe-${old}/`);
    expect(await getSession(old, "u1")).toBeNull();
    expect(await listAssets(old)).toEqual([]);
    expect(await getSession(live, "u1")).not.toBeNull();
  });

  it("does nothing when no session has expired", async () => {
    await createSession(base);
    expect(await pdfEditorSessionSweepJob()).toEqual({ removed: 0, failed: 0 });
    expect(deletePrefixMock).not.toHaveBeenCalled();
  });

  it("sweeps an expiry entry whose Redis meta already lapsed", async () => {
    const { sessionId } = await createSession(base);
    (redis.current as FakeRedis).del(`pdf-editor:s:${sessionId}`);
    const result = await pdfEditorSessionSweepJob(Date.now() + DAY + 1000);
    expect(result.removed).toBe(1);
    expect(deletePrefixMock).toHaveBeenCalledWith(`uploads/pe-${sessionId}/`);
  });

  it("keeps a session whose storage delete failed and continues with the rest", async () => {
    const { sessionId: bad } = await createSession(base);
    const { sessionId: good } = await createSession(base);
    deletePrefixMock.mockImplementation(async (prefix: string) => {
      if (prefix.includes(bad)) throw new Error("disk");
    });
    const result = await pdfEditorSessionSweepJob(Date.now() + DAY + 1000);
    expect(result).toEqual({ removed: 1, failed: 1 });
    expect(await getSession(bad, "u1")).not.toBeNull();
    expect(await getSession(good, "u1")).toBeNull();
    deletePrefixMock.mockResolvedValue(undefined);
    expect(await pdfEditorSessionSweepJob(Date.now() + DAY + 1000)).toEqual({
      removed: 1,
      failed: 0,
    });
  });

  describe("orphan dirs", () => {
    const now = Date.now();
    const orphanId = "11111111-2222-3333-4444-555555555555";

    it("deletes an old pe- dir that has no session", async () => {
      listJobDirsMock.mockResolvedValue([
        { key: `uploads/pe-${orphanId}`, size: 0, mtimeMs: now - 3 * DAY },
      ]);
      const result = await pdfEditorSessionSweepJob(now);
      expect(result).toEqual({ removed: 1, failed: 0 });
      expect(deletePrefixMock).toHaveBeenCalledWith(`uploads/pe-${orphanId}/`);
    });

    it("keeps a young orphan", async () => {
      listJobDirsMock.mockResolvedValue([
        { key: `uploads/pe-${orphanId}`, size: 0, mtimeMs: now - DAY },
      ]);
      await pdfEditorSessionSweepJob(now);
      expect(deletePrefixMock).not.toHaveBeenCalled();
    });

    it("keeps an old dir whose session meta is live", async () => {
      const { sessionId } = await createSession(base);
      listJobDirsMock.mockResolvedValue([
        { key: `uploads/pe-${sessionId}`, size: 0, mtimeMs: now - 5 * DAY },
      ]);
      await pdfEditorSessionSweepJob(now);
      expect(deletePrefixMock).not.toHaveBeenCalled();
    });

    it("ignores S3 dirs with unknown mtime and non pe- dirs", async () => {
      listJobDirsMock.mockResolvedValue([
        { key: `uploads/pe-${orphanId}`, size: 0, mtimeMs: 0 },
        { key: "uploads/some-job", size: 0, mtimeMs: now - 9 * DAY },
      ]);
      await pdfEditorSessionSweepJob(now);
      expect(deletePrefixMock).not.toHaveBeenCalled();
    });
  });
});
