import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { env } from "../config.js";

const TOKEN_CONTEXT = "snapotter-job-progress-v1:";
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

let fallbackSecret: string | undefined;

/**
 * The HMAC key for per-job progress capabilities. Production boot fills
 * COOKIE_SECRET from the shared settings row before serving, so every replica
 * agrees. A test harness that builds Fastify without index.ts keeps one
 * process-local key so sign and verify still round-trip.
 */
function tokenSecret(): string {
  if (env.COOKIE_SECRET) return env.COOKIE_SECRET;
  fallbackSecret ??= randomUUID() + randomUUID();
  return fallbackSecret;
}

/**
 * A capability for one job's progress stream (#6417). On a restricted no-login
 * instance the job UUID alone is shared between visitors, so the synchronous
 * 202 answer carries this per-job token instead of minting a visitor identity.
 */
export function createJobStreamToken(jobId: string): string {
  return createHmac("sha256", tokenSecret()).update(`${TOKEN_CONTEXT}${jobId}`).digest("base64url");
}

export function verifyJobStreamToken(jobId: unknown, token: unknown): boolean {
  if (typeof jobId !== "string" || jobId.length === 0) return false;
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return false;
  const expected = Buffer.from(createJobStreamToken(jobId));
  const actual = Buffer.from(token);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
