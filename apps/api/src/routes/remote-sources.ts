import { extname } from "node:path";
import { mimeForExt } from "@snapotter/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { enterpriseRequired, isEnterpriseFeatureEnabled } from "../lib/enterprise-feature.js";
import { formatZodErrors } from "../lib/errors.js";
import { sanitizeFilename } from "../lib/filename.js";
import { isS3MissingShape } from "../lib/object-storage.js";
import {
  browseWebDavSource,
  createByteLimitStream,
  getS3SourceBrowser,
  normalizeRemoteBrowsePath,
  normalizeRemoteFilePath,
  openWebDavDownload,
  type RemoteBrowseResult,
  type RemoteDownloadStream,
  RemoteSourceError,
  type RemoteSourceId,
  type RemoteSourceSummary,
} from "../lib/remote-sources.js";
import { requirePermission } from "../permissions.js";

const VALID_MIME_TOKEN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

const browseQuerySchema = z.object({
  path: z.string().optional().default(""),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  cursor: z.string().max(1024).optional(),
});

const downloadQuerySchema = z.object({
  path: z.string().min(1, "A remote file path is required"),
});

function parseSourceId(raw: string): RemoteSourceId | null {
  if (raw === "webdav" || raw === "s3") return raw;
  return null;
}

function sendRemoteError(
  request: FastifyRequest,
  reply: FastifyReply,
  err: unknown,
  notFoundMessage: string,
  notFoundCode: string,
) {
  if (err instanceof RemoteSourceError) {
    if (err.statusCode === 413) {
      return reply.status(413).send({
        error: err.message,
        code: "PAYLOAD_TOO_LARGE",
        details: {
          maxUploadSizeMb: env.MAX_UPLOAD_SIZE_MB,
          ...err.details,
        },
      });
    }
    return reply.status(err.statusCode).send({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  if (status === 413) {
    return reply.status(413).send({
      error: "Remote file exceeds the maximum allowed upload size",
      code: "PAYLOAD_TOO_LARGE",
      details: { maxUploadSizeMb: env.MAX_UPLOAD_SIZE_MB },
    });
  }

  if (isS3MissingShape(err)) {
    return reply.status(404).send({
      error: notFoundMessage,
      code: notFoundCode,
    });
  }

  request.log.warn({ err }, "remote source upstream request failed");
  return reply.status(502).send({
    error: "Remote storage request failed",
    code: "REMOTE_UPSTREAM_ERROR",
  });
}

async function ensureSourceAvailable(
  sourceId: RemoteSourceId,
  reply: FastifyReply,
): Promise<boolean> {
  if (sourceId === "s3") {
    if (!(await isEnterpriseFeatureEnabled("s3_storage"))) {
      reply
        .status(403)
        .send(
          enterpriseRequired(
            "Browsing an S3 remote source requires an enterprise license with the s3_storage feature",
          ),
        );
      return false;
    }
    if (!env.S3_SOURCE_BUCKET) {
      reply.status(404).send({
        error: "Remote source is not configured",
        code: "REMOTE_NOT_FOUND",
      });
      return false;
    }
    return true;
  }

  if (!env.WEBDAV_SOURCE_URL) {
    reply.status(404).send({
      error: "Remote source is not configured",
      code: "REMOTE_NOT_FOUND",
    });
    return false;
  }
  return true;
}

export async function registerRemoteSourcesRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/v1/remote-sources",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const user = await requirePermission("tools:use")(request, reply);
      if (!user) return reply;

      const sources: RemoteSourceSummary[] = [];
      if (env.WEBDAV_SOURCE_URL) {
        sources.push({
          id: "webdav",
          type: "webdav",
          name: env.WEBDAV_SOURCE_NAME,
        });
      }
      if (env.S3_SOURCE_BUCKET && (await isEnterpriseFeatureEnabled("s3_storage"))) {
        sources.push({
          id: "s3",
          type: "s3",
          name: env.S3_SOURCE_NAME,
        });
      }

      return reply.send({ sources });
    },
  );

  app.get(
    "/api/v1/remote-sources/:sourceId/browse",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (
      request: FastifyRequest<{
        Params: { sourceId: string };
        Querystring: { path?: string; limit?: string; cursor?: string };
      }>,
      reply: FastifyReply,
    ) => {
      const user = await requirePermission("tools:use")(request, reply);
      if (!user) return reply;

      const sourceId = parseSourceId(request.params.sourceId);
      if (!sourceId) {
        return reply.status(404).send({
          error: "Remote source not found",
          code: "REMOTE_NOT_FOUND",
        });
      }

      if (!(await ensureSourceAvailable(sourceId, reply))) {
        return reply;
      }

      const parsed = browseQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query parameters",
          code: "VALIDATION_ERROR",
          details: formatZodErrors(parsed.error.issues),
        });
      }

      try {
        const subPath = normalizeRemoteBrowsePath(parsed.data.path);
        let listing: RemoteBrowseResult;
        if (sourceId === "webdav") {
          listing = await browseWebDavSource(
            {
              baseUrl: env.WEBDAV_SOURCE_URL,
              username: env.WEBDAV_SOURCE_USERNAME,
              password: env.WEBDAV_SOURCE_PASSWORD,
            },
            subPath,
            { limit: parsed.data.limit, cursor: parsed.data.cursor },
          );
        } else {
          const browser = await getS3SourceBrowser(env);
          listing = await browser.browse(subPath, {
            limit: parsed.data.limit,
            cursor: parsed.data.cursor,
          });
        }

        return reply.send({
          sourceId,
          path: listing.path,
          entries: listing.entries,
          nextCursor: listing.nextCursor,
        });
      } catch (err) {
        return sendRemoteError(request, reply, err, "Remote folder not found", "REMOTE_NOT_FOUND");
      }
    },
  );

  app.get(
    "/api/v1/remote-sources/:sourceId/download",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (
      request: FastifyRequest<{
        Params: { sourceId: string };
        Querystring: { path?: string };
      }>,
      reply: FastifyReply,
    ) => {
      const user = await requirePermission("tools:use")(request, reply);
      if (!user) return reply;

      const sourceId = parseSourceId(request.params.sourceId);
      if (!sourceId) {
        return reply.status(404).send({
          error: "Remote source not found",
          code: "REMOTE_NOT_FOUND",
        });
      }

      if (!(await ensureSourceAvailable(sourceId, reply))) {
        return reply;
      }

      const parsed = downloadQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid query parameters",
          code: "INVALID_REMOTE_PATH",
          details: formatZodErrors(parsed.error.issues),
        });
      }

      const maxBytes =
        Number.isFinite(env.MAX_UPLOAD_SIZE_MB) && env.MAX_UPLOAD_SIZE_MB > 0
          ? env.MAX_UPLOAD_SIZE_MB * 1024 * 1024
          : 0;

      try {
        const { path: cleanFilePath, filename: rawFilename } = normalizeRemoteFilePath(
          parsed.data.path,
        );
        let download: RemoteDownloadStream;
        if (sourceId === "webdav") {
          download = await openWebDavDownload(
            {
              baseUrl: env.WEBDAV_SOURCE_URL,
              username: env.WEBDAV_SOURCE_USERNAME,
              password: env.WEBDAV_SOURCE_PASSWORD,
            },
            cleanFilePath,
            { maxBytes },
          );
        } else {
          const browser = await getS3SourceBrowser(env);
          const s3Download = await browser.openDownload(cleanFilePath, { maxBytes });
          download = {
            ...s3Download,
            stream:
              maxBytes > 0 ? createByteLimitStream(s3Download.stream, maxBytes) : s3Download.stream,
          };
        }

        const safeName = sanitizeFilename(rawFilename);
        const byExt = mimeForExt(extname(safeName));
        const resolvedMime =
          byExt !== "application/octet-stream"
            ? byExt
            : download.contentType && VALID_MIME_TOKEN.test(download.contentType)
              ? download.contentType
              : "application/octet-stream";

        reply.raw.once("close", () => {
          if (!download.stream.destroyed) {
            download.stream.destroy();
          }
        });

        const encodedName = encodeURIComponent(safeName);
        return reply
          .header("Content-Type", resolvedMime)
          .header(
            "Content-Disposition",
            `attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`,
          )
          .header("X-Content-Type-Options", "nosniff")
          .header("Cache-Control", "private, no-store")
          .send(download.stream);
      } catch (err) {
        return sendRemoteError(request, reply, err, "Remote file not found", "REMOTE_NOT_FOUND");
      }
    },
  );
}
