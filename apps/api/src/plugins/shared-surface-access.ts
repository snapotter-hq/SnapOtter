import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { verifyJobStreamToken } from "../lib/job-stream-token.js";
import {
  API_KEYS_DISABLED_CODE,
  isRestrictedAnonymousUser,
  JOB_CONTROL_DISABLED_CODE,
  PIPELINES_DISABLED_CODE,
  TOOL_PRESETS_DISABLED_CODE,
} from "../lib/shared-surfaces.js";
import { getAuthUser } from "./auth.js";

export type RestrictedSurface = {
  code: string;
  error: string;
};

const PIPELINES_DISABLED: RestrictedSurface = {
  code: PIPELINES_DISABLED_CODE,
  error: "Saved pipelines are disabled on this instance",
};

const API_KEYS_DISABLED: RestrictedSurface = {
  code: API_KEYS_DISABLED_CODE,
  error: "API keys are disabled on this instance",
};

const JOB_CONTROL_DISABLED: RestrictedSurface = {
  code: JOB_CONTROL_DISABLED_CODE,
  error: "Job history and cancellation are disabled on this instance",
};

const TOOL_PRESETS_DISABLED: RestrictedSurface = {
  code: TOOL_PRESETS_DISABLED_CODE,
  error: "Tool presets are disabled on this instance",
};

// Explicit route patterns rather than a path prefix: /pipeline/execute and
// /pipeline/batch are ad-hoc tool chains and keep working, while every
// stored-pipeline surface is withheld (#6115). Schedules follow saved
// pipelines because a schedule edits and runs one of those rows.
const PIPELINE_ROUTES = new Set([
  "POST /api/v1/pipeline/save",
  "GET /api/v1/pipeline/list",
  "GET /api/v1/pipeline/:id",
  "PUT /api/v1/pipeline/:id",
  "DELETE /api/v1/pipeline/:id",
  "GET /api/v1/schedules",
  "POST /api/v1/schedules",
  "PATCH /api/v1/schedules/:id",
  "DELETE /api/v1/schedules/:id",
  "POST /api/v1/schedules/:id/run",
]);

const JOB_ROUTES = new Set([
  "GET /api/v1/jobs",
  "GET /api/v1/jobs/:jobId",
  "POST /api/v1/jobs/:jobId/cancel",
  "GET /api/v1/jobs/:jobId/restore",
  "GET /api/v1/jobs/:jobId/inputs/:index",
  "GET /api/v1/jobs/:jobId/progress",
]);

const JOB_PROGRESS_ROUTE = "/api/v1/jobs/:jobId/progress";

const TOOL_PRESET_ROUTES = new Set([
  "GET /api/v1/tool-presets",
  "POST /api/v1/tool-presets",
  "PATCH /api/v1/tool-presets/:id",
  "DELETE /api/v1/tool-presets/:id",
]);

function methodOf(method: string): string {
  // Fastify exposes HEAD routes for GET handlers; they answer the same data.
  return method === "HEAD" ? "GET" : method.toUpperCase();
}

/**
 * Which restricted shared surface a matched route belongs to, or null.
 *
 * Reads the route pattern Fastify registered (`request.routeOptions.url`) and
 * the decoded params, never the raw URL: find-my-way decodes before matching,
 * so a second independent parse can disagree with the router (#645).
 */
export function restrictedSurfaceForRoute(
  method: string,
  routeUrl: string | undefined,
  params?: Record<string, unknown>,
): RestrictedSurface | null {
  if (!routeUrl) return null;
  const verb = methodOf(method);
  const key = `${verb} ${routeUrl}`;

  if (PIPELINE_ROUTES.has(key)) {
    if (routeUrl.includes(":id") && typeof params?.id !== "string") return null;
    return PIPELINES_DISABLED;
  }
  if (
    routeUrl === "/api/v1/api-keys" ||
    (routeUrl.startsWith("/api/v1/api-keys/") && typeof params?.id === "string")
  ) {
    if (!["GET", "POST", "DELETE"].includes(verb)) return null;
    return API_KEYS_DISABLED;
  }
  if (JOB_ROUTES.has(key)) {
    if (routeUrl === "/api/v1/jobs") return JOB_CONTROL_DISABLED;
    if (typeof params?.jobId !== "string") return null;
    if (routeUrl.includes(":index") && typeof params?.index !== "string") return null;
    return JOB_CONTROL_DISABLED;
  }
  if (TOOL_PRESET_ROUTES.has(key)) {
    if (routeUrl.includes(":id") && typeof params?.id !== "string") return null;
    return TOOL_PRESETS_DISABLED;
  }
  return null;
}

export function sendRestrictedSurface(
  reply: FastifyReply,
  surface: RestrictedSurface,
): FastifyReply {
  return reply.status(403).send({ error: surface.error, code: surface.code });
}

/**
 * Refuse the shared-owner surfaces for a restricted anonymous request before
 * body parsing or any handler or resource lookup runs. Registered after auth so
 * it sees the resolved user and the matched route, and as a preParsing hook so
 * it runs ahead of route-level preParsing auth checks such as job cancel
 * (#4632). Before routes, so every stored-pipeline, API-key, schedule,
 * job-history/control, and tool-preset endpoint is covered without each handler
 * opting in (#6115, #6416, #6468).
 */
export async function sharedSurfaceAccessMiddleware(app: FastifyInstance): Promise<void> {
  app.addHook("preParsing", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isRestrictedAnonymousUser(getAuthUser(request))) return;
    const surface = restrictedSurfaceForRoute(
      request.method,
      request.routeOptions?.url,
      request.params as Record<string, unknown> | undefined,
    );
    if (!surface) return;
    // Only the creator of a job receives its signed progress URL on a
    // restricted no-login instance (#6417); a bare job UUID is shared.
    if (
      surface.code === JOB_CONTROL_DISABLED_CODE &&
      request.routeOptions?.url === JOB_PROGRESS_ROUTE &&
      verifyJobStreamToken(
        (request.params as { jobId?: unknown } | undefined)?.jobId,
        (request.query as { token?: unknown } | undefined)?.token,
      )
    ) {
      return;
    }
    return sendRestrictedSurface(reply, surface);
  });
}
