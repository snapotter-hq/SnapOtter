import { env } from "../config.js";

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
  // Read AUTH_MODE here rather than importing isAuthOptional: worker tests
  // partial-mock lib/env.js, and a missing export would break the library check
  // in a module graph that never loads the auth plugin.
  const anonymousIsShared =
    env.AUTH_ENABLED === false || (env.AUTH_ENABLED && env.AUTH_MODE === "optional");
  return !anonymousIsShared || env.ANONYMOUS_ROLE === "admin";
}

export const FILE_LIBRARY_DISABLED_CODE = "FILE_LIBRARY_DISABLED";
