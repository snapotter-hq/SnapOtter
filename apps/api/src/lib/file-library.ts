import { env } from "../config.js";
import { isAuthOptional } from "./env.js";

/**
 * Whether the shared file library is available. A no-login instance runs every
 * visitor as the same synthetic user, so a library there would show one
 * visitor's files to the next. An optional-auth instance is the same while
 * nobody has signed in. Only the admin anonymous role keeps it, which is how
 * every existing AUTH_ENABLED=false install behaves (#778, #132).
 *
 * This is separate from the file permissions on purpose: staging tool input
 * (`/api/v1/upload`) needs `files:own`, so the restricted role in the issue
 * example still has it. The library is a second surface on top of that grant.
 */
export function isFileLibraryEnabled(): boolean {
  // `!== false` rather than `!env.AUTH_ENABLED`: the parsed env always carries a
  // boolean, and a partial test mock without the key must not look like a
  // no-login instance.
  const anonymousIsShared = env.AUTH_ENABLED === false || isAuthOptional(env);
  return !anonymousIsShared || env.ANONYMOUS_ROLE === "admin";
}

export const FILE_LIBRARY_DISABLED_CODE = "FILE_LIBRARY_DISABLED";
