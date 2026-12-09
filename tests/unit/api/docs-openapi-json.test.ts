import { readFileSync } from "node:fs";
import Fastify from "fastify";
import yaml from "js-yaml";
import { afterEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ BASE_PATH: "", RATE_LIMIT_PER_MIN: 0 }));
vi.mock("../../../apps/api/src/config.js", () => ({ env: config }));

import { docsRoutes } from "../../../apps/api/src/routes/docs.js";

const yamlSpec = readFileSync(
  new URL("../../../apps/api/src/openapi.yaml", import.meta.url),
  "utf8",
);

async function buildDocsApp() {
  const app = Fastify();
  await app.register(docsRoutes);
  return app;
}

afterEach(() => {
  config.BASE_PATH = "";
});

describe("/api/v1/openapi.json", () => {
  it("serves the OpenAPI document as JSON for tool servers", async () => {
    const app = await buildDocsApp();
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("application/json");
      const body = res.json();
      expect(body.openapi).toBe("3.1.0");
      expect(body.info.title).toBe("SnapOtter API");
      expect(Object.keys(body.paths)).toContain("/api/v1/tools/image/resize");
    } finally {
      await app.close();
    }
  });

  it("serves the same document as the YAML endpoint", async () => {
    const app = await buildDocsApp();
    try {
      const json = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
      const yamlDoc = yaml.load(yamlSpec) as Record<string, unknown>;
      expect(json.paths).toEqual(yamlDoc.paths);
      expect(json.components).toEqual(yamlDoc.components);
      expect(json.servers).toEqual(yamlDoc.servers);
    } finally {
      await app.close();
    }
  });

  it("keeps the spec under BASE_PATH", async () => {
    config.BASE_PATH = "/snapotter";
    const app = await buildDocsApp();
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
      expect(res.statusCode).toBe(200);
      expect(res.json().servers).toEqual([{ url: "/snapotter", description: "Current instance" }]);
    } finally {
      await app.close();
    }
  });

  it("serves a localized spec with ?lang", async () => {
    const app = await buildDocsApp();
    try {
      const en = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
      const fr = (await app.inject({ method: "GET", url: "/api/v1/openapi.json?lang=fr" })).json();
      expect(fr.info.description).toContain("boîte à outils");
      expect(fr.info.description).not.toBe(en.info.description);
    } finally {
      await app.close();
    }
  });
});
