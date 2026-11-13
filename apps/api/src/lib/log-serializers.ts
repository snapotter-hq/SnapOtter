import type { FastifyRequest } from "fastify";

// The desktop window opens /__desktop/session?t=<launch token>. That route
// logs nothing (plugins/desktop-guard.ts), but a spelling that misses it (a
// trailing slash, other case, an escaped letter, a base path) still reaches
// the request log and the 404 and error handlers' `url` field.
const SESSION_MARKER = "__desktop/session";

function decodedPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Drops the whole query string of anything addressed to the session exchange. */
export function redactSessionToken(url: string): string {
  const q = url.indexOf("?");
  if (q === -1) return url;
  const path = url.slice(0, q);
  if (!decodedPath(path).toLowerCase().includes(SESSION_MARKER)) return url;
  return `${path}?[redacted]`;
}

type LoggedRequest = Pick<FastifyRequest, "method" | "url" | "headers" | "host" | "ip" | "socket">;

/** Fastify's own `req` serializer with the URL passed through redactSessionToken. */
function req(request: LoggedRequest) {
  return {
    method: request.method,
    url: redactSessionToken(request.url),
    version: request.headers?.["accept-version"],
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket ? request.socket.remotePort : undefined,
  };
}

function url(value: unknown): unknown {
  return typeof value === "string" ? redactSessionToken(value) : value;
}

/**
 * Fastify merges `loggerInstance.serializers` over its defaults, so these
 * replace its `req` serializer; `url` covers the handlers that log
 * `{ url: request.url }` themselves.
 */
export const logSerializers = { req, url };
