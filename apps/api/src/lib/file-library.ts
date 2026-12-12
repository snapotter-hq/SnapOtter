import { env } from "../config.js";

/**
 * Whether the shared file library is available. A no-login instance runs every
 * visitor as the same synthetic user, so a library there would show one
 * visitor's files to the next. Only the admin anonymous role keeps it, which is
 * how every existing AUTH_ENABLED=false install behaves (#778).
 *
 * This is separate from the file permissions on purpose: staging tool input
 * (`/api/v1/upload`) needs `files:own`, so the restricted role in the issue
 * example still has it. The library is a second surface on top of that grant.
 */
export function isFileLibraryEnabled(): boolean {
  return env.AUTH_ENABLED || env.ANONYMOUS_ROLE === "admin";
}

export const FILE_LIBRARY_DISABLED_CODE = "FILE_LIBRARY_DISABLED";
