import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sharedRedis } from "../jobs/connection.js";

/**
 * The signature handoff between the desktop signing session and a phone.
 *
 * A phone has no desktop session cookie, so the token in the QR code is the
 * only authority the mobile page gets. It is a 32-byte random capability,
 * stored in Redis as a SHA-256 digest so a Redis dump cannot be replayed, and
 * bound to one signed-in user and one desktop signing job. The session holds
 * exactly one signature image and nothing else: no job rows, no files, no
 * document bytes. The desktop poll consumes the image, so a capture cannot be
 * applied twice, and both keys expire together after five minutes.
 */

export const HANDOFF_TTL_MS = 5 * 60_000;

/** A canvas signature is well under this even at high screens density. */
export const MAX_HANDOFF_SIGNATURE_BYTES = 1024 * 1024;

const SESSION_PREFIX = "signature-handoff:s:";
const TOKEN_PREFIX = "signature-handoff:t:";

interface StoredHandoffSession {
  v: 1;
  userId: string;
  jobId: string;
  createdAt: number;
  expiresAt: number;
  /** The captured PNG as a data URL. Present until the desktop consumes it. */
  signature?: string;
  uploadedAt?: number;
  claimedAt?: number;
}

export interface CreatedSignatureHandoff {
  sessionId: string;
  token: string;
  expiresAt: number;
}

export interface HandoffTokenStatus {
  status: "pending" | "used";
  expiresAt: number;
}

export type HandoffTokenLookup = HandoffTokenStatus | "missing" | "expired";

export interface HandoffPollResult {
  status: "pending" | "ready";
  jobId: string;
  expiresAt: number;
  /** Only on a ready result: the signature this poll consumed. */
  signature?: string;
}

export type HandoffPollOutcome =
  | HandoffPollResult
  | { status: "expired" }
  | { status: "missing" }
  | { status: "mismatch" }
  | { status: "claimed" };

export type HandoffUploadOutcome = "stored" | "expired" | "used" | "missing";

function sessionKey(sessionId: string): string {
  return `${SESSION_PREFIX}${sessionId}`;
}

function tokenKey(token: string): string {
  return `${TOKEN_PREFIX}${createHash("sha256").update(token).digest("hex")}`;
}

export function hashHandoffToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function remainingTtlMs(expiresAt: number, now: number): number {
  // Already-expired sessions keep a short grace so the routes can answer 410
  // instead of 404 while the timestamp still proves the expiry.
  return Math.max(60_000, expiresAt - now);
}

/** Create a session for one desktop signing job and return its mobile token. */
export async function createSignatureHandoff(options: {
  userId: string;
  jobId: string;
  now?: number;
  ttlMs?: number;
}): Promise<CreatedSignatureHandoff> {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? HANDOFF_TTL_MS;
  const sessionId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + ttlMs;
  const session: StoredHandoffSession = {
    v: 1,
    userId: options.userId,
    jobId: options.jobId,
    createdAt: now,
    expiresAt,
  };
  const px = remainingTtlMs(expiresAt, now);
  const redis = sharedRedis();
  await redis
    .multi()
    .set(sessionKey(sessionId), JSON.stringify(session), "PX", px)
    .set(tokenKey(token), sessionId, "PX", px)
    .exec();
  return { sessionId, token, expiresAt };
}

async function readSession(sessionId: string): Promise<StoredHandoffSession | null> {
  const raw = await sharedRedis().get(sessionKey(sessionId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredHandoffSession;
  } catch {
    return null;
  }
}

/**
 * What the mobile page may know before it draws: whether the link still works.
 * It learns nothing about the user, the document, or the job behind it.
 */
export async function lookupHandoffToken(
  token: string,
  now = Date.now(),
): Promise<HandoffTokenLookup> {
  const sessionId = await sharedRedis().get(tokenKey(token));
  if (!sessionId) return "missing";
  const session = await readSession(sessionId);
  if (!session) return "missing";
  if (now > session.expiresAt) return "expired";
  return { status: session.uploadedAt ? "used" : "pending", expiresAt: session.expiresAt };
}

const STORE_SIGNATURE_SCRIPT = `
local raw = redis.call("GET", KEYS[1])
if not raw then return "missing" end
local ok, session = pcall(cjson.decode, raw)
if not ok then return "missing" end
if tonumber(ARGV[1]) > tonumber(session.expiresAt) then return "expired" end
if session.uploadedAt then return "used" end
session.signature = ARGV[2]
session.uploadedAt = tonumber(ARGV[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 1 then ttl = 1 end
redis.call("SET", KEYS[1], cjson.encode(session), "PX", ttl)
return "stored"
`;

/** Attach the captured signature to the session behind a still-valid token. */
export async function storeHandoffSignature(
  token: string,
  dataUrl: string,
  now = Date.now(),
): Promise<HandoffUploadOutcome> {
  const sessionId = await sharedRedis().get(tokenKey(token));
  if (!sessionId) return "missing";
  const result = await sharedRedis().eval(
    STORE_SIGNATURE_SCRIPT,
    1,
    sessionKey(sessionId),
    String(now),
    dataUrl,
  );
  if (result === "stored" || result === "expired" || result === "used") return result;
  return "missing";
}

const POLL_SCRIPT = `
local raw = redis.call("GET", KEYS[1])
if not raw then return {"missing"} end
local ok, session = pcall(cjson.decode, raw)
if not ok then return {"missing"} end
if tonumber(ARGV[1]) > tonumber(session.expiresAt) then return {"expired"} end
if session.userId ~= ARGV[2] or session.jobId ~= ARGV[3] then return {"mismatch"} end
if session.claimedAt then return {"claimed"} end
if not session.signature then
  return {"pending", session.jobId, string.format("%.0f", session.expiresAt)}
end
local signature = session.signature
session.signature = nil
session.claimedAt = tonumber(ARGV[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 1 then ttl = 1 end
redis.call("SET", KEYS[1], cjson.encode(session), "PX", ttl)
return {"ready", signature, session.jobId, string.format("%.0f", session.expiresAt)}
`;

/**
 * The desktop's poll. Only the user who created the session and the job it was
 * bound to may read it, and the first read that finds a signature consumes it.
 */
export async function consumeHandoffSignature(options: {
  sessionId: string;
  userId: string;
  jobId: string;
  now?: number;
}): Promise<HandoffPollOutcome> {
  const now = options.now ?? Date.now();
  const raw = await sharedRedis().eval(
    POLL_SCRIPT,
    1,
    sessionKey(options.sessionId),
    String(now),
    options.userId,
    options.jobId,
  );
  if (!Array.isArray(raw) || raw.length === 0) return { status: "missing" };
  const [status, first, second, third] = raw as string[];
  if (status === "ready") {
    return {
      status: "ready",
      signature: first,
      jobId: second,
      expiresAt: Number(third),
    };
  }
  if (status === "pending") {
    return { status: "pending", jobId: first, expiresAt: Number(second) };
  }
  if (status === "expired" || status === "mismatch" || status === "claimed") {
    return { status };
  }
  return { status: "missing" };
}
