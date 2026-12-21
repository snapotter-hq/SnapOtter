import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRedis } from "../../helpers/fake-pdf-editor-redis.js";

const redis = vi.hoisted(() => ({ current: null as unknown }));
const deletePrefixMock = vi.hoisted(() => vi.fn());

vi.mock("../../../apps/api/src/jobs/connection.js", () => ({
  sharedRedis: () => redis.current,
}));
vi.mock("../../../apps/api/src/lib/object-storage.js", () => ({
  deletePrefix: deletePrefixMock,
}));
vi.mock("../../../apps/api/src/config.js", () => ({
  env: { PDF_EDITOR_SESSION_TTL_HOURS: 24 },
}));

import {
  addAsset,
  assetCount,
  assetKey,
  countUserSessions,
  createSession,
  deleteSession,
  EXPIRY_INDEX_KEY,
  getSession,
  listAssets,
  opsKey,
  removeAsset,
  sessionDir,
  sourceKey,
  touchSession,
} from "../../../apps/api/src/lib/pdf-editor/session-store.js";

const DAY = 24 * 3_600_000;
const base = { filename: "a.pdf", fileId: null, pageCount: 3, encrypted: false };

let fake: FakeRedis;

beforeEach(() => {
  fake = new FakeRedis();
  redis.current = fake;
  deletePrefixMock.mockReset();
  deletePrefixMock.mockResolvedValue(undefined);
  vi.useRealTimers();
});

describe("pdf editor session store", () => {
  it("creates a session with createdAt, expiresAt and an expiry index entry", async () => {
    const before = Date.now();
    const { sessionId } = await createSession({ userId: "u1", ...base });
    const meta = await getSession(sessionId, "u1");
    expect(meta).toMatchObject({ sessionId, userId: "u1", pageCount: 3, filename: "a.pdf" });
    expect(meta?.createdAt).toBeGreaterThanOrEqual(before);
    expect(meta?.expiresAt).toBe((meta?.createdAt ?? 0) + DAY);
    expect(fake.zscoreOf(EXPIRY_INDEX_KEY, sessionId)).toBe(meta?.expiresAt);
  });

  it("returns null for a missing session or another user's session", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    expect(await getSession(sessionId, "u2")).toBeNull();
    expect(await getSession(sessionId, null)).toBeNull();
    expect(await getSession("nope", "u1")).toBeNull();
  });

  it("treats a null user as its own identity", async () => {
    const { sessionId } = await createSession({ userId: null, ...base });
    expect(await getSession(sessionId, null)).not.toBeNull();
    expect(await getSession(sessionId, "u1")).toBeNull();
  });

  it("touch extends the meta TTL, asset TTL and expiry score", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { sessionId } = await createSession({ userId: "u1", ...base });
    await addAsset(sessionId, {
      assetId: "x1",
      kind: "image",
      filename: "i.png",
      key: `uploads/pe-${sessionId}/a-x1.png`,
    });
    vi.setSystemTime(1_000_000 + 5 * 3_600_000);
    const expiresAt = await touchSession(sessionId);
    expect(expiresAt).toBe(1_000_000 + 5 * 3_600_000 + DAY);
    expect(fake.zscoreOf(EXPIRY_INDEX_KEY, sessionId)).toBe(expiresAt);
    expect(fake.ttlOf(`pdf-editor:s:${sessionId}`)).toBe(expiresAt);
    expect(fake.ttlOf(`pdf-editor:a:${sessionId}`)).toBe(expiresAt);
    expect((await getSession(sessionId, "u1"))?.expiresAt).toBe(expiresAt);
  });

  it("touch on a missing session returns null and indexes nothing", async () => {
    expect(await touchSession("ghost")).toBeNull();
    expect(fake.zscoreOf(EXPIRY_INDEX_KEY, "ghost")).toBeUndefined();
  });

  it("adds, lists and removes assets", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    const a = {
      assetId: "img-1",
      kind: "image" as const,
      filename: "i.png",
      key: `uploads/pe-${sessionId}/a-img-1.png`,
    };
    const b = {
      assetId: "cert_2",
      kind: "cert" as const,
      filename: "c.p12",
      key: `uploads/pe-${sessionId}/a-cert_2.p12`,
    };
    await addAsset(sessionId, a);
    await addAsset(sessionId, b);
    expect(await listAssets(sessionId)).toEqual(expect.arrayContaining([a, b]));
    await removeAsset(sessionId, "img-1");
    expect(await listAssets(sessionId)).toEqual([b]);
  });

  it("builds storage keys that satisfy the object key rules", async () => {
    const { isValidObjectKey } = await vi.importActual<
      typeof import("../../../apps/api/src/lib/object-storage.js")
    >("../../../apps/api/src/lib/object-storage.js");
    const id = "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab";
    expect(sourceKey(id)).toBe(`uploads/pe-${id}/source.pdf`);
    expect(assetKey(id, "abc_1-2", "png")).toBe(`uploads/pe-${id}/a-abc_1-2.png`);
    expect(isValidObjectKey(sourceKey(id))).toBe(true);
    expect(isValidObjectKey(assetKey(id, "abc_1-2", "png"))).toBe(true);
  });

  it("rejects asset ids and extensions that could escape the session dir", () => {
    expect(() => assetKey("s", "../x", "png")).toThrow();
    expect(() => assetKey("s", "a/b", "png")).toThrow();
    expect(() => assetKey("s", "ok", "p/g")).toThrow();
    expect(() => assetKey("s", "x".repeat(65), "png")).toThrow();
  });

  it("deleteSession removes the storage prefix, keys and index entry", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    await addAsset(sessionId, {
      assetId: "a",
      kind: "pdf",
      filename: "p.pdf",
      key: `uploads/pe-${sessionId}/a-a.pdf`,
    });
    await deleteSession(sessionId);
    expect(deletePrefixMock).toHaveBeenCalledWith(`uploads/pe-${sessionId}/`);
    expect(await getSession(sessionId, "u1")).toBeNull();
    expect(await listAssets(sessionId)).toEqual([]);
    expect(fake.zscoreOf(EXPIRY_INDEX_KEY, sessionId)).toBeUndefined();
  });

  it("deleteSession keeps the session indexed when the storage delete fails", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    deletePrefixMock.mockRejectedValueOnce(new Error("disk"));
    await expect(deleteSession(sessionId)).rejects.toThrow("disk");
    expect(fake.zscoreOf(EXPIRY_INDEX_KEY, sessionId)).toBeDefined();
    expect(await getSession(sessionId, "u1")).not.toBeNull();
  });

  it("rejects malformed session ids in every entry point", async () => {
    for (const bad of ["../x", "a/b", "", "x".repeat(65)]) {
      expect(await getSession(bad, "u1")).toBeNull();
      expect(await touchSession(bad)).toBeNull();
      expect(() => sessionDir(bad)).toThrow();
      await expect(deleteSession(bad)).rejects.toThrow();
      await expect(listAssets(bad)).rejects.toThrow();
      await expect(removeAsset(bad, "a")).rejects.toThrow();
      await expect(
        addAsset(bad, { assetId: "a", kind: "pdf", filename: "p", key: "k" }),
      ).rejects.toThrow();
    }
    expect(deletePrefixMock).not.toHaveBeenCalled();
  });

  it("rejects bad asset ids and keys outside the session dir", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    const good = `uploads/pe-${sessionId}/a-x.png`;
    await expect(
      addAsset(sessionId, { assetId: "../x", kind: "image", filename: "i", key: good }),
    ).rejects.toThrow();
    await expect(removeAsset(sessionId, "a/b")).rejects.toThrow();
    for (const key of ["uploads/pe-other/a-x.png", `uploads/pe-${sessionId}/../x`, "outputs/x/y"]) {
      await expect(
        addAsset(sessionId, { assetId: "x", kind: "image", filename: "i", key }),
      ).rejects.toThrow();
    }
    await addAsset(sessionId, { assetId: "x", kind: "image", filename: "i", key: good });
    expect(await listAssets(sessionId)).toHaveLength(1);
  });

  it("counts a user's live sessions, with the null user as one identity", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const a = await createSession({ userId: "u1", ...base });
    await createSession({ userId: "u1", ...base });
    await createSession({ userId: "u2", ...base });
    await createSession({ userId: null, ...base });
    expect(await countUserSessions("u1")).toBe(2);
    expect(await countUserSessions("u2")).toBe(1);
    expect(await countUserSessions(null)).toBe(1);
    await deleteSession(a.sessionId);
    expect(await countUserSessions("u1")).toBe(1);
    vi.setSystemTime(1_000_000 + DAY + 1);
    expect(await countUserSessions("u1")).toBe(0);
  });

  it("keeps a touched session counted past its first expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { sessionId } = await createSession({ userId: "u1", ...base });
    vi.setSystemTime(1_000_000 + DAY - 1);
    await touchSession(sessionId);
    vi.setSystemTime(1_000_000 + DAY + 1);
    expect(await countUserSessions("u1")).toBe(1);
  });

  it("counts a session's assets", async () => {
    const { sessionId } = await createSession({ userId: "u1", ...base });
    expect(await assetCount(sessionId)).toBe(0);
    await addAsset(sessionId, {
      assetId: "a",
      kind: "image",
      filename: "i.png",
      key: `uploads/pe-${sessionId}/a-a.png`,
    });
    expect(await assetCount(sessionId)).toBe(1);
  });

  it("keys a save's ops document inside the session dir", () => {
    const id = "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab";
    const job = "11111111-2222-4333-8444-555555555555";
    expect(opsKey(id, job)).toBe(`uploads/pe-${id}/ops-${job}.json`);
    expect(() => opsKey(id, "../x")).toThrow();
  });
});
