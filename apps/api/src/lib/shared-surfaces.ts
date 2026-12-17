import { env } from "../config.js";
import { ANONYMOUS_USER_ID, isAnonymousRoleShared } from "./anonymous-user.js";

export interface SurfaceIdentity {
  id: string;
  role: string;
}

/**
 * True when the request runs as the synthetic anonymous user with a restricted
 * role: auth is off, or auth is optional and nobody signed in (#778, #132,
 * #6115, #6416). The admin anonymous role keeps the historical shared behavior,
 * and a signed-in session on the same optional-auth instance is untouched.
 *
 * A public route can leave `request.user` unset: in optional mode there is no
 * session, and in auth-off mode the hook may not have attached the synthetic
 * user yet. Both still mean the anonymous visitor.
 *
 * Reads AUTH_MODE through the shared helper rather than lib/env.js: worker
 * tests partial-mock lib/env.js, and a missing export would break callers
 * such as file-library in a module graph that never loads the auth plugin.
 */
export function isRestrictedAnonymousUser(user: SurfaceIdentity | null | undefined): boolean {
  if (user) return user.id === ANONYMOUS_USER_ID && user.role !== "admin";
  return isAnonymousRoleShared() && env.ANONYMOUS_ROLE !== "admin";
}

export const PIPELINES_DISABLED_CODE = "PIPELINES_DISABLED";
export const API_KEYS_DISABLED_CODE = "API_KEYS_DISABLED";
export const JOB_CONTROL_DISABLED_CODE = "JOB_CONTROL_DISABLED";
export const TOOL_PRESETS_DISABLED_CODE = "TOOL_PRESETS_DISABLED";
