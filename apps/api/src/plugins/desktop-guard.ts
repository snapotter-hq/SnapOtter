import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  DESKTOP_COOKIE,
  DESKTOP_SESSION_PATH,
  desktopTokenMatches,
  isAllowedDesktopHost,
  isTokenExemptRequest,
} from "../lib/desktop-mode.js";

// The window's navigation to the session route starts at the bundled page
// (tauri://localhost, or http://tauri.localhost on Windows), a cross-site
// origin. A 302 to / keeps that cross-site initiator, so WebKitGTK sends the
// GET / without the SameSite=Strict cookie. This page sits on the runtime's own
// origin, so the navigation it starts is same-site and carries the cookie.
// location.replace also drops the token URL from the window's history.
const SESSION_SCRIPT = 'location.replace("/")';
const SESSION_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/"><script>${SESSION_SCRIPT}</script></head><body></body></html>`;
const SESSION_CSP = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(SESSION_SCRIPT).digest("base64")}'`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export interface DesktopGuardOptions {
  enabled: boolean;
  token: string;
  port: number;
}

/**
 * Desktop app only. Outside a container the runtime shares the machine with
 * other programs and users, and any browser tab can reach 127.0.0.1, so every
 * request must name the window's own origin and carry the per-launch token.
 */
export async function registerDesktopGuard(
  app: FastifyInstance,
  options: DesktopGuardOptions,
): Promise<void> {
  if (!options.enabled) return;
  const { token, port } = options;

  app.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isAllowedDesktopHost(request.headers.host, port)) {
      return reply.status(403).send({ error: "Host not allowed", code: "DESKTOP_HOST_REJECTED" });
    }
    if (isTokenExemptRequest(request.method, request.url)) return;
    const cookies = (request as FastifyRequest & { cookies?: Record<string, string | undefined> })
      .cookies;
    if (!desktopTokenMatches(cookies?.[DESKTOP_COOKIE], token)) {
      return reply
        .status(401)
        .send({ error: "Desktop session required", code: "DESKTOP_TOKEN_REQUIRED" });
    }
  });

  // The query string carries the token. Fastify logs every request URL at info,
  // and the error handler logs it at warn and error, so this route logs nothing
  // at all. Sentry already drops query strings.
  app.get(
    DESKTOP_SESSION_PATH,
    {
      logLevel: "silent",
      // A route hook runs after the app-wide onSend in index.ts, which would
      // otherwise replace these two headers.
      onSend: async (_request, reply) => {
        reply.header("Content-Security-Policy", SESSION_CSP);
        reply.header("Referrer-Policy", "no-referrer");
      },
    },
    async (request, reply) => {
      const { t } = request.query as { t?: unknown };
      if (!desktopTokenMatches(t, token)) {
        return reply
          .status(403)
          .send({ error: "Invalid desktop session", code: "DESKTOP_TOKEN_INVALID" });
      }
      reply.setCookie(DESKTOP_COOKIE, token, {
        httpOnly: true,
        sameSite: "strict",
        path: "/",
        secure: false,
      });
      reply.header("Cache-Control", "no-store");
      return reply.type("text/html; charset=utf-8").send(SESSION_PAGE);
    },
  );
}
