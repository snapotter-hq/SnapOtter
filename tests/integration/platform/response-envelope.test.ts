import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, preReadyHooks, type TestApp } from "../test-server.js";

/**
 * The production entry point installs `addResponseEnvelope` beside
 * `renderRequestError`, so every JSON error body carries a stable `code` and
 * the `requestId`, and a 202 with a `statusUrl` carries a `Location` header.
 * The harness used to install only the renderer, so nothing exercised that
 * hook and the suite pinned the un-enveloped shape (#5828).
 *
 * The envelope stays opt-in because it rewrites every exact error body in the
 * wider suite; a file that opts in widens its own assertions. This spec proves
 * the hook works and pins the default, so a regression fails here.
 */
function registerProbeRoutes(app: FastifyInstance): void {
  app.get("/__envelope/route-error", async (_request, reply) =>
    reply.code(404).send({ error: "Nope" }),
  );
  app.get("/__envelope/route-error-with-code", async (_request, reply) =>
    reply.code(409).send({ error: "Nope", code: "MY_CODE" }),
  );
  app.get("/__envelope/thrown", async () => {
    const error = new Error("Nope") as Error & { statusCode?: number };
    error.statusCode = 422;
    throw error;
  });
  app.get("/__envelope/accepted", async (_request, reply) =>
    reply.code(202).send({ statusUrl: "/api/v1/jobs/abc/progress" }),
  );
  app.get("/__envelope/ok", async () => ({ ok: true }));
}

let envelopeApp: TestApp;
let plainApp: TestApp;

beforeAll(async () => {
  preReadyHooks.push(registerProbeRoutes);
  envelopeApp = await buildTestApp({ envelope: true });
  preReadyHooks.push(registerProbeRoutes);
  plainApp = await buildTestApp();
});

afterAll(async () => {
  await envelopeApp.cleanup();
  await plainApp.cleanup();
});

describe("response envelope", () => {
  it("stamps a route-sent error with a status code and the requestId", async () => {
    const res = await envelopeApp.app.inject({ method: "GET", url: "/__envelope/route-error" });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body).toMatchObject({ error: "Nope", code: "NOT_FOUND" });
    expect(typeof body.requestId).toBe("string");
    expect(body.requestId.length).toBeGreaterThan(0);
  });

  it("keeps a route's own code", async () => {
    const res = await envelopeApp.app.inject({
      method: "GET",
      url: "/__envelope/route-error-with-code",
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: "Nope", code: "MY_CODE" });
    expect(typeof res.json().requestId).toBe("string");
  });

  it("stamps a thrown error rendered by the production handler", async () => {
    const res = await envelopeApp.app.inject({ method: "GET", url: "/__envelope/thrown" });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: "Nope", code: "UNPROCESSABLE_ENTITY" });
    expect(typeof res.json().requestId).toBe("string");
  });

  it("adds Location for a 202 with a statusUrl and leaves a 200 alone", async () => {
    const accepted = await envelopeApp.app.inject({
      method: "GET",
      url: "/__envelope/accepted",
    });
    expect(accepted.statusCode).toBe(202);
    expect(accepted.headers.location).toBe("/api/v1/jobs/abc/progress");

    const ok = await envelopeApp.app.inject({ method: "GET", url: "/__envelope/ok" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true });
  });

  it("stays off by default so untouched specs keep their exact bodies", async () => {
    const res = await plainApp.app.inject({ method: "GET", url: "/__envelope/route-error" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Nope" });
  });
});
