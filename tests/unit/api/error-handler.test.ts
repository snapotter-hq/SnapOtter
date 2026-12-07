import { type Readable, Writable } from "node:stream";
import {
  PIXEL_LIMIT_IMAGE_MESSAGE,
  pixelLimitImageError,
  SafeError,
  ToolInputError,
} from "@snapotter/shared";
import Fastify, { errorCodes, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reportError = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/api/src/lib/error-report.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/lib/error-report.js")>();
  return { ...actual, reportError };
});

import { env } from "../../../apps/api/src/config.js";
import { db } from "../../../apps/api/src/db/index.js";
import {
  classifyError,
  markQueueEventsJobFailure,
} from "../../../apps/api/src/lib/error-report.js";
import { readFilePart } from "../../../apps/api/src/lib/multipart-parts.js";
import {
  logAndReportRequestError,
  registerErrorHandler,
} from "../../../apps/api/src/plugins/error-handler.js";
import { registerUpload } from "../../../apps/api/src/plugins/upload.js";
import { registerScimRoutes } from "../../../apps/api/src/routes/enterprise/scim.js";

beforeEach(() => {
  reportError.mockReset();
});

async function appThrowing(makeError: () => Error) {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  app.get("/boom", async () => {
    throw makeError();
  });
  await app.ready();
  return app;
}

/**
 * The production error handler (index.ts registers it) is the last place a
 * thrown error's message can be lost. The workspace cap's 503 used to reach
 * the client as "Internal server error", so nothing told the user why every
 * request had started failing (#1161).
 */
describe("registerErrorHandler", () => {
  it("shows a SafeError's message and code even at a 5xx status", async () => {
    const app = await appThrowing(
      () =>
        new SafeError("Workspace storage limit reached", {
          kind: "operational",
          code: "workspace-cap",
          statusCode: 503,
        }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toEqual({
      error: "Workspace storage limit reached",
      code: "workspace-cap",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("shows a SafeError's message without a code key when it carries none", async () => {
    const app = await appThrowing(
      () => new SafeError("Insufficient disk space for processing", { statusCode: 503 }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toEqual({
      error: "Insufficient disk space for processing",
      code: "SERVICE_UNAVAILABLE",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("masks a SafeError that carries no HTTP status, like the sidecar's", async () => {
    // packages/ai/src/bridge.ts builds SafeErrors whose message is Python's
    // stderr; only SafeErrors authored with a status are meant for a client.
    const app = await appThrowing(
      () => new SafeError("Traceback: /opt/venv/lib/rembg.py", { code: "exit-1" }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toEqual({
      error: "Internal server error",
      code: "INTERNAL_ERROR",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("keeps details and code on a 4xx SafeError", async () => {
    const app = await appThrowing(
      () => new SafeError("Unsupported input", { code: "unsupported", statusCode: 415 }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(415);
    expect(JSON.parse(res.body)).toEqual({
      error: "Unsupported input",
      details: "Unsupported input",
      code: "unsupported",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("keeps a rate limiter's retryAfter on a 4xx SafeError", async () => {
    // @fastify/rate-limit throws the error its errorResponseBuilder returns.
    // The login route wraps that in a SafeError carrying retryAfter, so the
    // handler must serialize it or the 429 body has no countdown (#4358).
    const app = await appThrowing(() =>
      Object.assign(
        new SafeError("Too many failed login attempts. Try again later.", {
          code: "LOGIN_THROTTLED",
          statusCode: 429,
        }),
        { retryAfter: 34 },
      ),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body)).toEqual({
      error: "Too many failed login attempts. Try again later.",
      details: "Too many failed login attempts. Try again later.",
      code: "LOGIN_THROTTLED",
      retryAfter: 34,
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("masks every other 5xx behind the generic message", async () => {
    const app = await appThrowing(() => new Error("ENOENT: /srv/data/secret.bin"));
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toEqual({
      error: "Internal server error",
      code: "INTERNAL_ERROR",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("passes a 4xx message through as error and details", async () => {
    const app = await appThrowing(() =>
      Object.assign(new Error("Malformed JSON in request body"), { statusCode: 400 }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      error: "Malformed JSON in request body",
      details: "Malformed JSON in request body",
      code: "BAD_REQUEST",
      requestId: expect.any(String),
    });
    await app.close();
  });

  it("keeps a coded ToolInputError's code so the web app can translate it (#4679)", async () => {
    const app = await appThrowing(() => pixelLimitImageError(new Error("pixel limit")));
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({
      error: PIXEL_LIMIT_IMAGE_MESSAGE,
      code: "IMAGE_TOO_LARGE",
    });
    await app.close();
  });

  it("falls back to the status code for a ToolInputError without one", async () => {
    const app = await appThrowing(() => new ToolInputError("Requested GIF frame does not exist"));
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("BAD_REQUEST");
    await app.close();
  });
});

// #1421: a storage fault during an upload now reaches this handler instead of
// being answered as a malformed request. It has to be shown and reported.
describe("a storage fault reaching the handler", () => {
  it("shows its message and code, and reports it once with the route's context", async () => {
    const fault = new SafeError("The server's storage is full.", {
      kind: "operational",
      code: "storage-full",
      statusCode: 503,
    });
    const app = await appThrowing(() => fault);
    const res = await app.inject({ method: "GET", url: "/boom" });

    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toEqual({
      error: "The server's storage is full.",
      code: "storage-full",
      requestId: expect.any(String),
    });
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      fault,
      expect.objectContaining({ source: "http", method: "GET", statusCode: 503 }),
    );
    await app.close();
  });

  it("doesn't report a client's 4xx", async () => {
    const app = await appThrowing(() =>
      Object.assign(new Error("Unexpected end of form"), { statusCode: 400 }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });

    expect(res.statusCode).toBe(400);
    expect(reportError).not.toHaveBeenCalled();
    await app.close();
  });
});

// #1601: routes that rethrow a decoder or storage fault rely on the global
// handler to report 5xx faults (#795, #1428, #1595). Pin that wiring for a
// SafeError: one report with the route's full context and the original error,
// and none for a SafeError the caller caused.
describe("the global handler's reportError wiring (#1601)", () => {
  it("reports a 5xx SafeError once with the route's context and the original error", async () => {
    const fault = new SafeError("No HEIF decoder found.", {
      kind: "operational",
      code: "ENGINE_UNAVAILABLE",
      statusCode: 503,
    });
    const app = await appThrowing(() => fault);
    try {
      const res = await app.inject({ method: "GET", url: "/boom" });

      expect(res.statusCode).toBe(503);
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(reportError).toHaveBeenCalledWith(fault, {
        source: "http",
        route: "/boom",
        method: "GET",
        statusCode: 503,
      });
    } finally {
      await app.close();
    }
  });

  it("doesn't report a 4xx SafeError", async () => {
    const app = await appThrowing(
      () => new SafeError("Unsupported input", { code: "unsupported", statusCode: 415 }),
    );
    try {
      const res = await app.inject({ method: "GET", url: "/boom" });

      expect(res.statusCode).toBe(415);
      expect(reportError).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

// #2225: the library upload, save and preview routes let an over-limit file's
// error escape their multipart read to this handler, which passed its
// "request file too large" through, while every route that catches the same
// error answers through multipartFailure() and names the limit. One condition,
// one wording: the handler answers the way multipartFailure() does.
describe("an over-limit multipart file reaching the handler", () => {
  it("answers 413 with multipartFailure()'s body, naming the limit that fired", async () => {
    // multipartParts() puts the cap that fired on the error (#1341).
    const app = await appThrowing(() =>
      Object.assign(new Error("request file too large"), {
        statusCode: 413,
        code: "FST_REQ_FILE_TOO_LARGE",
        limitBytes: 5 * 1024 * 1024,
      }),
    );
    const res = await app.inject({ method: "GET", url: "/boom" });

    expect(res.statusCode).toBe(413);
    expect(JSON.parse(res.body)).toEqual({
      error: "File exceeds the 5 MB upload limit",
      details: { maxUploadSizeMb: 5 },
      code: "PAYLOAD_TOO_LARGE",
      requestId: expect.any(String),
    });
    expect(reportError).not.toHaveBeenCalled();
    await app.close();
  });

  // Only the over-limit file gets that answer. Fastify's own 413 for a body
  // over bodyLimit isn't a file over the upload limit. (The storage quota's
  // 413 never comes through here: the route sends it, code and all.)
  it.each([
    [
      "a 413 from outside a multipart read",
      () => Object.assign(new Error("Too large"), { statusCode: 413 }),
      "Too large",
    ],
    [
      "Fastify's body-limit 413",
      () => new errorCodes.FST_ERR_CTP_BODY_TOO_LARGE(),
      "Request body is too large",
    ],
  ])("leaves %s alone", async (_label, makeError, message) => {
    const app = await appThrowing(makeError);
    const res = await app.inject({ method: "GET", url: "/boom" });

    expect(res.statusCode).toBe(413);
    expect(JSON.parse(res.body)).toEqual({
      error: message,
      details: message,
      code: "PAYLOAD_TOO_LARGE",
      requestId: expect.any(String),
    });
    await app.close();
  });

  // Reads through the real upload plugin, so the error is the one a route
  // actually gets.
  describe("from a real read", () => {
    const boundary = "----HandlerBoundary2225";

    async function upload(
      read: (request: FastifyRequest) => Promise<unknown>,
      fileBytes: number,
      options: FastifyServerOptions = {},
    ) {
      const app = Fastify({ logger: false, ...options });
      await registerUpload(app);
      registerErrorHandler(app);
      app.post("/upload", async (request) => {
        await read(request);
        return { ok: true };
      });
      try {
        return await app.inject({
          method: "POST",
          url: "/upload",
          headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
          body: Buffer.concat([
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
            ),
            Buffer.alloc(fileBytes, 1),
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
        });
      } finally {
        await app.close();
      }
    }

    // The library upload and save routes read each part with readFilePart();
    // /api/v1/upload and /api/v1/preview/generate drain it inline. None of
    // them catches, so the 413 reaches the handler (pinned by
    // tests/unit/api/multipart-failure-drift.test.ts).
    it.each([
      [
        "an inline drain",
        async (file: Readable) => {
          for await (const _chunk of file) {
            // drain
          }
        },
      ],
      ["readFilePart()", readFilePart],
    ])("names a route's own cap for request.parts() read by %s", async (_label, readFile) => {
      const res = await upload(async (request) => {
        for await (const part of request.parts({ limits: { fileSize: 1024 } })) {
          if (part.type === "file") await readFile(part.file);
        }
      }, 4096);

      expect(res.statusCode).toBe(413);
      expect(JSON.parse(res.body)).toEqual({
        error: "File exceeds the 1 KB upload limit",
        details: { maxUploadSizeMb: 1024 / (1024 * 1024) },
        code: "PAYLOAD_TOO_LARGE",
        requestId: expect.any(String),
      });
      expect(reportError).not.toHaveBeenCalled();
    });

    it("names MAX_UPLOAD_SIZE_MB for request.file(), whose error carries no limit", async () => {
      // How /api/v1/preview reads. The plugin caps request.file() at
      // MAX_UPLOAD_SIZE_MB, 10 here (vitest.config.ts).
      const res = await upload(
        async (request) => (await request.file())?.toBuffer(),
        11 * 1024 * 1024,
      );

      expect(res.statusCode).toBe(413);
      expect(JSON.parse(res.body)).toEqual({
        error: "File exceeds the 10 MB upload limit",
        details: { maxUploadSizeMb: 10 },
        code: "PAYLOAD_TOO_LARGE",
        requestId: expect.any(String),
      });
    });

    it("names no number for request.file() on an unlimited instance", async () => {
      // MAX_UPLOAD_SIZE_MB=0 (the Docker image's default) leaves the plugin's
      // cap at Fastify's bodyLimit (1 GiB in index.ts, 2 KiB here), and its
      // error doesn't say so. Falling back to the env would name "the 0 KB
      // upload limit".
      const configured = env.MAX_UPLOAD_SIZE_MB;
      env.MAX_UPLOAD_SIZE_MB = 0;
      try {
        const res = await upload(async (request) => (await request.file())?.toBuffer(), 4096, {
          bodyLimit: 2048,
        });

        expect(res.statusCode).toBe(413);
        expect(JSON.parse(res.body)).toEqual({
          error: "File exceeds the upload limit",
          code: "PAYLOAD_TOO_LARGE",
          requestId: expect.any(String),
        });
      } finally {
        env.MAX_UPLOAD_SIZE_MB = configured;
      }
    });
  });
});

// #2230: an unhandled error from a /api/v1/scim/v2/* route used to reach the
// root error handler and answer { error: "Internal server error" } instead of
// the RFC 7644 Error envelope SCIM clients expect.
describe("an unhandled error on a SCIM route (#2230)", () => {
  const SCIM_ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";

  async function scimAppThrowing(makeError: () => Error) {
    const app = Fastify({ logger: false });
    registerErrorHandler(app);
    // preParsing, not preHandler: the SCIM token check runs in preParsing
    // (#4632), and the fault has to fire before it answers 401.
    app.addHook("preParsing", async () => {
      throw makeError();
    });
    await registerScimRoutes(app);
    await app.ready();
    return app;
  }

  it("answers a SCIM 500 envelope and reports the fault with the route's context", async () => {
    const fault = new Error("connection terminated unexpectedly");
    const app = await scimAppThrowing(() => fault);
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/scim/v2/Users" });

      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body)).toEqual({
        schemas: [SCIM_ERROR_SCHEMA],
        status: 500,
        detail: "Internal server error",
      });
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(reportError).toHaveBeenCalledWith(
        fault,
        expect.objectContaining({
          source: "http",
          route: "/api/v1/scim/v2/Users",
          method: "GET",
          statusCode: 500,
        }),
      );
    } finally {
      await app.close();
    }
  });

  it("preserves a SafeError's message on a 5xx SCIM response and strips internal paths", async () => {
    const fault = new SafeError("Insufficient disk space on /data/files/scim", { statusCode: 503 });
    const app = await scimAppThrowing(() => fault);
    try {
      const res = await app.inject({ method: "POST", url: "/api/v1/scim/v2/Groups" });

      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toEqual({
        schemas: [SCIM_ERROR_SCHEMA],
        status: 503,
        detail: "Insufficient disk space on [internal]",
      });
      expect(reportError).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("masks a SafeError that carries no HTTP status on a SCIM route", async () => {
    const fault = new SafeError("Traceback: /opt/venv/lib/rembg.py", { code: "exit-1" });
    const app = await scimAppThrowing(() => fault);
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/scim/v2/Groups" });

      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body)).toEqual({
        schemas: [SCIM_ERROR_SCHEMA],
        status: 500,
        detail: "Internal server error",
      });
      expect(reportError).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("formats a 4xx error on a SCIM route as a SCIM error without reporting it", async () => {
    const app = await scimAppThrowing(() =>
      Object.assign(new Error("Malformed JSON in request body"), { statusCode: 400 }),
    );
    try {
      const res = await app.inject({ method: "POST", url: "/api/v1/scim/v2/Users" });

      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body)).toEqual({
        schemas: [SCIM_ERROR_SCHEMA],
        status: 400,
        detail: "Malformed JSON in request body",
      });
      expect(reportError).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("leaves the admin token endpoints on the app's own error shape", async () => {
    const app = await scimAppThrowing(() => new Error("database unavailable"));
    try {
      const res = await app.inject({ method: "POST", url: "/api/v1/enterprise/scim/token" });

      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body)).toEqual({
        error: "Internal server error",
        code: "INTERNAL_ERROR",
        requestId: expect.any(String),
      });
      expect(reportError).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("answers a SCIM 500 envelope instead of 401 when reading scim_token_hash fails (#2915)", async () => {
    const fault = new Error("connection terminated unexpectedly");
    const selectSpy = vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw fault;
    });
    const app = Fastify({ logger: false });
    registerErrorHandler(app);
    await registerScimRoutes(app);
    await app.ready();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/scim/v2/Users",
        headers: { authorization: `Bearer so_scim_v2_${"a".repeat(64)}` },
      });

      expect(res.statusCode).toBe(500);
      expect(JSON.parse(res.body)).toEqual({
        schemas: [SCIM_ERROR_SCHEMA],
        status: 500,
        detail: "Internal server error",
      });
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(reportError).toHaveBeenCalledWith(
        fault,
        expect.objectContaining({
          source: "http",
          route: "/api/v1/scim/v2/Users",
          method: "GET",
          statusCode: 500,
        }),
      );
    } finally {
      selectSpy.mockRestore();
      await app.close();
    }
  });
});

// #4348: when a hook or handler sends and then resolves undefined (the bug
// class fixed in #4657), Fastify sends a second time while the async onSend
// hooks run. That second writeHead throws ERR_HTTP_HEADERS_SENT and lands in
// the error handler after the client already has its response. The handler
// must log it once and not try to answer again.
describe("an error reaching the handler after the reply went out (#4348)", () => {
  async function appSendingTwice() {
    const lines: Array<{ msg?: string; err?: { code?: string } }> = [];
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        for (const line of String(chunk).split("\n")) {
          if (line.trim()) lines.push(JSON.parse(line));
        }
        callback();
      },
    });
    const app = Fastify({ logger: { level: "warn", stream: sink } });
    registerErrorHandler(app);
    // Stands in for the app's slower onSend hooks (tool-access awaits the
    // audit helper), which keep the first send in flight past the handler.
    app.addHook("onSend", async (_request, _reply, payload) => {
      await new Promise((resolve) => setImmediate(resolve));
      return payload;
    });
    app.addHook("preHandler", async (_request, reply) => {
      reply.status(403).send({ error: "Insufficient permissions" });
    });
    app.get("/teams", async () => ({ teams: [] }));
    await registerScimRoutes(app);
    await app.ready();
    return { app, lines };
  }

  it.each([
    ["the app's handler", "/teams"],
    ["the SCIM handler", "/api/v1/scim/v2/ServiceProviderConfig"],
  ])("%s logs the late error once and does not send again", async (_label, url) => {
    const { app, lines } = await appSendingTwice();
    try {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body)).toMatchObject({ error: "Insufficient permissions" });

      await vi.waitFor(() => {
        expect(lines.filter((line) => line.err?.code === "ERR_HTTP_HEADERS_SENT")).toHaveLength(1);
      });
      expect(lines.filter((line) => line.msg === "Unhandled request error")).toHaveLength(1);
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(reportError.mock.calls[0]?.[0]).toMatchObject({ code: "ERR_HTTP_HEADERS_SENT" });
      expect(lines.filter((line) => line.err?.code === "FST_ERR_REP_ALREADY_SENT")).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

describe("upstream ECONNRESET vs client abort in logAndReportRequestError (#3697)", () => {
  it("classifies an upstream ECONNRESET thrown while request.raw is open as operational", async () => {
    const upstreamReset = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
      syscall: "read",
    });
    const app = await appThrowing(() => upstreamReset);
    try {
      const res = await app.inject({ method: "GET", url: "/boom" });
      expect(res.statusCode).toBe(500);
      expect(reportError).toHaveBeenCalledTimes(1);
      expect(classifyError(upstreamReset, "http")).toBe("operational");
    } finally {
      await app.close();
    }
  });

  it("classifies an upstream ECONNRESET after a completed request body (destroyed=true, complete=true, socket.destroyed=false) as operational", () => {
    const upstreamReset = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
      syscall: "read",
    });
    const req = {
      url: "/api/v1/tools/image/resize",
      method: "POST",
      routeOptions: { url: "/api/v1/tools/image/resize" },
      raw: { aborted: false, destroyed: true, complete: true, socket: { destroyed: false } },
      log: { error: vi.fn(), warn: vi.fn() },
    };
    expect(logAndReportRequestError(upstreamReset, req as never)).toBe(500);
    expect(classifyError(upstreamReset, "http")).toBe("operational");
  });

  it("keeps a genuine client socket disconnect (aborted or destroyed before complete) classified as expected", () => {
    for (const raw of [
      { aborted: true, destroyed: true, complete: false, socket: { destroyed: true } },
      { aborted: false, destroyed: true },
      { aborted: false, destroyed: true, complete: true, socket: { destroyed: true } },
    ]) {
      const clientReset = Object.assign(new Error("aborted"), { code: "ECONNRESET" });
      const req = {
        url: "/api/v1/tools/image/resize",
        method: "POST",
        routeOptions: { url: "/api/v1/tools/image/resize" },
        raw,
        log: { error: vi.fn(), warn: vi.fn() },
      };
      expect(logAndReportRequestError(clientReset, req as never)).toBe(500);
      expect(classifyError(clientReset, "http")).toBe("expected");
    }

    const strippedWorkerErr = markQueueEventsJobFailure(
      new Error("The server's storage service is unavailable."),
    );
    const openReq = {
      url: "/api/v1/tools/image/resize",
      method: "POST",
      routeOptions: { url: "/api/v1/tools/image/resize" },
      raw: { aborted: false, destroyed: false, complete: true, socket: { destroyed: false } },
      log: { error: vi.fn(), warn: vi.fn() },
    };
    expect(logAndReportRequestError(strippedWorkerErr, openReq as never)).toBe(500);
    expect(classifyError(strippedWorkerErr, "http")).toBe("expected");
  });
});

describe("registerErrorHandler client disconnects (#5363)", () => {
  it("drops an AbortError quietly once the client has hung up", async () => {
    const { request: httpRequest } = await import("node:http");
    const app = Fastify({ logger: false });
    registerErrorHandler(app);
    let settled!: () => void;
    const errorHandled = new Promise<void>((resolve) => {
      settled = resolve;
    });
    app.addHook("onError", async () => settled());
    const handlerStarted = new Promise<void>((started) => {
      app.post("/gone", async (_request, reply) => {
        started();
        await new Promise<void>((closed) => reply.raw.once("close", () => closed()));
        throw new DOMException("This operation was aborted", "AbortError");
      });
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const req = httpRequest({
      port: (app.server.address() as { port: number }).port,
      host: "127.0.0.1",
      method: "POST",
      path: "/gone",
      headers: { "content-type": "text/plain" },
    });
    req.on("error", () => {});
    req.end("body");
    await handlerStarted;
    req.destroy();
    await errorHandled;
    await app.close();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("still answers an AbortError with a 500 while the client is connected", async () => {
    const app = await appThrowing(() => new DOMException("aborted", "AbortError") as Error);
    const res = await app.inject({ method: "GET", url: "/boom" });
    expect(res.statusCode).toBe(500);
  });
});
