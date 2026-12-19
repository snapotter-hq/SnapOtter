import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { auditFromRequest } from "../lib/audit.js";
import { getMaxAgeMs } from "../lib/cleanup.js";
import { formatZodErrors } from "../lib/errors.js";
import {
  getObjectSize,
  getObjectStream,
  isS3MissingShape,
  isStorageServiceFault,
  normalizeS3ReadFault,
} from "../lib/object-storage.js";
import {
  createShareToken,
  hashSharePassword,
  hashShareToken,
  isResultSharingEnabledFor,
  isShareFilename,
  isSharePasswordAllowed,
  isShareTokenShape,
  SHARE_ACCESS_TTL_MS,
  SHARE_COOKIE_PREFIX,
  SHARE_LOCKOUT_MS,
  SHARE_MAX_PASSWORD_ATTEMPTS,
  SHARE_PASSWORD_MAX_LENGTH,
  SHARE_PASSWORD_MIN_LENGTH,
  SHARE_TTL_MS,
  type ShareTtl,
  shareAccessTokenMatches,
  shareExpiresAt,
  verifySharePassword,
} from "../lib/result-share.js";
import { jobRetentionDeadline } from "../lib/retention.js";
import { isSecureRequest } from "../lib/secure-cookie.js";
import { requireAuth } from "../plugins/auth.js";
import { getContentType, guardedDownloadStream } from "./files.js";

const CREATE_BODY_LIMIT = 4 * 1024;
const UNLOCK_BODY_LIMIT = 2 * 1024;
const FINISHED_STATUSES = new Set(["completed", "canceled"]);
const PREVIEWABLE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
]);

const createSchema = z.object({
  jobId: z.string().min(1).max(128),
  filename: z.string().min(1).max(255),
  expiresIn: z.enum(["1h", "24h", "7d"]),
  password: z.string().max(SHARE_PASSWORD_MAX_LENGTH).optional(),
});

const unlockSchema = z.object({
  password: z.string().max(SHARE_PASSWORD_MAX_LENGTH),
});

type ShareRow = typeof schema.resultShares.$inferSelect;

interface ResolvedShare {
  share: ShareRow;
  key: string;
  filename: string;
  contentType: string;
  previewable: boolean;
  size: number;
}

/**
 * Find a share that may still be served: not revoked, not past its own expiry,
 * its job row not purged, and its bytes inside the result's retention window.
 * Callers get one null for every reason, so missing, expired, revoked, swept,
 * and foreign links are indistinguishable.
 */
async function resolveActiveShare(
  token: string,
  now: Date,
): Promise<{ share: ShareRow; key: string; jobExpiresAt: Date | null } | null> {
  if (!isShareTokenShape(token)) return null;

  const [share] = await db
    .select()
    .from(schema.resultShares)
    .where(eq(schema.resultShares.tokenHash, hashShareToken(token)));
  if (!share || share.revokedAt || share.expiresAt.getTime() <= now.getTime()) return null;

  const [job] = await db
    .select({
      id: schema.jobs.id,
      status: schema.jobs.status,
      outputRefs: schema.jobs.outputRefs,
      purgedAt: schema.jobs.purgedAt,
      deleteAfter: schema.jobs.deleteAfter,
      completedAt: schema.jobs.completedAt,
      createdAt: schema.jobs.createdAt,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, share.jobId));

  if (!job || job.purgedAt || !FINISHED_STATUSES.has(job.status)) return null;

  const key = `outputs/${job.id}/${share.filename}`;
  if (!job.outputRefs?.includes(key)) return null;

  const maxAgeMs = await getMaxAgeMs();
  const jobExpiresAt = jobRetentionDeadline(job, maxAgeMs);
  if (jobExpiresAt && jobExpiresAt.getTime() <= now.getTime()) return null;

  return { share, key, jobExpiresAt };
}

function shareAccessGranted(request: FastifyRequest, share: ShareRow, now: Date): boolean {
  if (!share.passwordHash) return true;
  if (!share.accessTokenHash || !share.accessExpiresAt) return false;
  if (share.accessExpiresAt.getTime() <= now.getTime()) return false;
  const raw = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies?.[
    `${SHARE_COOKIE_PREFIX}${share.id}`
  ];
  return typeof raw === "string" && shareAccessTokenMatches(raw, share.accessTokenHash);
}

function isMissingObject(error: unknown): boolean {
  if (isS3MissingShape(error)) return true;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENAMETOOLONG";
}

/** Size of the one object a share references, or null when its bytes are gone. */
async function shareObjectSize(key: string): Promise<number | null> {
  try {
    return await getObjectSize(key);
  } catch (error) {
    if (isStorageServiceFault(error)) throw normalizeS3ReadFault(error);
    if (isMissingObject(error)) return null;
    throw error;
  }
}

async function resolveShareForReply(
  request: FastifyRequest<{ Params: { token: string } }>,
  reply: FastifyReply,
): Promise<ResolvedShare | null> {
  const now = new Date();
  const resolved = await resolveActiveShare(request.params.token, now);
  if (!resolved) {
    reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
    return null;
  }
  if (!shareAccessGranted(request, resolved.share, now)) {
    reply.status(401).send({
      error: "Password required",
      code: "AUTH_REQUIRED",
    });
    return null;
  }

  const size = await shareObjectSize(resolved.key);
  if (size === null) {
    reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
    return null;
  }

  const contentType = getContentType(
    extname(resolved.share.filename).toLowerCase().replace(/^\./, ""),
  );
  return {
    share: resolved.share,
    key: resolved.key,
    filename: resolved.share.filename,
    contentType,
    previewable: PREVIEWABLE_TYPES.has(contentType.split(";")[0]),
    size,
  };
}

function setShareResponseHeaders(reply: FastifyReply): void {
  reply.header("Cache-Control", "private, no-store");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("X-Robots-Tag", "noindex, nofollow");
}

function contentDisposition(disposition: "inline" | "attachment", filename: string): string {
  return `${disposition}; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

async function streamShareObject(
  request: FastifyRequest<{ Params: { token: string } }>,
  reply: FastifyReply,
  disposition: "inline" | "attachment",
): Promise<FastifyReply> {
  setShareResponseHeaders(reply);
  const resolved = await resolveShareForReply(request, reply);
  if (!resolved) return reply;

  let stream: Awaited<ReturnType<typeof getObjectStream>>;
  try {
    stream = await getObjectStream(resolved.key);
  } catch (error) {
    if (isStorageServiceFault(error)) throw normalizeS3ReadFault(error);
    if (isMissingObject(error)) {
      return reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
    }
    throw error;
  }

  const wantsInline = disposition === "inline" && resolved.previewable;
  return reply
    .header("Content-Type", resolved.contentType)
    .header(
      "Content-Disposition",
      contentDisposition(wantsInline ? "inline" : "attachment", resolved.filename),
    )
    .header("Content-Length", String(resolved.size))
    .send(guardedDownloadStream(request, reply, stream, resolved.key, resolved.size));
}

function setShareCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  shareId: string,
  rawAccessToken: string,
  accessExpiresAt: Date,
): void {
  const cookieReply = reply as FastifyReply & {
    setCookie?: (name: string, value: string, opts: Record<string, unknown>) => FastifyReply;
  };
  if (typeof cookieReply.setCookie !== "function") return;
  const maxAge = Math.max(1, Math.floor((accessExpiresAt.getTime() - Date.now()) / 1000));
  cookieReply.setCookie(`${SHARE_COOKIE_PREFIX}${shareId}`, rawAccessToken, {
    path: `${env.BASE_PATH}/`,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    maxAge,
  });
}

export function registerShareRoutes(app: FastifyInstance): void {
  // Create a link for one finished output the caller owns.
  app.post(
    "/api/v1/result-shares",
    { bodyLimit: CREATE_BODY_LIMIT },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      if (!isResultSharingEnabledFor(user)) {
        return reply.status(403).send({
          error: "Result sharing is disabled on this instance",
          code: "FORBIDDEN",
        });
      }

      const parsed = createSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid share request",
          code: "VALIDATION_ERROR",
          details: formatZodErrors(parsed.error.issues),
        });
      }
      const { jobId, filename, expiresIn } = parsed.data;
      const password = parsed.data.password?.length ? parsed.data.password : null;

      if (!isShareFilename(filename)) {
        return reply.status(400).send({ error: "Invalid filename", code: "VALIDATION_ERROR" });
      }
      if (password !== null && !isSharePasswordAllowed(password)) {
        return reply.status(400).send({
          error: `Share passwords must be ${SHARE_PASSWORD_MIN_LENGTH}-${SHARE_PASSWORD_MAX_LENGTH} characters`,
          code: "VALIDATION_ERROR",
          details: { minLength: SHARE_PASSWORD_MIN_LENGTH, maxLength: SHARE_PASSWORD_MAX_LENGTH },
        });
      }

      const [job] = await db
        .select({
          id: schema.jobs.id,
          userId: schema.jobs.userId,
          status: schema.jobs.status,
          outputRefs: schema.jobs.outputRefs,
          purgedAt: schema.jobs.purgedAt,
          deleteAfter: schema.jobs.deleteAfter,
          completedAt: schema.jobs.completedAt,
          createdAt: schema.jobs.createdAt,
        })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, jobId));

      // Owner-only, and the same 404 for missing and foreign jobs so the route
      // cannot be used to enumerate another account's results.
      if (!job || job.userId !== user.id || job.purgedAt || !FINISHED_STATUSES.has(job.status)) {
        return reply.status(404).send({ error: "Result not found", code: "NOT_FOUND" });
      }

      const key = `outputs/${job.id}/${filename}`;
      if (!job.outputRefs?.includes(key)) {
        return reply.status(404).send({ error: "Result not found", code: "NOT_FOUND" });
      }

      const now = new Date();
      const maxAgeMs = await getMaxAgeMs();
      const retentionDeadline = jobRetentionDeadline(job, maxAgeMs);
      const expiresAt = shareExpiresAt(now, expiresIn as ShareTtl, retentionDeadline);
      if (!expiresAt) {
        return reply.status(404).send({ error: "Result not found", code: "NOT_FOUND" });
      }

      const token = createShareToken();
      const id = randomUUID();
      const passwordHash = password ? await hashSharePassword(password) : null;

      await db.insert(schema.resultShares).values({
        id,
        tokenHash: hashShareToken(token),
        userId: user.id,
        jobId: job.id,
        filename,
        passwordHash,
        expiresAt,
      });

      await auditFromRequest(request)("RESULT_SHARE_CREATED", {
        userId: user.id,
        username: user.username,
        targetId: id,
        jobId: job.id,
        filename,
        expiresAt: expiresAt.toISOString(),
        passwordProtected: passwordHash !== null,
      });

      const requestedExpiry = now.getTime() + SHARE_TTL_MS[expiresIn as ShareTtl];
      return reply.status(201).send({
        id,
        token,
        path: `/s/${token}`,
        expiresAt,
        passwordProtected: passwordHash !== null,
        clamped: expiresAt.getTime() < requestedExpiry,
      });
    },
  );

  // Owner revokes their own link. Revoking a link that is already gone still
  // answers 404, and a foreign link is indistinguishable from a missing one.
  app.delete(
    "/api/v1/result-shares/:id",
    async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const [revoked] = await db
        .update(schema.resultShares)
        .set({
          revokedAt: new Date(),
          accessTokenHash: null,
          accessExpiresAt: null,
        })
        .where(
          and(
            eq(schema.resultShares.id, request.params.id),
            eq(schema.resultShares.userId, user.id),
          ),
        )
        .returning({ id: schema.resultShares.id, jobId: schema.resultShares.jobId });

      if (!revoked) {
        return reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
      }

      await auditFromRequest(request)("RESULT_SHARE_REVOKED", {
        userId: user.id,
        username: user.username,
        targetId: revoked.id,
        jobId: revoked.jobId,
      });

      return reply.send({ ok: true, id: revoked.id });
    },
  );

  // Public metadata. A password-protected link answers only that it needs a
  // password and when it expires; the filename, size, and type stay hidden
  // until the password has been checked.
  app.get(
    "/api/v1/shares/:token",
    async (request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
      setShareResponseHeaders(reply);
      const now = new Date();
      const resolved = await resolveActiveShare(request.params.token, now);
      if (!resolved) {
        return reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
      }

      if (!shareAccessGranted(request, resolved.share, now)) {
        return reply.send({
          requiresPassword: true,
          expiresAt: resolved.share.expiresAt,
        });
      }

      const size = await shareObjectSize(resolved.key);
      if (size === null) {
        return reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
      }

      const contentType = getContentType(
        extname(resolved.share.filename).toLowerCase().replace(/^\./, ""),
      );
      return reply.send({
        requiresPassword: false,
        filename: resolved.share.filename,
        size,
        contentType,
        previewable: PREVIEWABLE_TYPES.has(contentType.split(";")[0]),
        expiresAt: resolved.share.expiresAt,
        contentUrl: `/api/v1/shares/${request.params.token}/content`,
        downloadUrl: `/api/v1/shares/${request.params.token}/download`,
      });
    },
  );

  // Password check. Success stores only the grant's digest and sets an
  // HttpOnly cookie scoped to this one token's API path.
  app.post(
    "/api/v1/shares/:token/unlock",
    { bodyLimit: UNLOCK_BODY_LIMIT },
    async (request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
      setShareResponseHeaders(reply);
      const parsed = unlockSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid password",
          code: "VALIDATION_ERROR",
          details: formatZodErrors(parsed.error.issues),
        });
      }

      const now = new Date();
      const resolved = await resolveActiveShare(request.params.token, now);
      if (!resolved) {
        return reply.status(404).send({ error: "Share not found", code: "NOT_FOUND" });
      }
      const { share } = resolved;
      if (!share.passwordHash) return reply.send({ ok: true });

      if (share.lockedUntil && share.lockedUntil.getTime() > now.getTime()) {
        const retryAfter = Math.ceil((share.lockedUntil.getTime() - now.getTime()) / 1000);
        return reply
          .header("Retry-After", String(retryAfter))
          .status(429)
          .send({ error: "Too many attempts", code: "RATE_LIMITED" });
      }

      if (!(await verifySharePassword(parsed.data.password, share.passwordHash))) {
        const [updated] = await db
          .update(schema.resultShares)
          .set({
            failedAttempts: sql`CASE WHEN ${schema.resultShares.failedAttempts} + 1 >= ${SHARE_MAX_PASSWORD_ATTEMPTS} THEN 0 ELSE ${schema.resultShares.failedAttempts} + 1 END`,
            lockedUntil: sql`CASE WHEN ${schema.resultShares.failedAttempts} + 1 >= ${SHARE_MAX_PASSWORD_ATTEMPTS} THEN now() + (${SHARE_LOCKOUT_MS} * interval '1 millisecond') ELSE ${schema.resultShares.lockedUntil} END`,
          })
          .where(eq(schema.resultShares.id, share.id))
          .returning({ lockedUntil: schema.resultShares.lockedUntil });

        if (updated?.lockedUntil && updated.lockedUntil.getTime() > now.getTime()) {
          return reply
            .header(
              "Retry-After",
              String(Math.ceil((updated.lockedUntil.getTime() - now.getTime()) / 1000)),
            )
            .status(429)
            .send({ error: "Too many attempts", code: "RATE_LIMITED" });
        }
        return reply.status(401).send({
          error: "Wrong password",
          code: "INVALID_PASSWORD",
        });
      }

      const accessToken = createShareToken();
      const accessExpiresAt = new Date(
        Math.min(now.getTime() + SHARE_ACCESS_TTL_MS, share.expiresAt.getTime()),
      );
      await db
        .update(schema.resultShares)
        .set({
          accessTokenHash: hashShareToken(accessToken),
          accessExpiresAt,
          failedAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(schema.resultShares.id, share.id));

      setShareCookie(request, reply, share.id, accessToken, accessExpiresAt);
      return reply.send({ ok: true });
    },
  );

  // Inline bytes for the preview page. Only raster image content types render
  // inline; everything else is forced to an attachment.
  app.get(
    "/api/v1/shares/:token/content",
    async (request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
      return streamShareObject(request, reply, "inline");
    },
  );

  // The download button's target.
  app.get(
    "/api/v1/shares/:token/download",
    async (request: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply) => {
      return streamShareObject(request, reply, "attachment");
    },
  );
}
