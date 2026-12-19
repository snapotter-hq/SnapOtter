import { env } from "../config.js";
import { isAnonymousRoleShared, isAnonymousUserId } from "./anonymous-user.js";
import { isRestrictedAnonymousUser, type SurfaceIdentity } from "./shared-surfaces.js";

/**
 * Whether the shared file library is available to this request. A signed-in
 * session keeps the library on an optional-auth instance even when the
 * anonymous role is restricted (#6469); only the restricted anonymous visitor
 * has it withheld, so one visitor's files can never show to the next.
 *
 * The library stays separate from file permissions on purpose: staging tool
 * input (`/api/v1/upload`) needs `files:own`, so the restricted role in the
 * issue example still has it. The library is a second surface on top of that
 * grant.
 */
export function isFileLibraryEnabledFor(user: SurfaceIdentity | null | undefined): boolean {
  return !isRestrictedAnonymousUser(user);
}

/**
 * Instance-level check for a background path with no actor identity. Workers
 * and postprocess auto-save must use `isFileLibraryEnabledForJobUser(userId)`
 * so a signed-in job on an optional-auth instance keeps its library; request
 * routes must use `isFileLibraryEnabledFor(user)` for the same reason.
 *
 * A no-login instance runs every visitor as the same synthetic user, so a
 * library there would show one visitor's files to the next. An optional-auth
 * instance is the same while nobody has signed in. Only the admin anonymous
 * role keeps it, which is how every existing AUTH_ENABLED=false install
 * behaves (#778, #132).
 */
export function isFileLibraryEnabled(): boolean {
  // `!== false` rather than `!env.AUTH_ENABLED`: the parsed env always carries a
  // boolean, and a partial test mock without the key must not look like a
  // no-login instance.
  // Read AUTH_MODE in the shared helper rather than importing isAuthOptional:
  // worker tests partial-mock lib/env.js, and a missing export would break the
  // library check in a module graph that never loads the auth plugin.
  return !isAnonymousRoleShared() || env.ANONYMOUS_ROLE === "admin";
}

/**
 * Whether a queued job may write to the file library. Job data carries the
 * actor as `userId`: the synthetic anonymous user id (or no owner) is the
 * shared visitor, while any real account id only exists when someone signed in
 * on an optional-auth or required-auth instance (#6492).
 *
 * Auth-off keeps the instance gate even for a historical real user id: nobody
 * can sign in there, so the library stays off for a restricted anonymous role
 * (#778, #132).
 */
export function isFileLibraryEnabledForJobUser(userId: string | null | undefined): boolean {
  if (env.AUTH_ENABLED === false) return isFileLibraryEnabled();
  if (userId && !isAnonymousUserId(userId)) return true;
  return isFileLibraryEnabled();
}

export const FILE_LIBRARY_DISABLED_CODE = "FILE_LIBRARY_DISABLED";
