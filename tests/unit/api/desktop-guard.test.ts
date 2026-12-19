import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// registerStatic reads BASE_PATH from config.js, as in base-path.test.ts.
vi.mock("../../../apps/api/src/config.js", () => ({ env: { BASE_PATH: "" } }));

import { buildCsp } from "../../../apps/api/src/lib/csp.js";
import { DEFAULT_TRUST_PROXY, parseTrustProxy } from "../../../apps/api/src/lib/trust-proxy.js";
import { registerDesktopGuard } from "../../../apps/api/src/plugins/desktop-guard.js";
import { registerStatic } from "../../../apps/api/src/plugins/static.js";

const TOKEN = "a".repeat(64);
const PORT = 1349;
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `snapotter-desktop=${TOKEN}`;

// A built SPA, so the static files and the not-found fallback are covered too.
const webDist = mkdtempSync(join(tmpdir(), "snapotter-desktop-guard-"));
mkdirSync(join(webDist, "assets"));
writeFileSync(join(webDist, "index.html"), '<html><head><base href="/" /></head></html>');
writeFileSync(join(webDist, "assets/app.js"), "console.log('loaded')");
afterAll(() => rmSync(webDist, { recursive: true, force: true }));

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

// What index.ts passes with the default TRUST_PROXY. It trusts loopback, and
// inject() sends from 127.0.0.1, so request.host returns X-Forwarded-Host.
const trustProxy = parseTrustProxy(DEFAULT_TRUST_PROXY);

async function build(
  enabled = true,
  logLines?: string[],
  appWideHeaders = false,
): Promise<FastifyInstance> {
  const instance = logLines
    ? Fastify({
        trustProxy,
        logger: { level: "info", stream: { write: (line) => logLines.push(line) } },
      })
    : Fastify({ trustProxy });
  if (appWideHeaders) {
    // The app-wide onSend hook from index.ts, registered before the guard as there.
    instance.addHook("onSend", async (_request, reply) => {
      reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
      reply.header("Content-Security-Policy", buildCsp(false));
    });
  }
  await instance.register(cookie, { hook: "onRequest" });
  await registerDesktopGuard(instance, { enabled, token: TOKEN, port: PORT });
  instance.get("/api/v1/health", async () => ({ status: "healthy" }));
  instance.get("/api/v1/settings", async () => ({ ok: true }));
  instance.get("/api/v1/request-host", async (request) => ({ host: request.host }));
  // An encapsulated plugin, like the PostHog proxy's scope in index.ts.
  await instance.register(async (scope) => {
    scope.get("/api/v1/scoped", async () => ({ ok: true }));
  });
  await registerStatic(instance, webDist);
  await instance.ready();
  app = instance;
  return instance;
}

describe("desktop guard", () => {
  it("does nothing outside desktop mode", async () => {
    const a = await build(false);
    const res = await a.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { host: "evil.example" },
    });
    expect(res.statusCode).toBe(200);
    // No session route either: the path falls through to the SPA like any other.
    const session = await a.inject({
      method: "GET",
      url: `/__desktop/session?t=${TOKEN}`,
      headers: { host: HOST },
    });
    expect(session.statusCode).toBe(200);
    expect(session.headers["content-type"]).toContain("text/html");
    expect(session.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses a foreign Host even with the right cookie (DNS rebinding)", async () => {
    const a = await build();
    const res = await a.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { host: `evil.example:${PORT}`, cookie: COOKIE },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("DESKTOP_HOST_REJECTED");
  });

  it("reads the raw Host header, not X-Forwarded-Host from a trusted peer", async () => {
    const a = await build();
    const res = await a.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { host: `evil.example:${PORT}`, "x-forwarded-host": HOST, cookie: COOKIE },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("DESKTOP_HOST_REJECTED");
    // Not vacuous: in this app request.host does follow the forwarded header.
    const echoed = await a.inject({
      method: "GET",
      url: "/api/v1/request-host",
      headers: { host: HOST, "x-forwarded-host": `evil.example:${PORT}`, cookie: COOKIE },
    });
    expect(echoed.json().host).toBe(`evil.example:${PORT}`);
  });

  it("refuses a request without the token cookie", async () => {
    const a = await build();
    const res = await a.inject({ method: "GET", url: "/api/v1/settings", headers: { host: HOST } });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("DESKTOP_TOKEN_REQUIRED");
  });

  it("refuses a wrong token", async () => {
    const a = await build();
    const res = await a.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { host: HOST, cookie: `snapotter-desktop=${"b".repeat(64)}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("serves a request carrying the token cookie, on either loopback spelling", async () => {
    const a = await build();
    for (const host of [HOST, `localhost:${PORT}`]) {
      const res = await a.inject({
        method: "GET",
        url: "/api/v1/settings",
        headers: { host, cookie: COOKIE },
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it("guards the SPA, its static files, unknown paths and scoped routes", async () => {
    const a = await build();
    for (const url of [
      "/",
      "/assets/app.js",
      "/some/deep/link",
      "/api/v1/missing",
      "/api/v1/scoped",
    ]) {
      const bare = await a.inject({ method: "GET", url, headers: { host: HOST } });
      expect(bare.statusCode, url).toBe(401);
      const rebound = await a.inject({
        method: "GET",
        url,
        headers: { host: `evil.example:${PORT}`, cookie: COOKIE },
      });
      expect(rebound.statusCode, url).toBe(403);
    }
    const asset = await a.inject({
      method: "GET",
      url: "/assets/app.js",
      headers: { host: HOST, cookie: COOKIE },
    });
    expect(asset.statusCode).toBe(200);
    const deepLink = await a.inject({
      method: "GET",
      url: "/some/deep/link",
      headers: { host: HOST, cookie: COOKIE },
    });
    expect(deepLink.statusCode).toBe(200);
    expect(deepLink.headers["content-type"]).toContain("text/html");
    const missing = await a.inject({
      method: "GET",
      url: "/api/v1/missing",
      headers: { host: HOST, cookie: COOKIE },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("lets health through without a token but still checks Host", async () => {
    const a = await build();
    const ok = await a.inject({ method: "GET", url: "/api/v1/health", headers: { host: HOST } });
    expect(ok.statusCode).toBe(200);
    const rebound = await a.inject({
      method: "GET",
      url: "/api/v1/health",
      headers: { host: `evil.example:${PORT}` },
    });
    expect(rebound.statusCode).toBe(403);
  });

  it("exchanges the launch token for the cookie on a page that moves on to the app", async () => {
    const a = await build();
    const res = await a.inject({
      method: "GET",
      // An extra parameter can't steer where the page goes: it always goes to /.
      url: `/__desktop/session?t=${TOKEN}&next=//evil.example`,
      headers: { host: HOST },
    });
    // Not a redirect. The window's navigation starts at the bundled page, a
    // cross-site origin, so WebKitGTK keeps the SameSite=Strict cookie off a
    // redirected GET /. A page on the runtime's own origin makes the request
    // for / a same-site navigation.
    expect(res.statusCode).toBe(200);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.body).toContain('location.replace("/")');
    expect(res.body).toContain('<meta http-equiv="refresh" content="0;url=/">');
    expect(res.body).not.toContain("evil.example");
    expect(res.body).not.toContain(TOKEN);
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toContain(`snapotter-desktop=${TOKEN}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/");
    // Plain http on loopback, where a webview may drop a Secure cookie.
    expect(setCookie).not.toContain("Secure");
    expect(setCookie).not.toContain("Domain=");
  });

  it("lets the session page run only its own inline script", async () => {
    const a = await build();
    const res = await a.inject({
      method: "GET",
      url: `/__desktop/session?t=${TOKEN}`,
      headers: { host: HOST },
    });
    const csp = String(res.headers["content-security-policy"]);
    const script = /<script>([^<]*)<\/script>/iu.exec(res.body)?.[1];
    expect(script).toBe('location.replace("/")');
    const hash = createHash("sha256").update(String(script)).digest("base64");
    expect(csp).toContain(`script-src 'sha256-${hash}'`);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("'self'");
  });

  it("keeps its own CSP and Referrer-Policy over the app-wide security headers", async () => {
    const a = await build(true, undefined, true);
    const res = await a.inject({
      method: "GET",
      url: `/__desktop/session?t=${TOKEN}`,
      headers: { host: HOST },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(String(res.headers["content-security-policy"])).toContain("default-src 'none'");
    // Not vacuous: everything else does get the app-wide headers.
    const other = await a.inject({ method: "GET", url: "/api/v1/health", headers: { host: HOST } });
    expect(other.headers["content-security-policy"]).toBe(buildCsp(false));
    expect(other.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("refuses the exchange with a wrong token and sets no cookie", async () => {
    const a = await build();
    // The last two repeat t, which arrives as an array. 64 copies of "97" are
    // the bytes of "a".repeat(64) once Buffer.from() reads the array.
    const queries = [
      "t=nope",
      "",
      `t=${TOKEN}&t=${TOKEN}`,
      Array.from({ length: 64 }, () => "t=97").join("&"),
    ];
    for (const query of queries) {
      const res = await a.inject({
        method: "GET",
        url: `/__desktop/session?${query}`,
        headers: { host: HOST },
      });
      expect(res.statusCode, query).toBe(403);
      expect(res.headers["set-cookie"], query).toBeUndefined();
    }
  });

  it("keeps the launch token out of the request log", async () => {
    const lines: string[] = [];
    const a = await build(true, lines);
    for (const method of ["GET", "HEAD"] as const) {
      await a.inject({ method, url: `/__desktop/session?t=${TOKEN}`, headers: { host: HOST } });
    }
    await a.inject({ method: "GET", url: "/api/v1/health?probe=1", headers: { host: HOST } });
    // The logger records request URLs, so the second check isn't vacuous.
    expect(lines.some((line) => line.includes("/api/v1/health?probe=1"))).toBe(true);
    expect(lines.filter((line) => line.includes(TOKEN))).toEqual([]);
  });
});

describe("API entry point wiring", () => {
  it("registers the guard after the cookie plugin and before the first route", () => {
    const source = readFileSync(new URL("../../../apps/api/src/index.ts", import.meta.url), "utf8");
    const cookieAt = source.indexOf("await app.register(cookie,");
    const guardAt = source.indexOf("await registerDesktopGuard(app,");
    const firstRoutesAt = source.indexOf("await configRoutes(app);");
    expect(cookieAt).toBeGreaterThan(-1);
    expect(guardAt).toBeGreaterThan(cookieAt);
    expect(firstRoutesAt).toBeGreaterThan(guardAt);
    // The guard reads request.cookies in onRequest, so the cookie plugin has
    // to parse there too.
    expect(source).toMatch(/await app\.register\(cookie, \{[^}]*hook: "onRequest"/);
    expect(source).toMatch(
      /registerDesktopGuard\(app, \{\s*enabled: env\.SNAPOTTER_DESKTOP === "1",\s*token: env\.SNAPOTTER_DESKTOP_TOKEN,\s*port: env\.PORT,\s*\}\)/,
    );
  });
});
