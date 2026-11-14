/**
 * Lets the QA suite drive a desktop app's built-in server.
 *
 * The desktop runtime runs with AUTH_ENABLED=false, so there is no user to log
 * in as. Instead its desktop guard (apps/api/src/plugins/desktop-guard.ts)
 * wants two things on every request: a Host of 127.0.0.1:<port> or
 * localhost:<port>, and the per-launch token in the snapotter-desktop cookie.
 * A fleet build writes both to SNAPOTTER_TEST_SESSION_FILE as
 * {"port": N, "token": "..."}; release builds never write it.
 *
 * Point QA_DESKTOP_SESSION_FILE at that file (or set QA_DESKTOP_TOKEN). Nothing
 * here changes what a lane asserts: it only adds the cookie the window itself
 * carries.
 */

import { readFileSync } from "node:fs";

export const DESKTOP_COOKIE = "snapotter-desktop";

/** Placeholder the lanes get back from login(); auth is off, so nothing reads it. */
export const DESKTOP_AUTH_OFF_TOKEN = "desktop-auth-off";

export interface DesktopSession {
  token: string;
  /** The port the window's origin uses, when the session file names it. */
  port?: number;
}

/* biome-ignore-start lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */
export function desktopSession(env: NodeJS.ProcessEnv = process.env): DesktopSession | null {
  const file = env.QA_DESKTOP_SESSION_FILE;
  if (file) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { port?: unknown; token?: unknown };
    if (typeof parsed.token !== "string" || !parsed.token) {
      throw new Error(`${file} has no token; is this a fleet build's session file?`);
    }
    return { token: parsed.token, port: typeof parsed.port === "number" ? parsed.port : undefined };
  }
  if (env.QA_DESKTOP_TOKEN) return { token: env.QA_DESKTOP_TOKEN };
  return null;
}
/* biome-ignore-end lint/suspicious/noUndeclaredEnvVars: QA harness runs outside Turbo. */

/**
 * The guard compares the raw Host header, and fetch and browsers both derive
 * Host from the URL, so the base URL itself must be the window's origin. An ssh
 * tunnel has to forward the same port number it listens on.
 */
export function assertDesktopBaseUrl(baseUrl: string, session: DesktopSession): URL {
  const url = new URL(baseUrl);
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    throw new Error(
      `QA_BASE_URL ${baseUrl}: the desktop server only answers Host 127.0.0.1 or localhost`,
    );
  }
  if (session.port !== undefined && Number(url.port) !== session.port) {
    throw new Error(
      `QA_BASE_URL ${baseUrl} uses port ${url.port || "(default)"} but the app listens on ${session.port}; a tunnel must keep the same port`,
    );
  }
  return url;
}

/** Playwright storageState carrying the cookie the session exchange would set. */
export function desktopStorageState(baseUrl: string, session: DesktopSession) {
  const url = assertDesktopBaseUrl(baseUrl, session);
  return {
    cookies: [
      {
        name: DESKTOP_COOKIE,
        value: session.token,
        domain: url.hostname,
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: false,
        sameSite: "Strict" as const,
      },
    ],
    origins: [],
  };
}

function requestUrl(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

/**
 * Wraps globalThis.fetch so every request to the desktop origin carries the
 * session cookie. A login POST still goes out: when the server answers that
 * authentication is disabled AND /api/v1/config/auth confirms authEnabled=false,
 * the caller gets a placeholder token instead of a 403. Any other answer is
 * passed through untouched, so a desktop server that turned auth on fails the
 * lanes loudly.
 */
export function installDesktopFetch(baseUrl: string, session: DesktopSession): void {
  const origin = assertDesktopBaseUrl(baseUrl, session).origin;
  const realFetch = globalThis.fetch;
  const cookie = `${DESKTOP_COOKIE}=${session.token}`;

  const withCookie = (input: RequestInfo | URL, init?: RequestInit): RequestInit => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const existing = headers.get("cookie");
    headers.set("cookie", existing ? `${existing}; ${cookie}` : cookie);
    return { ...init, headers };
  };

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input);
    if (url.origin !== origin) return realFetch(input, init);
    const response = await realFetch(input, withCookie(input, init));
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (method !== "POST" || url.pathname !== "/api/auth/login" || response.status !== 403) {
      return response;
    }
    const config = await realFetch(`${origin}/api/v1/config/auth`, withCookie(`${origin}/`));
    const body = config.ok ? ((await config.json()) as { authEnabled?: unknown }) : {};
    if (body.authEnabled !== false) return response;
    return new Response(
      JSON.stringify({ token: DESKTOP_AUTH_OFF_TOKEN, user: { id: "anonymous" } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
}
