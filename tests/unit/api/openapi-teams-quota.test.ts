/**
 * POST /api/v1/teams accepts { name, storageQuota?, retentionHours? } and its
 * 201 plus GET /api/v1/teams return both quota fields (#2045). The spec is what
 * a generated client reads, so both fields have to be documented on the request
 * and on both responses, in the English copy and in every translated copy.
 *
 * The types mirror createTeamSchema in apps/api/src/routes/teams.ts: nullable
 * positive integers, storageQuota up to MAX_SAFE_INTEGER and retentionHours up
 * to the Postgres integer ceiling. tests/unit/api/teams-route.test.ts pins the
 * route schema to those same bounds.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((code) => code !== "en");
const FIELDS = ["storageQuota", "retentionHours"] as const;

const EXPECTED_TYPE = {
  storageQuota: {
    type: ["integer", "null"],
    minimum: 1,
    maximum: Number.MAX_SAFE_INTEGER,
  },
  retentionHours: {
    type: ["integer", "null"],
    minimum: 1,
    maximum: 2_147_483_647,
  },
} as const;

interface Property {
  type?: unknown;
  minimum?: number;
  maximum?: number;
  description?: string;
  items?: { properties?: Record<string, Property> };
}

interface Schema {
  properties?: Record<string, Property>;
  required?: string[];
}

interface MediaType {
  schema?: Schema;
}

interface Operation {
  requestBody?: { content?: Record<string, MediaType> };
  responses?: Record<string, { content?: Record<string, MediaType> }>;
}

interface PathItem {
  get?: Operation;
  post?: Operation;
}

interface Stamp {
  sourceHash: string;
  outputHash: string;
  stale?: boolean;
}

interface Spec {
  paths?: Record<string, PathItem>;
  "x-i18n"?: { entries?: Record<string, Stamp> };
}

function readSpec(file: string): Spec {
  return load(readFileSync(path.join(SPEC_DIR, file), "utf8")) as Spec;
}

function teamPath(spec: Spec): PathItem {
  const item = spec.paths?.["/api/v1/teams"];
  if (!item) throw new Error("spec has no /api/v1/teams");
  return item;
}

function postRequestBody(spec: Spec): Record<string, Property> {
  const properties =
    teamPath(spec).post?.requestBody?.content?.["application/json"]?.schema?.properties;
  if (!properties) throw new Error("POST /api/v1/teams has no JSON request schema");
  return properties;
}

function postCreated(spec: Spec): Record<string, Property> {
  const properties =
    teamPath(spec).post?.responses?.["201"]?.content?.["application/json"]?.schema?.properties;
  if (!properties) throw new Error("POST /api/v1/teams has no 201 JSON response schema");
  return properties;
}

function getListItem(spec: Spec): Record<string, Property> {
  const properties =
    teamPath(spec).get?.responses?.["200"]?.content?.["application/json"]?.schema?.properties?.teams
      ?.items?.properties;
  if (!properties) throw new Error("GET /api/v1/teams has no 200 list item schema");
  return properties;
}

const english = readSpec("openapi.yaml");
const englishPostBody = postRequestBody(english);

// The pointer ids the API i18n adapter uses for each property description.
const LOCATIONS = {
  "POST request": {
    properties: postRequestBody,
    ids: {
      storageQuota:
        "ptr:/paths/~1api~1v1~1teams/post/requestBody/content/application~1json/schema/properties/storageQuota/description",
      retentionHours:
        "ptr:/paths/~1api~1v1~1teams/post/requestBody/content/application~1json/schema/properties/retentionHours/description",
    },
  },
  "201 response": {
    properties: postCreated,
    ids: {
      storageQuota:
        "ptr:/paths/~1api~1v1~1teams/post/responses/201/content/application~1json/schema/properties/storageQuota/description",
      retentionHours:
        "ptr:/paths/~1api~1v1~1teams/post/responses/201/content/application~1json/schema/properties/retentionHours/description",
    },
  },
  "GET list item": {
    properties: getListItem,
    ids: {
      storageQuota:
        "ptr:/paths/~1api~1v1~1teams/get/responses/200/content/application~1json/schema/properties/teams/items/properties/storageQuota/description",
      retentionHours:
        "ptr:/paths/~1api~1v1~1teams/get/responses/200/content/application~1json/schema/properties/teams/items/properties/retentionHours/description",
    },
  },
} as const;

const ENGLISH_DESCRIPTION = {
  storageQuota: englishPostBody.storageQuota?.description ?? "",
  retentionHours: englishPostBody.retentionHours?.description ?? "",
} as const;

describe("POST /api/v1/teams in the API reference (#2045)", () => {
  it("accepts both quota fields as optional, alongside the name", () => {
    const schema = teamPath(english).post?.requestBody?.content?.["application/json"]?.schema;
    expect(Object.keys(postRequestBody(english)).sort()).toEqual([
      "name",
      "retentionHours",
      "storageQuota",
    ]);
    expect(schema?.required).toEqual(["name"]);
  });

  it("documents the two fields with the types the route schema accepts", () => {
    const properties = postRequestBody(english);
    for (const field of FIELDS) {
      expect(properties[field]).toMatchObject(EXPECTED_TYPE[field]);
    }
  });

  it("says what unit the quotas use and what null does", () => {
    const properties = postRequestBody(english);
    expect(properties.storageQuota.description).toMatch(/bytes/);
    expect(properties.storageQuota.description).toMatch(/null removes/);
    expect(properties.retentionHours.description).toMatch(/hours/i);
    expect(properties.retentionHours.description).toMatch(/FILE_MAX_AGE_HOURS/);
  });
});

describe("team responses in the API reference (#2045)", () => {
  it.each([
    ["201 response", postCreated],
    ["GET list item", getListItem],
  ] as const)("documents both quota fields on the %s", (_label, properties) => {
    const found = properties(english);
    for (const field of FIELDS) {
      expect(found[field]).toMatchObject(EXPECTED_TYPE[field]);
    }
  });
});

describe("translated team specs (#2045)", () => {
  it.each(LOCALES)("%s documents both quota fields on every operation", (locale) => {
    const spec = readSpec(`openapi.${locale}.yaml`);
    const stamps = spec["x-i18n"]?.entries;
    for (const [surface, location] of Object.entries(LOCATIONS)) {
      const properties = location.properties(spec);
      for (const field of FIELDS) {
        const where = `${locale} ${surface} ${field}`;
        expect(properties[field], where).toMatchObject(EXPECTED_TYPE[field]);
        const stamp = stamps?.[location.ids[field]];
        expect(stamp, `${where} stamp`).toBeDefined();
        expect(stamp?.sourceHash, `${where} sourceHash`).toBe(hash(ENGLISH_DESCRIPTION[field]));
        expect(stamp?.outputHash, `${where} outputHash`).toBe(
          hash(properties[field].description ?? ""),
        );
        expect(stamp?.stale, `${where} stale`).toBeUndefined();
      }
    }
  });
});
