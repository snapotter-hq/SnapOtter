// Paths where AuthGuard (routes.tsx) renders its children without applying
// auth checks. Anything mounted globally inside AuthGuard's children (e.g.
// UsageSurveyOverlay) must treat these routes as ineligible for logic that
// assumes normal auth state, since sessions here may be mid-login,
// mid-password-change, or otherwise restricted.
export const AUTH_GUARD_UNGATED_PATHS = new Set(["/login", "/change-password", "/privacy"]);

/**
 * A shared result link is opened by someone with no account, so it must render
 * before the auth guard. The token is the credential and the page itself asks
 * the API whether it is still valid.
 */
export function isAuthGuardUngatedPath(pathname: string): boolean {
  return AUTH_GUARD_UNGATED_PATHS.has(pathname) || pathname.startsWith("/s/");
}
