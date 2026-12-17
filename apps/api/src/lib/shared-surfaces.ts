import { env } from "../config.js";

/**
 * True on an AUTH_ENABLED=false instance whose anonymous role is not admin.
 * Every visitor is then the same synthetic user with no accountable owner, so
 * per-user surfaces that cannot be scoped must be withheld instead of exposing
 * one visitor's rows to the next (#778, #6115).
 *
 * Auth-enabled instances are untouched, including the optional-auth mode: the
 * no-login restriction is the one decided in #6115. Partial test mocks without
 * AUTH_ENABLED must not look like a no-login instance, matching file-library.
 */
export function isRestrictedNoLoginInstance(): boolean {
  return env.AUTH_ENABLED === false && env.ANONYMOUS_ROLE !== "admin";
}

export const PIPELINES_DISABLED_CODE = "PIPELINES_DISABLED";
export const API_KEYS_DISABLED_CODE = "API_KEYS_DISABLED";
export const JOB_CONTROL_DISABLED_CODE = "JOB_CONTROL_DISABLED";
