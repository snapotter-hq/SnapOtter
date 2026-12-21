import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  apiToolPath,
  COMPRESS_PRESET_BY_ID,
  CONVERSION_PRESET_BY_ID,
  DEPLOY_MODES,
  parseLatestRelease,
  TOOLS,
  toolSection,
} from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { getToolConfig } from "../../../apps/api/src/routes/tool-factory.js";
import { registerToolSet } from "../../../apps/api/src/routes/tools/index.js";
import {
  extractZodObjectShape,
  syncOpenApiToolRoutes,
  TOOL_OPENAPI_OVERRIDES,
} from "../../../scripts/openapi/generate-tool-routes.js";

const root = join(__dirname, "../../..");
const rawSpec = readFileSync(join(root, "apps/api/src/openapi.yaml"), "utf8").replace(
  /\r\n/g,
  "\n",
);
const spec = load(rawSpec) as {
  info: { version: string };
  paths: Record<
    string,
    Record<string, { security?: Array<Record<string, string[]>> } & Record<string, unknown>>
  >;
  components: {
    schemas: Record<string, { required?: string[]; properties?: Record<string, unknown> }>;
  };
};
const METHODS = ["get", "post", "put", "patch", "delete"];
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((m) => ({
    path,
    method: m,
    op: item[m] as {
      operationId: string;
      tags?: string[];
      responses?: Record<
        string,
        {
          headers?: Record<string, unknown>;
          content?: Record<string, { schema?: { properties?: Record<string, unknown> } }>;
        }
      >;
    },
  })),
);

describe("openapi.yaml contract", () => {
  it("reports an API-major version, not the app version", () => {
    expect(spec.info.version).toMatch(/^[1-9]\d*\.0\.0$/);
  });

  it("documents bearer auth on the preview routes the code gates", () => {
    // Both POST handlers call requirePermission("tools:use"), so a missing
    // security entry would tell clients they are public (#4356).
    for (const path of ["/api/v1/preview", "/api/v1/preview/generate"]) {
      expect(spec.paths[path]?.post?.security, path).toEqual([{ bearerAuth: [] }]);
    }
  });

  it("declares security on every operation instead of inheriting the global one", () => {
    const implicit = operations
      .filter((o) => !("security" in o.op))
      .map((o) => `${o.method} ${o.path}`);
    expect(implicit).toEqual([]);
  });

  it("gives every operation a unique operationId", () => {
    const ids = operations.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("documents a statusUrl and a Location header on every 202", () => {
    const accepted = operations.filter((o) => o.op.responses?.["202"]);
    expect(accepted.length).toBeGreaterThan(0);
    for (const { path, method, op } of accepted) {
      const r = op.responses?.["202"];
      const props = r?.content?.["application/json"]?.schema?.properties as
        | Record<string, { items?: { properties?: Record<string, unknown> } }>
        | undefined;
      // The tools install returns one entry per bundle, so each entry carries the URL and no Location header.
      if (props?.statusUrl) {
        expect(r?.headers?.Location, `${method} ${path} Location`).toBeDefined();
      } else {
        expect(
          props?.bundles?.items?.properties?.statusUrl,
          `${method} ${path} statusUrl`,
        ).toBeDefined();
      }
    }
  });

  it("requires code and requestId on every error body", () => {
    const error = spec.components.schemas.Error;
    expect(error.required).toEqual(expect.arrayContaining(["error", "code", "requestId"]));
    expect(error.properties).toHaveProperty("code");
    expect(error.properties).toHaveProperty("requestId");
  });

  it("documents the job status route", () => {
    expect(spec.paths["/api/v1/jobs/{jobId}"]?.get).toBeDefined();
  });

  // #4349: a client cannot pick valid steps from IDs alone, and a saved
  // pipeline was delete-only in the spec.
  it("documents pipeline tool metadata and the saved-pipeline get/update routes", () => {
    const item = spec.paths["/api/v1/pipeline/{id}"] as Record<string, unknown>;
    expect(item.get).toBeDefined();
    expect(item.put).toBeDefined();

    const ok = (spec.paths["/api/v1/pipeline/tools"].get as { responses: Record<string, unknown> })
      .responses["200"] as {
      content: {
        "application/json": {
          schema: {
            properties: {
              toolIds: unknown;
              tools: { items: { properties: { modality: { enum: string[] } } } };
            };
          };
        };
      };
    };
    const properties = ok.content["application/json"].schema.properties;
    expect(properties.toolIds).toBeDefined();
    expect(properties.tools.items.properties.modality.enum).toEqual([
      "image",
      "video",
      "audio",
      "document",
      "file",
    ]);
  });

  it("tags each catalog tool operation with its section", () => {
    const sectionTag: Record<string, string> = {
      image: "Image",
      video: "Video",
      audio: "Audio",
      pdf: "PDF",
      files: "Files",
    };
    const misses: string[] = [];
    for (const tool of TOOLS) {
      const section = toolSection(tool);
      const path = `/api/v1/tools/${section}/${tool.id}`;
      const op = spec.paths[path]?.post as { tags?: string[] } | undefined;
      if (!op) {
        misses.push(`${path} missing`);
        continue;
      }
      if (!op.tags?.includes(sectionTag[section])) misses.push(`${path} tags ${op.tags}`);
    }
    expect(misses).toEqual([]);
  });

  // The route answers { latest: { version, url } } or { latest: null } (#4585).
  // OpenAPI 3.1 has no `nullable`, so the type is a list.
  it("types the latest-release body as a nullable { version, url } object", () => {
    const ok = spec.paths["/api/v1/admin/latest-release"]?.get?.responses as Record<
      string,
      {
        description: string;
        content: {
          "application/json": {
            schema: { properties: { latest: Record<string, unknown> } };
            example: { latest: unknown };
          };
        };
      }
    >;
    const json = ok["200"].content["application/json"];
    const latest = json.schema.properties.latest;
    expect(latest.type).toEqual(["object", "null"]);
    expect(latest).not.toHaveProperty("nullable");
    expect(latest.required).toEqual(["version", "url"]);
    expect(Object.keys(latest.properties as object).sort()).toEqual(["url", "version"]);
    expect(parseLatestRelease(json.example.latest)).toEqual(json.example.latest);
    expect(ok["200"].description).toMatch(/analytics is off/);
  });

  // The route's .refine rejects fadeInS: 0 with fadeOutS: 0 (#4414), so the
  // settings text must not leave "0-30" reading as 0/0 valid.
  it("documents the fade-audio at-least-one-fade rule", () => {
    const op = spec.paths["/api/v1/tools/audio/fade-audio"]?.post as {
      requestBody: {
        content: {
          "multipart/form-data": {
            schema: { properties: { settings: { description: string } } };
          };
        };
      };
    };
    const settingsDoc =
      op.requestBody.content["multipart/form-data"].schema.properties.settings.description;
    expect(settingsDoc).toMatch(/at least one of `fadeInS` or `fadeOutS` must be above 0/i);
  });

  // The route enforces one image per cell unless cells opt slots out, and
  // reports dropped extras in warnings (#4405, #4919).
  it("documents the collage image count rules and the warnings field", () => {
    const op = spec.paths["/api/v1/tools/image/collage"]?.post as {
      requestBody: {
        content: {
          "multipart/form-data": {
            schema: { properties: { settings: { description: string } } };
            example: { file: string[]; settings: string };
          };
        };
      };
      responses: Record<
        string,
        { content: { "application/json": { schema: Record<string, unknown> } } }
      >;
    };
    const form = op.requestBody.content["multipart/form-data"];
    const settingsDoc = form.schema.properties.settings.description;
    expect(settingsDoc).toMatch(/`imageIndex`.*`-1`/);
    expect(settingsDoc).toContain("INVALID_SETTINGS");

    const example = JSON.parse(form.example.settings) as { templateId?: string };
    expect(example.templateId).toBe("2-h-equal");
    expect(form.example.file).toHaveLength(2);

    const ok = op.responses["200"].content["application/json"].schema as {
      allOf?: Array<{ $ref?: string; properties?: Record<string, unknown> }>;
    };
    expect(ok.allOf?.[0]).toEqual({ $ref: "#/components/schemas/ToolResponse" });
    expect(ok.allOf?.[1]?.properties?.warnings).toMatchObject({
      type: "array",
      items: { type: "string" },
    });
  });

  // The install-type tag is a closed enum. Sharing DEPLOY_MODES keeps the
  // analytics config response and the Sentry scrubber from accepting a value
  // the API spec does not document (or the reverse).
  it("pins the deployMode enum to the shared install-type list", () => {
    const op = spec.paths["/api/v1/config/analytics"]?.get as {
      responses: Record<
        string,
        { content: { "application/json": { schema: { properties: Record<string, unknown> } } } }
      >;
    };
    const deployMode = op.responses["200"].content["application/json"].schema.properties
      .deployMode as { enum: string[] };
    expect(deployMode.enum).toEqual([...DEPLOY_MODES]);
  });

  it("keeps all catalog tool operations in sync with the catalog generator (#4387)", () => {
    const expected = syncOpenApiToolRoutes(rawSpec);
    expect(
      rawSpec === expected,
      "apps/api/src/openapi.yaml drifted from the catalog generator; run `pnpm openapi:generate`",
    ).toBe(true);
  });

  it("keeps TOOL_OPENAPI_OVERRIDES free of unknown catalog tool IDs (#4387)", () => {
    const catalogIds = new Set(TOOLS.map((tool) => tool.id));
    const stale = Object.keys(TOOL_OPENAPI_OVERRIDES).filter((id) => !catalogIds.has(id));
    expect(stale).toEqual([]);
  });

  it("keeps factory tool settings descriptions aligned with Zod schema keys (#4387)", () => {
    const fakeApp = {
      post: () => undefined,
      get: () => undefined,
      delete: () => undefined,
      log: { info: () => undefined },
    } as unknown as FastifyInstance;
    registerToolSet(fakeApp, new Set());

    // Pre-existing route schemas whose HTTP surface splits across sub-routes or
    // predates #4387; every new or edited schema key must appear in OpenAPI.
    const allowedUndocumentedKeys: Record<string, readonly string[]> = {
      "passport-photo": [
        "countryCode",
        "documentType",
        "bgColor",
        "printLayout",
        "adjustX",
        "adjustY",
      ],
      "remove-background": [
        "backgroundType",
        "backgroundColor",
        "gradientColor1",
        "gradientColor2",
        "gradientAngle",
        "blurEnabled",
        "blurIntensity",
        "shadowEnabled",
        "shadowOpacity",
        "outputFormat",
      ],
    };

    const drift: string[] = [];
    for (const tool of TOOLS) {
      if (CONVERSION_PRESET_BY_ID[tool.id] || COMPRESS_PRESET_BY_ID[tool.id]) continue;
      const config = getToolConfig(tool.id);
      if (!config) continue;
      const shape = extractZodObjectShape(config.settingsSchema);
      if (!shape) continue;

      const op = spec.paths[apiToolPath(tool)]?.post as
        | {
            requestBody?: {
              content?: {
                "multipart/form-data"?: {
                  schema?: { properties?: { settings?: { description?: string } } };
                };
              };
            };
          }
        | undefined;
      const desc =
        op?.requestBody?.content?.["multipart/form-data"]?.schema?.properties?.settings
          ?.description ?? "";
      const namedInDoc = new Set([...desc.matchAll(/`([A-Za-z0-9_]+)`/g)].map((m) => m[1]));
      const bullets = [...desc.matchAll(/^- `([A-Za-z0-9_]+)`/gm)].map((m) => m[1]);
      const allowed = new Set(allowedUndocumentedKeys[tool.id] ?? []);

      for (const key of Object.keys(shape)) {
        if (!namedInDoc.has(key) && !allowed.has(key)) {
          drift.push(`${tool.id}: missing setting \`${key}\` in OpenAPI settings description`);
        }
      }
      for (const bullet of bullets) {
        if (!Object.hasOwn(shape, bullet)) {
          drift.push(`${tool.id}: OpenAPI documents unknown setting \`${bullet}\``);
        }
      }
    }
    expect(drift).toEqual([]);
  });

  it("documents every conversion preset source extension in its file description (#6332)", () => {
    const missing: string[] = [];
    for (const tool of TOOLS) {
      const preset = CONVERSION_PRESET_BY_ID[tool.id];
      if (!preset) continue;
      const op = spec.paths[apiToolPath(tool)]?.post as
        | {
            requestBody?: {
              content?: {
                "multipart/form-data"?: {
                  schema?: {
                    properties?: {
                      file?: { description?: string; items?: { description?: string } };
                    };
                  };
                };
              };
            };
          }
        | undefined;
      const file = op?.requestBody?.content?.["multipart/form-data"]?.schema?.properties?.file;
      const description = file?.description ?? file?.items?.description ?? "";
      for (const ext of preset.sourceInputs) {
        const escaped = ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (!new RegExp(`${escaped}(?![A-Za-z0-9])`).test(description)) {
          missing.push(`${tool.id}: extension \`${ext}\` missing from OpenAPI file description`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
