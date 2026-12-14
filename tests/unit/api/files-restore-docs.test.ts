/**
 * POST /api/v1/files/restore and the FILE_RESTORED audit event are public
 * surface since #5436, so the API reference, the REST guide, and the users
 * guide have to document them (#6020): in English, in every translated copy,
 * and with the same one hour window the trash purge uses.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import { proseFields } from "../../../scripts/i18n/adapters/api-spec.mjs";
import {
  buildSourceText,
  fmGet,
  splitFrontmatter,
  stripI18nFrontmatter,
} from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const ROUTE = "/api/v1/files/restore";
const SUMMARY_ID = `paths.${ROUTE}.post.summary`;
const LOCALES = SUPPORTED_LOCALES.map((l) => l.code).filter((code) => code !== "en");

interface Media {
  schema?: Record<string, unknown>;
  example?: unknown;
}
interface Operation {
  operationId?: string;
  summary?: string;
  description?: string;
  security?: unknown[];
  requestBody?: { required?: boolean; content?: Record<string, Media> };
  responses?: Record<
    string,
    {
      description?: string;
      content?: Record<string, Media & { example?: Record<string, unknown> }>;
    }
  >;
}
interface Spec {
  paths: Record<string, { post?: Operation; delete?: Operation }>;
}

const readSpec = (file: string): Spec =>
  load(readFileSync(path.join(SPEC_DIR, file), "utf8")) as Spec;

const errorBody = (ref: string) => ({
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});

const routeProse = (spec: unknown): [string, string][] =>
  proseFields(spec).filter(([id]: [string, string]) => id.startsWith(`paths.${ROUTE}.`));

describe(`POST ${ROUTE} in the API reference (#6020)`, () => {
  const english = () => readSpec("openapi.yaml");

  it("is a Files operation that declares its own security", () => {
    const op = english().paths[ROUTE]?.post;
    expect(op?.operationId).toBe("restoreFiles");
    expect(op).toMatchObject({ tags: ["Files"], security: [{ bearerAuth: [] }] });
  });

  it("takes a required body of at least one file id", () => {
    const op = english().paths[ROUTE]?.post;
    expect(op?.requestBody?.required).toBe(true);
    expect(op?.requestBody?.content?.["application/json"]?.schema).toMatchObject({
      type: "object",
      required: ["ids"],
      properties: { ids: { type: "array", minItems: 1, items: { type: "string" } } },
    });
  });

  it("answers how many records were restored, with an example", () => {
    const ok = english().paths[ROUTE]?.post?.responses?.["200"];
    expect(ok?.content?.["application/json"]?.schema).toMatchObject({
      type: "object",
      properties: { restored: { type: "integer" } },
    });
    expect(ok?.content?.["application/json"]?.example).toEqual({ restored: 1 });
  });

  it("documents every error status the route returns", () => {
    const responses = english().paths[ROUTE]?.post?.responses ?? {};
    expect(responses["400"]).toMatchObject(errorBody("Error"));
    expect(responses["401"]).toMatchObject(errorBody("UnauthorizedError"));
    expect(responses["403"]).toMatchObject(errorBody("ForbiddenError"));
    expect(responses["413"]).toMatchObject(errorBody("Error"));
    expect(
      responses["413"]?.content?.["application/json"]?.example,
      "the quota refusal names its code",
    ).toMatchObject({ code: "STORAGE_QUOTA_EXCEEDED" });
    expect(responses["429"]).toEqual({ $ref: "#/components/responses/RateLimited" });
  });

  it("tells bulk delete readers that a deleted file is restorable for one hour", () => {
    const description = english().paths["/api/v1/files"]?.delete?.description ?? "";
    expect(description).toMatch(/one hour/);
    expect(description).toContain(ROUTE);
  });

  it.each(LOCALES)("%s prose was translated from the current English", (locale) => {
    const spec = readSpec(`openapi.${locale}.yaml`) as Spec & {
      "x-i18n": {
        entries: Record<string, { sourceHash: string; outputHash: string; stale?: boolean }>;
      };
    };
    const translated = new Map(routeProse(spec));
    const englishProse = routeProse(english());
    expect(englishProse.length).toBeGreaterThan(0);
    for (const [id, text] of englishProse) {
      const stamp = spec["x-i18n"].entries[id];
      expect(stamp, id).toBeDefined();
      expect(stamp.sourceHash, id).toBe(hash(text));
      expect(stamp.outputHash, id).toBe(hash(translated.get(id) ?? ""));
      expect(stamp.stale, id).toBeUndefined();
    }
    expect(translated.get(SUMMARY_ID)).not.toBe(english().paths[ROUTE]?.post?.summary);
  });
});

function filesTableRows(relPath: string): string[] {
  const doc = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
  return doc.split("\n").filter((line) => /^\| `[A-Z]+` \| `\/api\/v1\/files[`/]/.test(line));
}

describe(`POST ${ROUTE} in the REST guide (#6020)`, () => {
  const downloadRow = (rows: string[]) =>
    rows.findIndex((row) => row.startsWith("| `POST` | `/api/v1/files/download` |"));
  const restoreRow = (rows: string[]) =>
    rows.findIndex((row) => row.startsWith(`| \`POST\` | \`${ROUTE}\` |`));

  it("lists the route after the bulk download row in English", () => {
    const rows = filesTableRows("api/rest.md");
    expect(restoreRow(rows)).toBe(downloadRow(rows) + 1);
    expect(rows[restoreRow(rows)]).toContain("`{ ids: [...] }`");
  });

  it.each(LOCALES)("%s lists the route after the bulk download row, translated", (locale) => {
    const rows = filesTableRows(`${locale}/api/rest.md`);
    const english = filesTableRows("api/rest.md");
    expect(restoreRow(rows)).toBe(downloadRow(rows) + 1);
    expect(rows[restoreRow(rows)]).toContain("`{ ids: [...] }`");
    expect(rows[restoreRow(rows)]).not.toBe(english[restoreRow(english)]);
  });
});

function auditFilesRow(relPath: string): string | undefined {
  const doc = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
  return doc.split("\n").find((line) => /^\| `FILE_UPLOADED`/.test(line));
}

describe("FILE_RESTORED in the users guide audit table (#6020)", () => {
  it("lists the event next to upload and delete in English", () => {
    expect(auditFilesRow("guide/users-roles.md")).toContain("`FILE_RESTORED`");
  });

  it.each(LOCALES)("%s lists the event and is stamped from the current English", (locale) => {
    const relPath = "guide/users-roles.md";
    const row = auditFilesRow(`${locale}/${relPath}`);
    expect(row, `${locale} audit row`).toContain("`FILE_RESTORED`");

    const english = readFileSync(path.join(DOCS_DIR, relPath), "utf8");
    const text = readFileSync(path.join(DOCS_DIR, locale, relPath), "utf8");
    const { fm } = splitFrontmatter(text);
    expect(fmGet(fm, "i18n_source_hash"), `${locale} sourceHash`).toBe(
      hash(buildSourceText(english)),
    );
    expect(fmGet(fm, "i18n_stale"), `${locale} stale`).toBeUndefined();
    expect(fmGet(fm, "i18n_output_hash"), `${locale} outputHash`).toBe(
      hash(stripI18nFrontmatter(text)),
    );
  });
});

describe("the REST guide stays in step with the English source (#6020)", () => {
  it("stamps every localized rest guide with the current English hash", () => {
    const english = readFileSync(path.join(DOCS_DIR, "api/rest.md"), "utf8");
    const sourceHash = hash(buildSourceText(english));
    const docLocales = readdirSync(DOCS_DIR)
      .filter((entry) =>
        /^(ar|de|es|fr|hi|id|it|ja|ko|nl|pl|pt-BR|ru|sv|th|tr|uk|vi|zh-CN|zh-TW)$/.test(entry),
      )
      .sort();
    expect(docLocales).toHaveLength(20);
    for (const locale of docLocales) {
      const text = readFileSync(path.join(DOCS_DIR, locale, "api/rest.md"), "utf8");
      const { fm } = splitFrontmatter(text);
      expect(fmGet(fm, "i18n_source_hash"), `${locale} sourceHash`).toBe(sourceHash);
      expect(fmGet(fm, "i18n_stale"), `${locale} stale`).toBeUndefined();
      expect(fmGet(fm, "i18n_output_hash"), `${locale} outputHash`).toBe(
        hash(stripI18nFrontmatter(text)),
      );
    }
  });
});
