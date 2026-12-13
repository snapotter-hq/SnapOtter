/**
 * #2707: registering docsRoutes at API boot must not eagerly read or parse
 * openapi.yaml, scan localized specs, or build llms.txt / openapi.json in
 * memory. Everything is read and built on demand when a docs endpoint is hit.
 */
import Fastify from "fastify";
import yaml from "js-yaml";
import { afterEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ BASE_PATH: "", RATE_LIMIT_PER_MIN: 0 }));
vi.mock("../../../apps/api/src/config.js", () => ({ env: config }));

import { docsRoutes } from "../../../apps/api/src/routes/docs.js";

afterEach(() => {
  config.BASE_PATH = "";
  vi.restoreAllMocks();
});

describe("docsRoutes lazy boot (#2707)", () => {
  it("does not parse OpenAPI YAML when registering docsRoutes", async () => {
    const loadSpy = vi.spyOn(yaml, "load");
    const app = Fastify();
    try {
      await app.register(docsRoutes);
      await app.ready();
      expect(loadSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("does not parse OpenAPI YAML on boot when BASE_PATH is set", async () => {
    config.BASE_PATH = "/snapotter";
    const loadSpy = vi.spyOn(yaml, "load");
    const app = Fastify();
    try {
      await app.register(docsRoutes);
      await app.ready();
      expect(loadSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("serves /llms.txt, /llms-full.txt, /api/v1/openapi.yaml, /api/v1/openapi.json, and /api/docs on demand", async () => {
    const app = Fastify();
    try {
      await app.register(docsRoutes);

      const llms = await app.inject({ method: "GET", url: "/llms.txt" });
      expect(llms.statusCode).toBe(200);
      expect(llms.body).toContain("SnapOtter");

      const llmsFull = await app.inject({ method: "GET", url: "/llms-full.txt" });
      expect(llmsFull.statusCode).toBe(200);
      expect(llmsFull.body.length).toBeGreaterThan(llms.body.length);

      const yamlRes = await app.inject({ method: "GET", url: "/api/v1/openapi.yaml" });
      expect(yamlRes.statusCode).toBe(200);
      expect(yamlRes.body).toContain("openapi: 3.1.0");

      const jsonRes = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
      expect(jsonRes.statusCode).toBe(200);
      expect(jsonRes.json().openapi).toBe("3.1.0");

      const docsSpec = await app.inject({ method: "GET", url: "/api/docs/openapi.json" });
      expect(docsSpec.statusCode).toBe(200);
      expect(docsSpec.json().openapi).toBe("3.1.0");
    } finally {
      await app.close();
    }
  });
});
