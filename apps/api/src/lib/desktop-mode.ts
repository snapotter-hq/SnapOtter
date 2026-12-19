import { timingSafeEqual } from "node:crypto";

// The desktop shell (apps/desktop) starts the runtime with SNAPOTTER_DESKTOP=1
// and a fresh SNAPOTTER_DESKTOP_TOKEN on every launch. Containers never set
// either, so everything keyed off these is inert in Docker.

/** Cookie the window carries after the session exchange. */
export const DESKTOP_COOKIE = "snapotter-desktop";

/** The window opens this with ?t=<token>; it sets the cookie and redirects to /. */
export const DESKTOP_SESSION_PATH = "/__desktop/session";

// health and readyz return no data worth protecting, and the embedded boot's
// own readiness probe (mark_snapotter_ready in docker/embedded-lib.sh) calls
// health without a token. The session exchange checks its own ?t= token. The
// Host check still applies to all three.
const TOKEN_EXEMPT_PATHS = new Set(["/api/v1/health", "/api/v1/readyz", DESKTOP_SESSION_PATH]);

/**
 * Read from process.env rather than the parsed env: instrument.ts calls
 * deployMode() before loadEnv() runs.
 */
export function isDesktopMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SNAPOTTER_DESKTOP === "1";
}

/**
 * The window only ever uses these two spellings of its own origin. A DNS
 * rebinding page sends its own hostname here, so this check alone stops it.
 * The input must be the raw Host header, never Fastify's request.host, which
 * returns X-Forwarded-Host for a trusted peer, and the default TRUST_PROXY
 * trusts loopback.
 */
export function isAllowedDesktopHost(host: string | undefined, port: number): boolean {
  const normalized = host?.toLowerCase();
  return normalized === `127.0.0.1:${port}` || normalized === `localhost:${port}`;
}

/**
 * Constant-time comparison, so response timing can't leak the token. The
 * candidate is unknown because a repeated query parameter arrives as an array,
 * and Buffer.from() turns an array of numeric strings into bytes.
 */
export function desktopTokenMatches(candidate: unknown, token: string): boolean {
  if (typeof candidate !== "string" || !candidate || !token) return false;
  const given = Buffer.from(candidate);
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function isTokenExemptRequest(method: string, url: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  return TOKEN_EXEMPT_PATHS.has(url.split("?", 1)[0]);
}
