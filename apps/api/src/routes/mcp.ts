import { TOOL_BUNDLE_MAP } from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest, InjectOptions } from "fastify";
import { db, schema } from "../db/index.js";
import { batchAliasTarget } from "../jobs/batch-alias.js";
import { stripInternalPaths } from "../lib/errors.js";
import { isFeatureInstalled, isToolInstalled } from "../lib/feature-status.js";
import { safeIsRemoteAiConfigured, safeRefreshRemoteAiCapabilities } from "../lib/remote-ai.js";
import {
  type JobSettlement,
  type McpApiResponse,
  type McpApiTransport,
  McpToolCallError,
} from "../mcp/backend.js";
import { createMcpServer } from "../mcp/server.js";
import { type AuthUser, requireAuth } from "../plugins/auth.js";
import { canReadJob } from "./progress.js";

/**
 * Bounded JSON-RPC payload ceiling for the Streamable HTTP MCP endpoint.
 * Inputs arrive via `fileId` or `url`, never raw multi-hundred-MB binary in
 * JSON, while text-only tool settings (such as `convert-case` or `html`) fit
 * comfortably inside 8 MiB.
 */
export const MCP_HTTP_BODY_LIMIT_BYTES = 8 * 1024 * 1024;

const DB_POLL_INITIAL_MS = 50;
const DB_POLL_MAX_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function readJobRow(id: string) {
  const [row] = await db
    .select({
      userId: schema.jobs.userId,
      type: schema.jobs.type,
      settings: schema.jobs.settings,
      status: schema.jobs.status,
      progress: schema.jobs.progress,
      error: schema.jobs.error,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, id));
  return row;
}

async function waitForJobInProcess(
  user: AuthUser,
  jobId: string,
  timeoutMs: number,
): Promise<JobSettlement> {
  const deadline = Date.now() + timeoutMs;
  let delay = DB_POLL_INITIAL_MS;

  for (;;) {
    let job = await readJobRow(jobId);
    const aliasTarget = job ? batchAliasTarget(job) : null;
    if (aliasTarget && aliasTarget !== jobId) {
      job = await readJobRow(aliasTarget);
    }

    if (!job || !(await canReadJob(job, user))) {
      throw new McpToolCallError("Job not found", {
        code: "NOT_FOUND",
        status: 404,
      });
    }

    if (job.status === "completed") {
      const progress = (job.progress ?? {}) as { result?: Record<string, unknown> };
      return {
        jobId,
        status: "completed",
        result: progress.result ?? {},
      };
    }

    if (job.status === "failed" || job.status === "canceled") {
      const rawMessage =
        job.error && typeof job.error.message === "string" && job.error.message.length > 0
          ? stripInternalPaths(job.error.message)
          : `Job ${jobId} ${job.status}`;
      throw new McpToolCallError(rawMessage, {
        code: job.error?.code ?? (job.status === "canceled" ? "CANCELED" : "UNPROCESSABLE_ENTITY"),
        details: { jobId, status: job.status },
      });
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new McpToolCallError(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for job ${jobId} to finish`,
        {
          code: "PROCESSING_TIMEOUT",
          status: 422,
          details: { jobId, status: job.status },
        },
      );
    }

    await sleep(Math.min(delay, remaining));
    delay = Math.min(delay * 2, DB_POLL_MAX_MS);
  }
}

function createFastifyInjectTransport(
  app: FastifyInstance,
  outerRequest: FastifyRequest,
  user: AuthUser,
): McpApiTransport {
  return {
    mode: "http",
    async request({ method, path, headers: innerHeaders, body }) {
      const headers: Record<string, string> = {};
      if (typeof outerRequest.headers.authorization === "string") {
        headers.authorization = outerRequest.headers.authorization;
      }
      if (typeof outerRequest.headers.cookie === "string") {
        headers.cookie = outerRequest.headers.cookie;
      }
      if (innerHeaders) {
        for (const [key, value] of Object.entries(innerHeaders)) {
          headers[key.toLowerCase()] = value;
        }
      }

      const injected = await app.inject({
        method: method as InjectOptions["method"],
        url: path,
        headers,
        payload: body,
        remoteAddress: outerRequest.ip,
      });

      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(injected.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) responseHeaders.append(key, String(item));
        } else {
          responseHeaders.set(key, String(value));
        }
      }

      const response: McpApiResponse = {
        status: injected.statusCode,
        headers: responseHeaders,
        body: injected.rawPayload,
      };
      return response;
    },
    waitForJob: (jobId, timeoutMs) => waitForJobInProcess(user, jobId, timeoutMs),
    isBundleInstalled: (bundleId, toolId) =>
      TOOL_BUNDLE_MAP[toolId] ? isToolInstalled(toolId) : isFeatureInstalled(bundleId),
  };
}

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/v1/mcp",
    {
      bodyLimit: MCP_HTTP_BODY_LIMIT_BYTES,
      preParsing: async (request, reply) => {
        if (!requireAuth(request, reply)) return reply;
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      // Bundle availability is read from the cached worker capabilities.
      if (safeIsRemoteAiConfigured()) await safeRefreshRemoteAiCapabilities();
      const transport = createFastifyInjectTransport(app, request, user);
      const server = createMcpServer(transport);
      const response = await server.handlePayload(request.body);

      if (response === null) {
        return reply.status(202).send();
      }
      return reply.status(200).type("application/json; charset=utf-8").send(response);
    },
  );

  // Stateless Streamable HTTP (MCP 2025-03-26) returns 405 when standalone GET
  // SSE streams or DELETE session teardown are not offered at the endpoint.
  const methodNotAllowed = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = requireAuth(request, reply);
    if (!user) return reply;
    return reply.header("Allow", "POST").status(405).send({
      error: "Method not allowed. Send JSON-RPC 2.0 requests via POST /api/v1/mcp.",
    });
  };

  app.get("/api/v1/mcp", methodNotAllowed);
  app.delete(
    "/api/v1/mcp",
    {
      bodyLimit: 1024,
      preParsing: async (request, reply) => {
        if (!requireAuth(request, reply)) return reply;
      },
    },
    methodNotAllowed,
  );
}
