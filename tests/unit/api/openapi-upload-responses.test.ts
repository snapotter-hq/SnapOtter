/**
 * Routes that read a multipart upload answer a file over the size limit with
 * 413 (#1280, #1341). The API reference has to say so (#1422): in the
 * English spec, in every translated copy (the English spec with translated
 * prose, rebuilt by scripts/i18n; one left behind documents old responses),
 * and in /llms-full.txt, which prints each response's description.
 *
 * The same upload routes answer 503 when the server cannot store the upload or
 * result, or cannot run a decoder, ffprobe, or qpdf (#1655). One shared
 * response documents both kinds of `code`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { apiToolPath, SUPPORTED_LOCALES, TOOLS } from "@snapotter/shared";
import Fastify from "fastify";
import { load } from "js-yaml";
import { describe, expect, it, vi } from "vitest";
import { proseFields, setProseField } from "../../../scripts/i18n/adapters/api-spec.mjs";

vi.mock("../../../apps/api/src/config.js", () => ({
  env: { BASE_PATH: "", RATE_LIMIT_PER_MIN: 0 },
}));

import { docsRoutes } from "../../../apps/api/src/routes/docs.js";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const DOCS_DIR = path.resolve(import.meta.dirname, "../../../apps/docs");
const METHODS = ["get", "post", "put", "patch", "delete"] as const;
const SHARED_413 = { $ref: "#/components/responses/PayloadTooLarge" };
const SHARED_503 = { $ref: "#/components/responses/ServiceUnavailable" };

// Multipart routes that answer 503 with their own description instead of the
// shared one, because the failure is narrower than "storage or engine".
const OWN_503 = ["POST /api/v1/tools/image/ocr", "POST /api/v1/tools/pdf/ocr-pdf"];

// Routes whose 413 isn't just MAX_UPLOAD_SIZE_MB: OCR caps it at 512 MiB (and
// so do the pipeline and batch routes for OCR input), the library also answers
// 413 for the storage quota, and feature import has its own 20 GiB limit. Each
// documents its own.
const OWN_413 = [
  "POST /api/v1/admin/features/import",
  "POST /api/v1/files/save-result",
  "POST /api/v1/files/upload",
  "POST /api/v1/pipeline/batch",
  "POST /api/v1/pipeline/execute",
  "POST /api/v1/tools/image/ocr",
  "POST /api/v1/tools/pdf/ocr-pdf",
  "POST /api/v1/tools/{section}/{toolId}/batch",
];

// Multipart routes that don't answer 413 yet, so the reference mustn't say
// they do. Drop an entry, and add the 413, with its fix.
const NO_413: Record<string, string> = {};

// Catalog tools that make something from settings or a JSON body alone, so
// take no upload.
const NO_UPLOAD_TOOLS = [
  "aspect-ratio-calculator",
  "barcode-generate",
  "base64",
  "convert-case",
  "html-to-image",
  "passport-photo",
  "proportion-calculator",
  "qr-generate",
];

// Non-upload tool POSTs that write to object storage through putObject and
// answer with the shared ServiceUnavailable 503 on a storage fault (#5837).
const NO_UPLOAD_STORING_SHARED_503 = [
  "POST /api/v1/tools/image/barcode-generate",
  "POST /api/v1/tools/image/passport-photo/generate",
  "POST /api/v1/tools/image/qr-generate",
];

// Non-upload storing tool POSTs whose 503 also documents a route-specific
// unavailability reason alongside the storage codes (#5837).
const NO_UPLOAD_STORING_OWN_503 = ["POST /api/v1/tools/image/html-to-image"];

// Non-upload tool POSTs that return JSON directly without writing to object
// storage, so they carry neither the shared upload 413 nor a storage 503.
const NO_UPLOAD_JSON_ONLY_ROUTES = [
  "POST /api/v1/tools/files/base64",
  "POST /api/v1/tools/files/convert-case",
  "POST /api/v1/tools/files/proportion-calculator",
  "POST /api/v1/tools/image/aspect-ratio-calculator",
  "POST /api/v1/tools/image/passport-photo",
  "POST /api/v1/tools/pdf/sign-pdf/handoff",
];

// Multipart routes whose bytes go to Redis or memory instead of object
// storage, so neither a storage fault nor an engine fault can answer 503.
const NO_STORAGE_503 = ["POST /api/v1/sign-pdf-handoff/{token}/signature"];

const STORAGE_503_CODES = [
  "workspace-cap",
  "disk-free-floor",
  "storage-full",
  "storage-not-writable",
  "storage-write-failed",
  "storage-unavailable",
] as const;

interface Operation {
  requestBody?: { content?: Record<string, unknown> };
  responses?: Record<string, unknown>;
}
interface Spec {
  paths: Record<string, Partial<Record<(typeof METHODS)[number], Operation>>>;
  components?: { responses?: Record<string, { description?: string }> };
  "x-i18n"?: unknown;
}

function readSpec(file: string): Spec {
  return load(readFileSync(path.join(SPEC_DIR, file), "utf8")) as Spec;
}

function multipartOperations(spec: Spec): Array<{ id: string; op: Operation }> {
  const out: Array<{ id: string; op: Operation }> = [];
  for (const [p, methods] of Object.entries(spec.paths)) {
    for (const method of METHODS) {
      const op = methods[method];
      if (op?.requestBody?.content?.["multipart/form-data"]) {
        out.push({ id: `${method.toUpperCase()} ${p}`, op });
      }
    }
  }
  return out;
}

function nonMultipartToolPosts(spec: Spec): Array<{ id: string; op: Operation }> {
  const out: Array<{ id: string; op: Operation }> = [];
  for (const [p, methods] of Object.entries(spec.paths)) {
    if (!p.startsWith("/api/v1/tools/")) continue;
    const op = methods.post;
    if (op && !op.requestBody?.content?.["multipart/form-data"]) {
      out.push({ id: `POST ${p}`, op });
    }
  }
  return out;
}

const english = readSpec("openapi.yaml");

describe("upload responses in the API reference (#1422)", () => {
  it("defines the shared over-limit response", () => {
    expect(english.components?.responses?.PayloadTooLarge?.description).toMatch(
      /MAX_UPLOAD_SIZE_MB/,
    );
  });

  it("documents a 413 on every operation that reads a multipart upload", () => {
    const operations = multipartOperations(english);
    expect(operations.length).toBeGreaterThan(250);
    const missing = operations.filter(({ op }) => !op.responses?.["413"]);
    expect(missing.map(({ id }) => id).sort()).toEqual(Object.keys(NO_413).sort());
  });

  it("uses the shared 413 everywhere but the routes with limits of their own", () => {
    const own = multipartOperations(english)
      .filter(({ id }) => !(id in NO_413))
      .filter(({ op }) => !isDeepStrictEqual(op.responses?.["413"], SHARED_413))
      .map(({ id }) => id)
      .sort();
    expect(own).toEqual(OWN_413);
  });

  it("documents every catalog tool's POST as a multipart upload", () => {
    // A tool route documented without its multipart body would slip past the
    // 413 checks above, which only see multipart operations.
    const notUploads = TOOLS.filter((tool) => {
      const op = english.paths[apiToolPath(tool.id)]?.post;
      return !op?.requestBody?.content?.["multipart/form-data"];
    }).map((tool) => tool.id);
    expect(notUploads.sort()).toEqual(NO_UPLOAD_TOOLS);
  });

  it("omits the shared upload 413 from non-upload tool POSTs (#5837)", () => {
    const withShared413 = nonMultipartToolPosts(english)
      .filter(({ op }) => isDeepStrictEqual(op.responses?.["413"], SHARED_413))
      .map(({ id }) => id)
      .sort();
    expect(withShared413).toEqual([]);
  });

  it("keeps every translated copy identical to the English spec apart from its prose", () => {
    const expectedFiles = SUPPORTED_LOCALES.filter((l) => l.code !== "en")
      .map((l) => `openapi.${l.code}.yaml`)
      .sort();
    const files = readdirSync(SPEC_DIR)
      .filter((f) => /^openapi\.[A-Za-z-]+\.yaml$/.test(f))
      .sort();
    expect(files).toEqual(expectedFiles);

    const englishProse = proseFields(english);
    for (const file of files) {
      const translated = readSpec(file);
      delete translated["x-i18n"];
      for (const [id, text] of englishProse) setProseField(translated, id, text);
      const drift = Object.keys({ ...english, ...translated }).flatMap((key) => {
        if (key !== "paths") {
          const k = key as keyof Spec;
          return isDeepStrictEqual(translated[k], english[k]) ? [] : [key];
        }
        const paths = new Set([...Object.keys(english.paths), ...Object.keys(translated.paths)]);
        return [...paths].filter((p) => !isDeepStrictEqual(translated.paths[p], english.paths[p]));
      });
      expect(drift, `${file} is behind openapi.yaml; rebuild it`).toEqual([]);
    }
  });

  it("prints a description for every response in /llms-full.txt", async () => {
    const app = Fastify();
    await app.register(docsRoutes);
    const res = await app.inject({ method: "GET", url: "/llms-full.txt" });
    await app.close();
    expect(res.statusCode).toBe(200);

    // "- `413`: <description>", one line per documented response.
    const responseLines = res.body.split("\n").filter((line) => /^- `\d{3}`: \S/.test(line));
    expect(responseLines.length).toBeGreaterThan(1000);
    expect(responseLines.filter((line) => /^- `\d{3}`:\s*$/.test(line))).toEqual([]);

    const resize = res.body.split("### POST /api/v1/tools/image/resize ")[1]?.split("\n### ")[0];
    expect(resize).toMatch(/^- `413`: .*MAX_UPLOAD_SIZE_MB/m);
    expect(resize).toMatch(/^- `503`: .*ENGINE_UNAVAILABLE/m);
  });
});

describe("storage and engine 503 in the API reference (#1655)", () => {
  it("defines the shared unavailable response with both kinds of code", () => {
    const description = english.components?.responses?.ServiceUnavailable?.description ?? "";
    for (const code of [
      "workspace-cap",
      "disk-free-floor",
      "storage-full",
      "storage-not-writable",
      "storage-write-failed",
      "storage-unavailable",
      "ENGINE_UNAVAILABLE",
    ]) {
      expect(description).toContain(code);
    }
    expect(description).toMatch(/Retry/);
  });

  it("documents a 503 on every operation that reads a multipart upload", () => {
    const operations = multipartOperations(english).filter(
      ({ id }) => !NO_STORAGE_503.includes(id),
    );
    const missing = operations.filter(({ op }) => !op.responses?.["503"]);
    expect(missing.map(({ id }) => id).sort()).toEqual([]);
  });

  it("uses the shared 503 everywhere but the routes with their own", () => {
    const own = multipartOperations(english)
      .filter(({ op }) => op.responses?.["503"] !== undefined)
      .filter(({ op }) => !isDeepStrictEqual(op.responses?.["503"], SHARED_503))
      .map(({ id }) => id)
      .sort();
    expect(own).toEqual(OWN_503);
  });

  it("classifies every non-upload tool POST and documents 503 only on routes that store (#5837)", () => {
    const nonUploads = nonMultipartToolPosts(english);
    expect(nonUploads.map(({ id }) => id).sort()).toEqual(
      [
        ...NO_UPLOAD_STORING_SHARED_503,
        ...NO_UPLOAD_STORING_OWN_503,
        ...NO_UPLOAD_JSON_ONLY_ROUTES,
      ].sort(),
    );

    const byId = new Map(nonUploads.map(({ id, op }) => [id, op]));

    for (const id of NO_UPLOAD_STORING_SHARED_503) {
      expect(byId.get(id)?.responses?.["503"], id).toEqual(SHARED_503);
    }

    for (const id of NO_UPLOAD_STORING_OWN_503) {
      const resp = byId.get(id)?.responses?.["503"] as { description?: string } | undefined;
      expect(resp, id).toBeDefined();
      expect(resp?.description, id).toContain("BROWSER_NOT_AVAILABLE");
      expect(resp?.description, `${id} missing BROWSER_CRASHED`).toContain("BROWSER_CRASHED");
      for (const code of STORAGE_503_CODES) {
        expect(resp?.description, `${id} missing ${code}`).toContain(code);
      }
      expect(resp?.description, id).toMatch(/Retry/);
    }

    for (const id of NO_UPLOAD_JSON_ONLY_ROUTES) {
      expect(byId.get(id)?.responses?.["503"], `${id} should not document 503`).toBeUndefined();
      expect(byId.get(id)?.responses?.["413"], `${id} should not document 413`).toBeUndefined();
    }
  });

  it("lists the storage and engine 503 in the REST guide's error table, in every locale", () => {
    const row = (locale?: string) => {
      const file = path.join(DOCS_DIR, ...(locale ? [locale] : []), "api/rest.md");
      return readFileSync(file, "utf8")
        .split("\n")
        .find((line) => line.startsWith("| 503 |"));
    };
    const englishRow = row() ?? "";
    for (const code of [
      "workspace-cap",
      "disk-free-floor",
      "storage-full",
      "storage-not-writable",
      "storage-write-failed",
      "storage-unavailable",
      "ENGINE_UNAVAILABLE",
    ]) {
      expect(englishRow).toContain(`\`${code}\``);
    }
    expect(englishRow).toMatch(/Retry/);
    for (const locale of SUPPORTED_LOCALES.filter((l) => l.code !== "en")) {
      expect(row(locale.code), `${locale.code} rest.md has no 503 row`).toBeDefined();
    }
  });
});
