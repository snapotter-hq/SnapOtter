import { env } from "../config.js";
import { ANONYMOUS_USER_ID } from "./anonymous-user.js";
import { isAuthOptional } from "./env.js";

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
 * Public routes in optional mode leave `request.user` unset for a visitor with
 * no session, so an absent user there is still the anonymous visitor.
 */
export function isRestrictedAnonymousUser(user: SurfaceIdentity | null | undefined): boolean {
  if (user) return user.id === ANONYMOUS_USER_ID && user.role !== "admin";
  return isAuthOptional(env) && env.ANONYMOUS_ROLE !== "admin";
}

export const PIPELINES_DISABLED_CODE = "PIPELINES_DISABLED";
export const API_KEYS_DISABLED_CODE = "API_KEYS_DISABLED";
export const JOB_CONTROL_DISABLED_CODE = "JOB_CONTROL_DISABLED";
