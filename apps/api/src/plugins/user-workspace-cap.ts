/**
 * Per-user share of temporary storage (MAX_WORKSPACE_PER_USER_GB, 0 = off).
 *
 * MAX_WORKSPACE_SIZE_GB caps the whole instance, so on a shared one a single
 * user can fill it, and everyone else is refused until files expire. This
 * refuses only the user who holds too much.
 *
 * Runs after auth, before the body is read. A job already running always gets
 * to store its result, so usage can end up above the cap.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { env } from "../config.js";
import { db, schema } from "../db/index.js";
import { owningJobIds } from "../jobs/system-jobs.js";
import { computeWorkspaceUsedBytes, isS3Enabled } from "../lib/object-storage.js";
import { getAuthUser } from "./auth.js";

const STORING_ROUTES = new Set([
  "/api/v1/upload",
  "/api/v1/fetch-urls",
  "/api/v1/pipeline/execute",
  "/api/v1/pipeline/batch",
]);

/** Whether a matched route can write to uploads/ or outputs/. */
export function storesTemporaryFiles(method: string, routeUrl: string | undefined): boolean {
  if (method !== "POST" || !routeUrl) return false;
  return routeUrl.startsWith("/api/v1/tools/") || STORING_ROUTES.has(routeUrl);
}

/** Bytes under uploads/ and outputs/ that belong to a user's jobs. */
export async function userWorkspaceBytes(userId: string): Promise<number> {
  const rows = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.userId, userId), isNull(schema.jobs.purgedAt)));
  const jobIds = new Set(rows.map((row) => row.id));
  if (jobIds.size === 0) return 0;
  return computeWorkspaceUsedBytes(env.WORKSPACE_PATH, (dir) =>
    owningJobIds(dir).some((id) => jobIds.has(id)),
  );
}

function declaredBytes(request: FastifyRequest): number {
  const length = Number(request.headers["content-length"]);
  return Number.isFinite(length) && length > 0 ? length : 0;
}

export async function registerUserWorkspaceCap(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    const capGb = env.MAX_WORKSPACE_PER_USER_GB;
    if (capGb <= 0 || isS3Enabled()) return;
    if (!storesTemporaryFiles(request.method, request.routeOptions.url)) return;
    const user = getAuthUser(request);
    if (!user) return;

    const used = await userWorkspaceBytes(user.id);
    if (used + declaredBytes(request) <= capGb * 1024 ** 3) return;

    // Not a 413: the web app reports every 413 as one file being too large.
    return reply.status(429).send({
      error: `You've reached your ${capGb} GB limit for temporary files. Older files are removed automatically, so try again later or send less at once.`,
      code: "user-workspace-cap",
    });
  });
}
