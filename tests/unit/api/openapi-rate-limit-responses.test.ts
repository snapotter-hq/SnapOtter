/**
 * Every route that registers its own rate limit answers 429 once its window is
 * spent, so the API reference has to list 429 on that operation (#5475). The
 * global limiter covers the rest of the surface, which this change leaves to the
 * spec generator in #4387.
 *
 * The route list is read from the source, not hardcoded, so a new explicit
 * limit can't reach main without its 429. The translated specs are built from
 * the English one by scripts/i18n, and the check below proves each copy picked
 * the response up.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { apiToolPath, CONVERSION_PRESETS, SUPPORTED_LOCALES } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const ROUTES_DIR = path.join(SPEC_DIR, "routes");
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

// Routes whose path interpolates a tool base path, so the plain literal scan
// cannot name their operation. The ids come from the registrars that drive the
// route: pdf-to-image registers itself plus one route per preset in its group,
// and every one of them gets the same explicit batch limit. The tool routes
// that take toolRateLimit from the tool factory are deliberately left to #4387;
// /llms.<locale>.txt is not in the spec.
const TEMPLATE_TOOL_IDS: Record<string, string[]> = {
  [path.join("routes", "tools", "pdf-to-image.ts")]: [
    "pdf-to-image",
    ...CONVERSION_PRESETS.filter((preset) => preset.base === "pdf-to-image").map(
      (preset) => preset.id,
    ),
  ],
};

// Rate-limited templated routes that are not served by the API reference:
// /llms.<locale>.txt is a docs assistant surface, not an API operation.
const TEMPLATED_NOT_IN_SPEC = new Set([`GET /llms.\${code}.txt (apps/api/src/routes/docs.ts)`]);

interface Operation {
  responses?: Record<string, unknown>;
}
interface Spec {
  paths: Record<string, Partial<Record<(typeof METHODS)[number], Operation>>>;
}

function readSpec(file: string): Spec {
  return load(readFileSync(path.join(SPEC_DIR, file), "utf8")) as Spec;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith(".ts") ? [full] : [];
  });
}

const CALL_RE = /\.(get|post|put|patch|delete)(?:<[\s\S]*?>)?\s*\(/;
const LIMIT_CONFIG_RE =
  /config:\s*\{[^}]*rateLimit|rateLimit:\s*(?:API_KEYS_RATE_LIMIT|localizedDocsRateLimit|\{)/;

/** Literal-path `METHOD /path` pairs for every route with its own rateLimit. */
function explicitRateLimitedRoutes(source: string, file: string): string[] {
  const lines = source.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!LIMIT_CONFIG_RE.test(lines[i])) continue;
    let call = -1;
    for (let j = i; j >= Math.max(0, i - 40); j--) {
      if (CALL_RE.test(lines[j])) {
        call = j;
        break;
      }
    }
    if (call < 0) continue;
    const method = lines[call].match(/\.(get|post|put|patch|delete)/)?.[1];
    const between = lines.slice(call, i + 1).join("\n");
    const literal = between.match(/\(\s*(?:\n\s*)?["'`]([^"'`]+)["'`]/)?.[1];
    if (!method || !literal) continue;
    const paths = /\$\{/.test(literal)
      ? (TEMPLATE_TOOL_IDS[file] ?? []).map((id) =>
          literal.replace(/\$\{basePath\}/g, apiToolPath(id)),
        )
      : [literal];
    const resolved = paths.filter((routePath) => !routePath.includes("${"));
    if (resolved.length !== paths.length || resolved.length === 0) {
      const id = `${method.toUpperCase()} ${literal} (apps/api/src/${file})`;
      if (!TEMPLATED_NOT_IN_SPEC.has(id)) unresolved.push(id);
    }
    for (const routePath of resolved) {
      out.push(`${method.toUpperCase()} ${routePath.replace(/:([A-Za-z0-9_]+)/g, "{$1}")}`);
    }
  }
  return out;
}

const unresolved: string[] = [];
const rateLimited = new Map<string, string>();
for (const file of walk(ROUTES_DIR)) {
  for (const id of explicitRateLimitedRoutes(
    readFileSync(file, "utf8"),
    path.relative(SPEC_DIR, file),
  )) {
    rateLimited.set(id, path.relative(SPEC_DIR, file));
  }
}

function splitId(id: string): [string, string] {
  const [method, ...rest] = id.split(" ");
  return [method, rest.join(" ")];
}

describe("rate-limit responses in the API reference (#5475)", () => {
  it("finds the route registrations it is meant to guard", () => {
    expect(rateLimited.size).toBeGreaterThan(40);
    expect(rateLimited.has("POST /api/v1/fetch-urls")).toBe(true);
    expect(rateLimited.has("POST /api/v1/upload")).toBe(true);
    expect(rateLimited.has("POST /api/v1/admin/features/{bundleId}/install/cancel")).toBe(true);
    expect(rateLimited.has("POST /api/v1/tools/pdf/pdf-to-image/batch")).toBe(true);
    expect(rateLimited.has("POST /api/v1/tools/pdf/pdf-to-jpg/batch")).toBe(true);
    expect(rateLimited.has("POST /api/v1/tools/pdf/pdf-to-png/batch")).toBe(true);
    expect(rateLimited.has("POST /api/v1/tools/pdf/pdf-to-tiff/batch")).toBe(true);
  });

  it("resolves every templated rate-limited route", () => {
    expect(unresolved).toEqual([]);
  });

  it("documents 429 on every operation that sets its own rate limit", () => {
    const spec = readSpec("openapi.yaml");
    const missing: string[] = [];
    const undocumented: string[] = [];
    for (const [id, file] of rateLimited) {
      const [method, url] = splitId(id);
      const op = spec.paths[url]?.[method.toLowerCase() as (typeof METHODS)[number]];
      if (!op) {
        undocumented.push(`${id} (apps/api/src/${file})`);
      } else if (!op.responses?.["429"]) {
        missing.push(`${id} (apps/api/src/${file})`);
      }
    }
    expect(undocumented).toEqual([]);
    expect(missing).toEqual([]);
  });

  it("carries the 429 into every translated spec", () => {
    const files = SUPPORTED_LOCALES.filter((locale) => locale.code !== "en").map(
      (locale) => `openapi.${locale.code}.yaml`,
    );
    const missing: string[] = [];
    for (const file of files) {
      const spec = readSpec(file);
      for (const [id] of rateLimited) {
        const [method, url] = splitId(id);
        const op = spec.paths[url]?.[method.toLowerCase() as (typeof METHODS)[number]];
        if (!op?.responses?.["429"]) missing.push(`${file}: ${id}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
