import type { Permission } from "@snapotter/shared";
import { useEffect, useState } from "react";
import { clearToken, formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { setJobHistoryEnabled } from "@/lib/instance-capabilities";
import { useConnectionStore } from "@/stores/connection-store";

interface AuthState {
  loading: boolean;
  authEnabled: boolean;
  /** AUTH_ENABLED=optional: anonymous access plus a visible sign-in entry. */
  authOptional: boolean;
  /** AUTH_ENABLED mode, so the login page can auto-redirect on sso (#781). */
  authMode: "required" | "optional" | "disabled" | "sso";
  /** AUTH_ENABLED=sso: the time-limited local break-glass window is open. */
  breakGlassActive: boolean;
  isAuthenticated: boolean;
  /** Running as the synthetic anonymous user, not as a signed-in account. */
  isAnonymous: boolean;
  mustChangePassword: boolean;
  username: string | null;
  /** The signed-in account's id; null when auth is off or nobody is signed in. */
  userId: string | null;
  role: string | null;
  permissions: string[];
  /** False on a no-login instance whose anonymous role has no shared library. */
  libraryEnabled: boolean;
  /** False when a restricted no-login instance withholds saved pipelines (#6115). */
  pipelinesEnabled: boolean;
  /** False when a restricted no-login instance withholds API keys (#6115). */
  apiKeysEnabled: boolean;
  /** False when a restricted no-login instance withholds job history and control (#6115). */
  jobHistoryEnabled: boolean;
  /** False when a restricted no-login instance withholds tool presets (#6468). */
  toolPresetsEnabled: boolean;
  oidcEnabled: boolean;
  oidcProviderName: string | null;
  oidcLoginUrl: string | null;
  samlEnabled: boolean;
  samlProviderName: string | null;
  samlLoginUrl: string | null;
  ssoEnforced: boolean;
  /** The seeded admin still has the shipped admin / admin (#4817). */
  defaultCredentialsActive: boolean;
  loginMethod: string | null;
  hasLocalPassword: boolean;
  totpEnabled: boolean;
}

const ANON_ADMIN_PERMISSIONS: readonly Permission[] = [
  "tools:use",
  "files:own",
  "files:all",
  "apikeys:own",
  "apikeys:all",
  "pipelines:own",
  "pipelines:all",
  "settings:read",
  "settings:write",
  "users:manage",
  "teams:manage",
  "features:manage",
  "system:health",
  "audit:read",
  "compliance:manage",
  "webhooks:manage",
  "security:manage",
];

interface AuthConfig {
  authEnabled: boolean;
  /** AUTH_ENABLED=optional: the app stays open and offers a sign-in entry. */
  authOptional?: boolean;
  /** AUTH_ENABLED=sso: redirect the login page to the identity provider. */
  authMode?: "required" | "optional" | "disabled" | "sso";
  /** AUTH_ENABLED=sso: the time-limited local break-glass window is open. */
  breakGlassActive?: boolean;
  /** Role and permissions of the synthetic user when auth is off (#778). */
  anonymousRole?: string;
  anonymousPermissions?: string[];
  /** False when a restricted no-login role has no shared file library. */
  libraryEnabled?: boolean;
  /** False when a restricted no-login instance withholds saved pipelines. */
  pipelinesEnabled?: boolean;
  /** False when a restricted no-login instance withholds API keys. */
  apiKeysEnabled?: boolean;
  /** False when a restricted no-login instance withholds job history and control. */
  jobHistoryEnabled?: boolean;
  /** False when a restricted no-login instance withholds tool presets. */
  toolPresetsEnabled?: boolean;
  oidcEnabled?: boolean;
  oidcProviderName?: string | null;
  oidcLoginUrl?: string | null;
  samlEnabled?: boolean;
  samlProviderName?: string | null;
  samlLoginUrl?: string | null;
  ssoEnforced?: boolean;
  defaultCredentialsActive?: boolean;
}

// /api/v1/config/auth returns instance config (auth mode, OIDC/SAML setup, and
// whether SSO is enforced) that changes only when an admin edits settings or
// the server restarts. useAuth() runs in many components, so without sharing
// this the tool page fetches it once per consumer (6+ times on initial load).
// Share a single fetch; reset on failure so a transient error can be retried.
//
// A non-2xx answer is a failure too. Its JSON body (a rate limit's, an error
// handler's) has no `authEnabled`, which would read as "auth is off" and put
// the app in anonymous-admin mode for the life of the page (#2297).
/** First retry after a failed auth check, doubling up to the cap. */
const AUTH_RETRY_BASE_MS = 1_000;
const AUTH_RETRY_MAX_MS = 30_000;

let authConfigPromise: Promise<AuthConfig> | null = null;
function fetchAuthConfig(): Promise<AuthConfig> {
  if (!authConfigPromise) {
    // The shared-surface flags depend on the caller's identity, so this must
    // use the same bearer token the session check sends (#6416).
    authConfigPromise = fetch(appUrl("/api/v1/config/auth"), {
      headers: formatHeaders(),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`Auth config request failed with ${res.status}`);
        return res.json().then((config: AuthConfig) => {
          if (typeof config?.authEnabled !== "boolean") {
            throw new Error("Auth config response has no authEnabled flag");
          }
          return config;
        });
      })
      .catch((err) => {
        authConfigPromise = null;
        throw err;
      });
  }
  return authConfigPromise;
}

const authListeners = new Set<() => void>();

/**
 * Re-read the auth state after signing in or out in place. An optional-auth
 * visitor upgrades the existing page instead of reloading it, so an upload or
 * half-filled tool form survives the switch (#132).
 */
export function refreshAuth(): void {
  authConfigPromise = null;
  for (const listener of authListeners) listener();
}

export function useAuth() {
  const [state, setState] = useState<AuthState>({
    loading: true,
    authEnabled: false,
    authOptional: false,
    authMode: "required",
    breakGlassActive: false,
    isAuthenticated: false,
    isAnonymous: false,
    mustChangePassword: false,
    username: null,
    userId: null,
    role: null,
    permissions: [],
    libraryEnabled: true,
    pipelinesEnabled: true,
    apiKeysEnabled: true,
    jobHistoryEnabled: true,
    toolPresetsEnabled: true,
    oidcEnabled: false,
    oidcProviderName: null,
    oidcLoginUrl: null,
    samlEnabled: false,
    samlProviderName: null,
    samlLoginUrl: null,
    ssoEnforced: false,
    defaultCredentialsActive: false,
    loginMethod: null,
    hasLocalPassword: false,
    totpEnabled: false,
  });

  useEffect(() => {
    let cancelled = false;
    // Retry state for a failed auth check. The connection store's reconnect
    // re-check only fires when /health itself failed, so a failure that leaves
    // /health healthy (a rate limit shared with it, a proxy that answers one
    // path differently) would otherwise leave this hook loading for good.
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    async function checkAuth() {
      clearTimeout(retryTimer); // a reconnect re-check replaces a pending retry
      try {
        const config = await fetchAuthConfig();
        setJobHistoryEnabled(config.jobHistoryEnabled !== false);

        if (!config.authEnabled) {
          if (!cancelled)
            setState({
              loading: false,
              authEnabled: false,
              authOptional: false,
              authMode: "disabled",
              breakGlassActive: false,
              isAuthenticated: true,
              isAnonymous: true,
              mustChangePassword: false,
              username: null,
              userId: null,
              // The server sends the configured anonymous role and its real
              // permissions. Older responses without them keep the historical
              // admin behavior instead of leaving the UI with no permissions.
              role: config.anonymousRole ?? "admin",
              permissions: config.anonymousPermissions ?? [...ANON_ADMIN_PERMISSIONS],
              libraryEnabled: config.libraryEnabled !== false,
              pipelinesEnabled: config.pipelinesEnabled !== false,
              apiKeysEnabled: config.apiKeysEnabled !== false,
              jobHistoryEnabled: config.jobHistoryEnabled !== false,
              toolPresetsEnabled: config.toolPresetsEnabled !== false,
              oidcEnabled: false,
              oidcProviderName: null,
              oidcLoginUrl: null,
              samlEnabled: false,
              samlProviderName: null,
              samlLoginUrl: null,
              ssoEnforced: false,
              defaultCredentialsActive: false,
              loginMethod: null,
              hasLocalPassword: false,
              totpEnabled: false,
            });
          failures = 0;
          return;
        }

        // Always call /api/auth/session: OIDC users have a session cookie
        // (not a localStorage token), so we cannot skip based on token absence.
        const sessionRes = await fetch(appUrl("/api/auth/session"), {
          headers: formatHeaders(),
        });

        if (sessionRes.ok) {
          const session = await sessionRes.json();
          const mustChange = session.user?.mustChangePassword === true;
          if (!cancelled)
            setState({
              loading: false,
              authEnabled: true,
              authOptional: config.authOptional === true,
              authMode: config.authMode ?? "required",
              breakGlassActive: config.breakGlassActive === true,
              isAuthenticated: true,
              isAnonymous: session.user?.id === "anonymous",
              mustChangePassword: mustChange,
              username: session.user?.username ?? null,
              userId: session.user?.id ?? null,
              role: session.user?.role ?? null,
              permissions: session.user?.permissions ?? [],
              libraryEnabled: config.libraryEnabled !== false,
              pipelinesEnabled: config.pipelinesEnabled !== false,
              apiKeysEnabled: config.apiKeysEnabled !== false,
              jobHistoryEnabled: config.jobHistoryEnabled !== false,
              toolPresetsEnabled: config.toolPresetsEnabled !== false,
              oidcEnabled: config.oidcEnabled ?? false,
              oidcProviderName: config.oidcProviderName ?? null,
              oidcLoginUrl: config.oidcLoginUrl ?? null,
              samlEnabled: config.samlEnabled ?? false,
              samlProviderName: config.samlProviderName ?? null,
              samlLoginUrl: config.samlLoginUrl ?? null,
              ssoEnforced: config.ssoEnforced ?? false,
              defaultCredentialsActive: false,
              loginMethod: session.user?.loginMethod ?? null,
              hasLocalPassword: session.user?.hasLocalPassword ?? false,
              totpEnabled: session.user?.totpEnabled === true,
            });
        } else if (sessionRes.status === 401 || sessionRes.status === 403) {
          // Only these two mean "not signed in": 401 for no or expired session,
          // 403 for a disabled account. Anything else (a rate limit shared with
          // /health, a 5xx from a database fault) says nothing about the
          // session, so it must not clear the token and sign the user out
          // (#2355); it falls through to the retry below instead.
          try {
            clearToken();
          } catch (error) {
            console.error("Unexpected error during auth state teardown.", error);
          }
          // On an optional-auth instance a 401 means "not signed in", not
          // "locked out": the app runs as the anonymous user and offers a
          // sign-in entry (#132).
          const anonymous = config.authOptional === true;
          if (!cancelled)
            setState({
              loading: false,
              authEnabled: true,
              authOptional: anonymous,
              authMode: config.authMode ?? "required",
              breakGlassActive: config.breakGlassActive === true,
              isAuthenticated: false,
              isAnonymous: anonymous,
              mustChangePassword: false,
              username: anonymous ? "anonymous" : null,
              userId: null,
              role: anonymous ? (config.anonymousRole ?? "admin") : null,
              permissions: anonymous
                ? (config.anonymousPermissions ?? [...ANON_ADMIN_PERMISSIONS])
                : [],
              libraryEnabled: config.libraryEnabled !== false,
              pipelinesEnabled: config.pipelinesEnabled !== false,
              apiKeysEnabled: config.apiKeysEnabled !== false,
              jobHistoryEnabled: config.jobHistoryEnabled !== false,
              toolPresetsEnabled: config.toolPresetsEnabled !== false,
              oidcEnabled: config.oidcEnabled ?? false,
              oidcProviderName: config.oidcProviderName ?? null,
              oidcLoginUrl: config.oidcLoginUrl ?? null,
              samlEnabled: config.samlEnabled ?? false,
              samlProviderName: config.samlProviderName ?? null,
              samlLoginUrl: config.samlLoginUrl ?? null,
              ssoEnforced: config.ssoEnforced ?? false,
              defaultCredentialsActive: config.defaultCredentialsActive === true,
              loginMethod: null,
              hasLocalPassword: false,
              totpEnabled: false,
            });
        } else {
          throw new Error(`Session check failed with ${sessionRes.status}`);
        }
        failures = 0;
      } catch (err) {
        // The auth config or the session check failed: stay in the loading
        // state rather than guess (never anonymous admin), and ask again with
        // a capped backoff. When the server itself is down the ConnectionBanner
        // explains it and the reconnect re-check also runs; a failure that
        // leaves /health healthy has only this retry (#2297).
        if (cancelled) return;
        const delay = Math.min(AUTH_RETRY_MAX_MS, AUTH_RETRY_BASE_MS * 2 ** failures++);
        console.warn(`Auth check failed, retrying in ${delay / 1000}s`, err);
        retryTimer = setTimeout(checkAuth, delay);
      }
    }

    checkAuth();
    authListeners.add(checkAuth);

    const unsubscribe = useConnectionStore.subscribe((curr, prev) => {
      if (prev.status !== "reconnected" && curr.status === "reconnected") {
        checkAuth();
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      authListeners.delete(checkAuth);
      unsubscribe();
    };
  }, []);

  const hasPermission = (permission: string) => state.permissions.includes(permission);
  // Result sharing needs an accountable owner. A restricted anonymous role has
  // none, whether auth is off or optional and nobody has signed in (#778, #132).
  const sharingEnabled =
    state.authEnabled && (!state.authOptional || state.isAuthenticated)
      ? true
      : state.role === "admin";

  return { ...state, sharingEnabled, hasPermission };
}
