import { randomUUID } from "node:crypto";
import { idSchema } from "@snapotter/shared";
import { env } from "../../config.js";
import { sharedRedis } from "../../jobs/connection.js";
import { deletePrefix } from "../object-storage.js";

/**
 * Server-side state for one PDF editor session.
 *
 * The source PDF and any uploaded assets live in object storage under
 * `uploads/pe-<sessionId>/`; Redis holds the metadata, the asset list and an
 * expiry index. A session belongs to one user (or to the no-auth identity when
 * auth is disabled) and expires PDF_EDITOR_SESSION_TTL_HOURS after its last
 * use. The storage TTL sweep skips `pe-` dirs, so the session sweep is the
 * only thing that removes them.
 */

const META_PREFIX = "pdf-editor:s:";
const ASSETS_PREFIX = "pdf-editor:a:";
const USER_PREFIX = "pdf-editor:u:";
export const EXPIRY_INDEX_KEY = "pdf-editor:expiry";

export type SessionAssetKind = "image" | "pdf" | "cert" | "attachment";

export interface SessionAsset {
  assetId: string;
  kind: SessionAssetKind;
  filename: string;
  key: string;
  /** Inserted PDFs only: their page count, checked by the page-range inspect. */
  pageCount?: number;
}

export interface PdfEditorSessionMeta {
  sessionId: string;
  /** Null when auth is disabled; such a session is only reachable by null-user requests. */
  userId: string | null;
  filename: string;
  fileId: string | null;
  pageCount: number;
  encrypted: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface CreateSessionInput {
  /**
   * The id whose storage dir already holds source.pdf. The route streams the
   * upload there before it knows the page count, so it picks the id first.
   */
  sessionId?: string;
  userId: string | null;
  filename: string;
  fileId?: string | null;
  pageCount: number;
  encrypted: boolean;
}

const EXT = /^[A-Za-z0-9]{1,8}$/;

function metaKey(sessionId: string): string {
  return `${META_PREFIX}${sessionId}`;
}

function assetsKey(sessionId: string): string {
  return `${ASSETS_PREFIX}${sessionId}`;
}

/** Per-user index of session ids scored by expiresAt; the null user is one identity. */
function userKey(userId: string | null): string {
  return `${USER_PREFIX}${userId ?? "-"}`;
}

export function ttlMs(): number {
  return env.PDF_EDITOR_SESSION_TTL_HOURS * 3_600_000;
}

function assertSessionId(sessionId: string): void {
  if (!idSchema.safeParse(sessionId).success) throw new Error("Invalid session id");
}

function assertAssetId(assetId: string): void {
  if (!idSchema.safeParse(assetId).success) throw new Error("Invalid asset id");
}

export function sessionDir(sessionId: string): string {
  assertSessionId(sessionId);
  return `uploads/pe-${sessionId}`;
}

export function sourceKey(sessionId: string): string {
  return `${sessionDir(sessionId)}/source.pdf`;
}

/** Where a save's ops document waits for its worker; removed when the save settles. */
export function opsKey(sessionId: string, jobId: string): string {
  if (!idSchema.safeParse(jobId).success) throw new Error("Invalid job id");
  return `${sessionDir(sessionId)}/ops-${jobId}.json`;
}

export function assetKey(sessionId: string, assetId: string, ext: string): string {
  assertAssetId(assetId);
  if (!EXT.test(ext)) throw new Error("Invalid asset extension");
  return `${sessionDir(sessionId)}/a-${assetId}.${ext}`;
}

export async function createSession(input: CreateSessionInput): Promise<{ sessionId: string }> {
  const sessionId = input.sessionId ?? randomUUID();
  assertSessionId(sessionId);
  const now = Date.now();
  const meta: PdfEditorSessionMeta = {
    sessionId,
    userId: input.userId ?? null,
    filename: input.filename,
    fileId: input.fileId ?? null,
    pageCount: input.pageCount,
    encrypted: input.encrypted,
    createdAt: now,
    expiresAt: now + ttlMs(),
  };
  await sharedRedis()
    .multi()
    .set(metaKey(sessionId), JSON.stringify(meta), "PX", ttlMs())
    .zadd(EXPIRY_INDEX_KEY, meta.expiresAt, sessionId)
    .zadd(userKey(meta.userId), meta.expiresAt, sessionId)
    .pexpire(userKey(meta.userId), ttlMs())
    .exec();
  return { sessionId };
}

async function readMeta(sessionId: string): Promise<PdfEditorSessionMeta | null> {
  assertSessionId(sessionId);
  const raw = await sharedRedis().get(metaKey(sessionId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PdfEditorSessionMeta;
  } catch {
    return null;
  }
}

/**
 * Null for a missing or malformed id and for a session owned by someone else,
 * so routes answer 404 for all of them. A live meta does not prove the files
 * exist: callers must treat a missing source.pdf as the session being gone.
 */
export async function getSession(
  sessionId: string,
  userId: string | null,
): Promise<PdfEditorSessionMeta | null> {
  if (!idSchema.safeParse(sessionId).success) return null;
  const meta = await readMeta(sessionId);
  if (!meta || meta.userId !== (userId ?? null)) return null;
  return meta;
}

/** Push the expiry out by a full TTL. Returns the new expiresAt, or null when the session is gone. */
export async function touchSession(sessionId: string): Promise<number | null> {
  if (!idSchema.safeParse(sessionId).success) return null;
  // Hazard: read-modify-write, so a touch racing deleteSession can recreate the meta of a deleted session.
  const meta = await readMeta(sessionId);
  if (!meta) return null;
  meta.expiresAt = Date.now() + ttlMs();
  await sharedRedis()
    .multi()
    .set(metaKey(sessionId), JSON.stringify(meta), "PX", ttlMs())
    .pexpire(assetsKey(sessionId), ttlMs())
    .zadd(EXPIRY_INDEX_KEY, meta.expiresAt, sessionId)
    .zadd(userKey(meta.userId), meta.expiresAt, sessionId)
    .pexpire(userKey(meta.userId), ttlMs())
    .exec();
  return meta.expiresAt;
}

export async function addAsset(sessionId: string, asset: SessionAsset): Promise<void> {
  assertSessionId(sessionId);
  assertAssetId(asset.assetId);
  if (!asset.key.startsWith(`${sessionDir(sessionId)}/`) || asset.key.includes("..")) {
    throw new Error("Asset key is outside the session dir");
  }
  await sharedRedis()
    .multi()
    .hset(assetsKey(sessionId), asset.assetId, JSON.stringify(asset))
    .pexpire(assetsKey(sessionId), ttlMs())
    .exec();
}

export async function listAssets(sessionId: string): Promise<SessionAsset[]> {
  assertSessionId(sessionId);
  const all = await sharedRedis().hgetall(assetsKey(sessionId));
  return Object.values(all).map((raw) => JSON.parse(raw) as SessionAsset);
}

export async function getAsset(sessionId: string, assetId: string): Promise<SessionAsset | null> {
  assertSessionId(sessionId);
  assertAssetId(assetId);
  const raw = await sharedRedis().hget(assetsKey(sessionId), assetId);
  return raw ? (JSON.parse(raw) as SessionAsset) : null;
}

/** Drops the asset record; the caller deletes the stored object. */
export async function removeAsset(sessionId: string, assetId: string): Promise<void> {
  assertSessionId(sessionId);
  assertAssetId(assetId);
  await sharedRedis().hdel(assetsKey(sessionId), assetId);
}

/**
 * Storage first: if the delete fails the session stays indexed and the sweep
 * retries it. A session whose meta already expired leaves its user index
 * entry to age out by score.
 */
export async function deleteSession(sessionId: string): Promise<void> {
  await deletePrefix(`${sessionDir(sessionId)}/`);
  const meta = await readMeta(sessionId);
  const tx = sharedRedis()
    .multi()
    .del(metaKey(sessionId), assetsKey(sessionId))
    .zrem(EXPIRY_INDEX_KEY, sessionId);
  if (meta) tx.zrem(userKey(meta.userId), sessionId);
  await tx.exec();
}

/** Live sessions a user holds (expired entries are dropped first). */
export async function countUserSessions(userId: string | null, now = Date.now()): Promise<number> {
  const results = await sharedRedis()
    .multi()
    .zremrangebyscore(userKey(userId), "-inf", now)
    .zcard(userKey(userId))
    .exec();
  const count = results?.[1]?.[1];
  return typeof count === "number" ? count : 0;
}

export async function assetCount(sessionId: string): Promise<number> {
  assertSessionId(sessionId);
  return sharedRedis().hlen(assetsKey(sessionId));
}

/** True while Redis still holds the session's meta. */
export async function sessionMetaExists(sessionId: string): Promise<boolean> {
  return (await readMeta(sessionId)) !== null;
}

/** Ids of sessions whose expiry has passed, oldest first. */
export async function expiredSessionIds(now = Date.now()): Promise<string[]> {
  return sharedRedis().zrangebyscore(EXPIRY_INDEX_KEY, "-inf", now);
}
