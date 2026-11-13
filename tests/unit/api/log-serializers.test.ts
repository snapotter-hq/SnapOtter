import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import Fastify from "fastify";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logSerializers, redactSessionToken } from "../../../apps/api/src/lib/log-serializers.js";

const TOKEN = `${"c0ffee".repeat(10)}abcd`;

describe("redactSessionToken", () => {
  it("drops the query string of the desktop session exchange", () => {
    expect(redactSessionToken(`/__desktop/session?t=${TOKEN}`)).toBe(
      "/__desktop/session?[redacted]",
    );
  });

  it("catches the spellings that still reach the route or a 404 log line", () => {
    for (const url of [
      `/__desktop/session/?t=${TOKEN}`,
      `/__DESKTOP/Session?x=1&t=${TOKEN}`,
      `/snapotter/__desktop/session?t=${TOKEN}`,
      `/__desktop/sessio%6E?%74=${TOKEN}`,
      `//__desktop/session?t=${TOKEN}`,
      `/__desktop/session?t=${TOKEN}#frag`,
    ]) {
      expect(redactSessionToken(url)).not.toContain(TOKEN);
    }
  });

  it("leaves every other URL alone, malformed escapes included", () => {
    for (const url of ["/api/v1/tools/resize?t=1", "/", "/api/v1/readyz", "/%E0%A4%A?t=abc"]) {
      expect(redactSessionToken(url)).toBe(url);
    }
  });
});

describe("the API logger's serializers", () => {
  function capture() {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        for (const l of String(chunk).split("\n").filter(Boolean)) lines.push(JSON.parse(l));
        cb();
      },
    });
    return { lines, stream };
  }

  it("mask the token in Fastify's request log and in url fields", async () => {
    const { lines, stream } = capture();
    const base = pino({ level: "info" }, stream);
    // Fastify merges loggerInstance.serializers over its own defaults, the
    // same way it treats lib/logger.ts's exported logger.
    const loggerInstance = Object.assign(base, { serializers: logSerializers });
    const app = Fastify({ loggerInstance });
    // Like plugins/static.ts. Fastify's built-in 404 handler puts the raw URL
    // in its message, which no serializer sees.
    app.setNotFoundHandler((_request, reply) => {
      reply.code(404).send("Not found");
    });
    app.get("/api/v1/x", async (request) => {
      request.log.warn({ url: `/__desktop/session/?t=${TOKEN}` }, "Request error");
      return "ok";
    });
    await app.inject({ method: "GET", url: `/__desktop/session/?t=${TOKEN}` });
    await app.inject({ method: "GET", url: "/api/v1/x?keep=1" });
    await app.close();
    const text = JSON.stringify(lines);
    expect(text).not.toContain(TOKEN);
    expect(text).toContain("/__desktop/session/?[redacted]");
    expect(text).toContain("/api/v1/x?keep=1");
    const incoming = lines.find((l) => l.msg === "incoming request") as {
      req: Record<string, unknown>;
    };
    // Still Fastify's fields (inject has no remote port to report).
    expect(incoming.req).toEqual({
      method: "GET",
      url: "/__desktop/session/?[redacted]",
      host: "localhost:80",
      remoteAddress: "127.0.0.1",
    });
  });
});

describe("lib/logger.ts", () => {
  const CONFIG_PATH = "../../../apps/api/src/config.js";
  let logDir: string | undefined;

  afterEach(() => {
    vi.doUnmock(CONFIG_PATH);
    vi.resetModules();
    if (logDir) rmSync(logDir, { recursive: true, force: true });
    logDir = undefined;
  });

  it("hands Fastify the serializers, so the session token never reaches the log file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "snapotter-logser-"));
    logDir = dir;
    vi.doMock(CONFIG_PATH, () => ({ env: { LOG_DIR: dir, LOG_LEVEL: "info" } }));
    vi.resetModules();
    const { logger } = await import("../../../apps/api/src/lib/logger.js");
    const app = Fastify({ loggerInstance: logger });
    app.setNotFoundHandler((_request, reply) => {
      reply.code(404).send("Not found");
    });
    await app.inject({ method: "GET", url: `/__desktop/session/?t=${TOKEN}` });
    app.log.info("log-serializers end marker");
    await app.close();
    await vi.waitFor(
      () => {
        expect(readFileSync(join(dir, "snapotter.1.log"), "utf8")).toContain(
          "log-serializers end marker",
        );
      },
      { timeout: 10_000, interval: 100 },
    );
    const text = readFileSync(join(dir, "snapotter.1.log"), "utf8");
    expect(text).toContain("/__desktop/session/?[redacted]");
    expect(text).not.toContain(TOKEN);
  });
});
