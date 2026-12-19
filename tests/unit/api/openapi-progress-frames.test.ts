// The progress frame schemas and the REST guide must describe the failure
// fields the route actually emits, and the guide must say the stream needs
// auth (#2207). The 20 localized specs are regenerated through the API i18n
// adapter, so their descriptions and stamps are pinned here too.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { makeApiSpecAdapter, proseFields } from "../../../scripts/i18n/adapters/api-spec.mjs";
import {
  buildSourceText,
  fmGet,
  splitFrontmatter,
  stripI18nFrontmatter,
} from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

const root = join(__dirname, "../../..");
const specDir = join(root, "apps/api/src");

interface FrameProperty {
  description?: string;
}

interface ProgressSpec {
  paths: Record<
    string,
    {
      get: {
        description?: string;
        responses: Record<
          string,
          {
            description?: string;
            content: Record<
              string,
              {
                schema: {
                  oneOf: Array<{
                    title?: string;
                    properties?: Record<string, FrameProperty & { enum?: string[] }>;
                  }>;
                };
              }
            >;
          }
        >;
      };
    }
  >;
  "x-i18n"?: {
    entries: Record<string, { sourceHash: string; outputHash: string; stale?: boolean }>;
  };
}

const loadSpec = (file: string) => load(readFileSync(join(specDir, file), "utf8")) as ProgressSpec;

const progressFrameSchemas = (spec: ProgressSpec) => {
  const response = spec.paths["/api/v1/jobs/{jobId}/progress"]?.get?.responses?.["200"];
  const oneOf = response?.content?.["text/event-stream"]?.schema?.oneOf ?? [];
  const single = oneOf.find((frame) => frame.title === "Single-file progress frame");
  const batch = oneOf.find((frame) => frame.title === "Batch progress frame");
  return { response, single, batch };
};

const english = loadSpec("openapi.yaml");
const localeSpecs = readdirSync(specDir)
  .filter((file) => /^openapi\..+\.yaml$/.test(file))
  .sort();

describe("progress frame failure fields in the English spec (#2207)", () => {
  it("documents code, details, httpStatus, and result on the single-file frame", () => {
    const { single } = progressFrameSchemas(english);
    const properties = single?.properties ?? {};
    for (const field of ["code", "details", "httpStatus", "result"]) {
      expect(properties[field], field).toBeDefined();
      expect(properties[field]?.description, `${field} description`).toBeTruthy();
    }
    expect(properties.code?.description).toContain("ENGINE_UNAVAILABLE");
    expect(properties.code?.description).toContain("synchronous HTTP error reply");
    expect(properties.httpStatus?.description).toContain("413");
  });

  it("documents code, details, and result on the batch frame", () => {
    const { batch } = progressFrameSchemas(english);
    const properties = batch?.properties ?? {};
    for (const field of ["code", "details", "result"]) {
      expect(properties[field], field).toBeDefined();
      expect(properties[field]?.description, `${field} description`).toBeTruthy();
    }
    expect(properties.code?.description).toContain("ENGINE_UNAVAILABLE");
    expect(properties.code?.description).toContain("synchronous HTTP error reply");
    expect(properties.details?.description).toContain("blank-name errors entry");
  });

  it("names the failure fields in the stream response description", () => {
    const { response } = progressFrameSchemas(english);
    for (const field of ["code", "details", "httpStatus", "result"]) {
      expect(response?.description).toContain(field);
    }
  });
});

describe("localized progress frame descriptions (#2207)", () => {
  it("covers all 20 non-English specs", () => {
    expect(localeSpecs).toHaveLength(20);
  });

  it.each(localeSpecs)("%s carries the failure fields and fresh translation stamps", (file) => {
    const localized = loadSpec(file);
    const entryId = (field: string, index: number) =>
      `ptr:/paths/~1api~1v1~1jobs~1{jobId}~1progress/get/responses/200/content/text~1event-stream/schema/oneOf/${index}/properties/${field}/description`;

    const single = progressFrameSchemas(localized).single;
    const batch = progressFrameSchemas(localized).batch;

    for (const field of ["code", "details", "httpStatus", "result"]) {
      expect(single?.properties?.[field], `${file} single ${field}`).toBeDefined();
    }
    for (const field of ["code", "details", "result"]) {
      expect(batch?.properties?.[field], `${file} batch ${field}`).toBeDefined();
    }

    const ids = [
      entryId("code", 0),
      entryId("details", 0),
      entryId("httpStatus", 0),
      entryId("code", 1),
      entryId("details", 1),
      entryId("result", 1),
      "ptr:/paths/~1api~1v1~1jobs~1{jobId}~1progress/get/responses/200/description",
    ];
    const stamps = localized["x-i18n"]?.entries ?? {};
    const englishProse = new Map(proseFields(english));
    const localizedProse = new Map(proseFields(localized));
    for (const id of ids) {
      const stamp = stamps[id];
      expect(stamp, `${file} ${id}`).toBeDefined();
      expect(stamp.stale, `${file} ${id} stale`).toBeUndefined();
      expect(stamp.sourceHash, `${file} ${id} sourceHash`).toBe(hash(englishProse.get(id) ?? ""));
      expect(stamp.outputHash, `${file} ${id} outputHash`).toBe(hash(localizedProse.get(id) ?? ""));
    }
  });
});

describe("REST guide progress tracking (#2207)", () => {
  const englishDoc = readFileSync(join(root, "apps/docs/api/rest.md"), "utf8");

  it("says the progress stream requires authentication", () => {
    expect(englishDoc).toContain("The stream needs authentication like any other endpoint");
    expect(englishDoc).toContain('-H "Authorization: Bearer <token>"');
  });

  it("shows a failed batch frame with the shared code and details", () => {
    expect(englishDoc).toContain('"status":"failed"');
    expect(englishDoc).toContain('"code":"ENGINE_UNAVAILABLE"');
    expect(englishDoc).toContain('"details":"Check FFMPEG_PATH"');
    expect(englishDoc).toContain('"result":{"downloadUrl"');
  });

  it("keeps every localized copy in step with the English source", () => {
    const sourceHash = hash(buildSourceText(englishDoc));
    const docLocales = readdirSync(join(root, "apps/docs"))
      .filter((entry) =>
        /^(ar|de|es|fr|hi|id|it|ja|ko|nl|pl|pt-BR|ru|sv|th|tr|uk|vi|zh-CN|zh-TW)$/.test(entry),
      )
      .sort();
    expect(docLocales).toHaveLength(20);

    for (const locale of docLocales) {
      const text = readFileSync(join(root, "apps/docs", locale, "api/rest.md"), "utf8");
      const { fm } = splitFrontmatter(text);
      expect(fmGet(fm, "i18n_source_hash"), `${locale} sourceHash`).toBe(sourceHash);
      expect(fmGet(fm, "i18n_stale"), `${locale} stale`).toBeUndefined();
      expect(fmGet(fm, "i18n_output_hash"), `${locale} outputHash`).toBe(
        hash(stripI18nFrontmatter(text)),
      );
      expect(text, `${locale} failed frame`).toContain('"code":"ENGINE_UNAVAILABLE"');
    }
  });
});

describe("API i18n adapter round-trips the new descriptions (#2207)", () => {
  it("renders localized prose ids for the new fields", async () => {
    const adapter = makeApiSpecAdapter({ dir: specDir });
    const units = await adapter.extract();
    const ids = new Set(units.map((unit) => unit.id));
    expect(
      ids.has(
        "ptr:/paths/~1api~1v1~1jobs~1{jobId}~1progress/get/responses/200/content/text~1event-stream/schema/oneOf/1/properties/code/description",
      ),
    ).toBe(true);
  });
});

describe("canceled batch status split in OpenAPI (#6212)", () => {
  const opIds = [
    "paths./api/v1/jobs/{jobId}.get.description",
    "paths./api/v1/jobs/{jobId}/progress.get.description",
  ];

  it("documents the terminal completed frame for canceled batches on both operations", () => {
    const statusDesc = english.paths["/api/v1/jobs/{jobId}"]?.get?.description ?? "";
    const progressDesc = english.paths["/api/v1/jobs/{jobId}/progress"]?.get?.description ?? "";
    expect(statusDesc).toContain("`completed`");
    expect(statusDesc).toContain("partial ZIP");
    expect(progressDesc).toContain("`completed`");
    expect(progressDesc).toContain("partial ZIP");
    expect(progressDesc).toContain("GET /api/v1/jobs/{jobId}");
    const { batch } = progressFrameSchemas(english);
    expect(batch?.properties?.status?.enum).toEqual(["processing", "completed", "failed"]);
  });

  it.each(localeSpecs)("%s translates both job descriptions with current stamps", (file) => {
    const localized = loadSpec(file);
    const stamps = localized["x-i18n"]?.entries ?? {};
    const englishProse = new Map(proseFields(english));
    const localizedProse = new Map(proseFields(localized));
    for (const id of opIds) {
      const stamp = stamps[id];
      const translated = localizedProse.get(id) ?? "";
      expect(stamp, `${file} ${id}`).toBeDefined();
      expect(stamp.stale, `${file} ${id} stale`).toBeUndefined();
      expect(stamp.sourceHash, `${file} ${id} sourceHash`).toBe(hash(englishProse.get(id) ?? ""));
      expect(stamp.outputHash, `${file} ${id} outputHash`).toBe(hash(translated));
      expect(translated, `${file} ${id} translated`).not.toBe(englishProse.get(id));
      expect(translated, `${file} ${id} mentions completed`).toContain("`completed`");
    }
  });
});
