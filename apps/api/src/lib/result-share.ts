import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { basename } from "node:path";
import { RESULT_PAYLOAD_FILENAME } from "../jobs/types.js";
import { hashPassword, verifyPassword } from "../plugins/auth.js";
import { isRestrictedAnonymousUser, type SurfaceIdentity } from "./shared-surfaces.js";

/** 32 bytes of entropy, base64url so the token is URL-safe with no padding. */
const SHARE_TOKEN_BYTES = 32;

/** The expiry choices the share dialog offers. */
export const SHARE_TTL_MS = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
} as const;
export type ShareTtl = keyof typeof SHARE_TTL_MS;

export const SHARE_PASSWORD_MIN_LENGTH = 4;
export const SHARE_PASSWORD_MAX_LENGTH = 128;

/** Five wrong passwords lock the link for fifteen minutes. */
export const SHARE_MAX_PASSWORD_ATTEMPTS = 5;
export const SHARE_LOCKOUT_MS = 15 * 60 * 1000;

/** A correct password issues an hourly browser grant, capped by link expiry. */
export const SHARE_ACCESS_TTL_MS = 60 * 60 * 1000;

export const SHARE_COOKIE_PREFIX = "snapotter-share-";

/** The link token is the only credential in the URL; reject anything else early. */
export function isShareTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function createShareToken(): string {
  return randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
}

/**
 * The digest stored for a link token. The raw token is a 256-bit random value,
 * so an unsalted SHA-256 is enough to make a database read useless, and it
 * keeps the lookup by digest an index hit.
 */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashSharePassword(password: string): Promise<string> {
  return hashPassword(password);
}

export function verifySharePassword(password: string, stored: string): Promise<boolean> {
  return verifyPassword(password, stored);
}

/** Constant-time digest comparison for the post-password access grant. */
export function shareAccessTokenMatches(raw: string, storedHash: string): boolean {
  const computed = Buffer.from(hashShareToken(raw), "hex");
  const expected = Buffer.from(storedHash, "hex");
  if (computed.length !== expected.length) return false;
  return timingSafeEqual(computed, expected);
}

/**
 * A result filename is a single basename that must already be one of the job's
 * output objects. The extra checks make the intent explicit at the boundary:
 * no separator, parent reference, NUL, or the worker's sidecar.
 */
export function isShareFilename(filename: string): boolean {
  if (filename.length === 0 || filename.length > 255) return false;
  if (filename === RESULT_PAYLOAD_FILENAME) return false;
  if (filename.includes("/") || filename.includes("\\") || filename.includes("\0")) return false;
  if (filename.includes("..")) return false;
  return basename(filename) === filename;
}

/**
 * Whether this request may create a result share. A signed-in session keeps
 * sharing on an optional-auth instance even when the anonymous role is
 * restricted (#6490); only the restricted anonymous visitor is refused, so a
 * share always has an accountable owner. The historical admin anonymous role
 * keeps sharing, like the library.
 */
export function isResultSharingEnabledFor(user: SurfaceIdentity | null | undefined): boolean {
  return !isRestrictedAnonymousUser(user);
}

/**
 * The effective link expiry: the chosen window, never past the result's own
 * retention deadline. A deadline in the past means there is nothing worth
 * sharing, and creation is refused rather than handing out a dead link.
 */
export function shareExpiresAt(
  now: Date,
  ttl: ShareTtl,
  retentionDeadline: Date | null,
): Date | null {
  const requested = new Date(now.getTime() + SHARE_TTL_MS[ttl]);
  if (retentionDeadline && retentionDeadline.getTime() <= now.getTime()) return null;
  return retentionDeadline && retentionDeadline < requested ? retentionDeadline : requested;
}

export function isSharePasswordAllowed(password: string): boolean {
  return (
    password.length >= SHARE_PASSWORD_MIN_LENGTH && password.length <= SHARE_PASSWORD_MAX_LENGTH
  );
}
