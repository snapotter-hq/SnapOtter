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
import { SUPPORTED_LOCALES } from "@snapotter/shared";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const ROUTES_DIR = path.join(SPEC_DIR, "routes");
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

// Routes whose path is a template literal, so the literal-path scan below
// cannot name their operation. The generic batch operation covers the
// pdf-to-image batch route; the tool routes take toolRateLimit from the tool
// factory and are deliberately left to #4387; /llms.<locale>.txt is not in the
// spec.
//
// A literal-path route with no operation in the spec yet. Adding the operation
// needs its full request and response schema, which is a separate change (#5533).
const KNOWN_UNDOCUMENTED: Record<string, string> = {
  "POST /api/v1/admin/features/{bundleId}/install/cancel": "#5533",
};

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
function explicitRateLimitedRoutes(source: string): string[] {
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
    if (!method || !literal || literal.includes("${")) continue;
    out.push(`${method.toUpperCase()} ${literal.replace(/:([A-Za-z0-9_]+)/g, "{$1}")}`);
  }
  return out;
}

const rateLimited = new Map<string, string>();
for (const file of walk(ROUTES_DIR)) {
  for (const id of explicitRateLimitedRoutes(readFileSync(file, "utf8"))) {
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
  });

  it("documents 429 on every operation that sets its own rate limit", () => {
    const spec = readSpec("openapi.yaml");
    const missing: string[] = [];
    const undocumented: string[] = [];
    for (const [id, file] of rateLimited) {
      if (id in KNOWN_UNDOCUMENTED) continue;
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
        if (id in KNOWN_UNDOCUMENTED) continue;
        const [method, url] = splitId(id);
        const op = spec.paths[url]?.[method.toLowerCase() as (typeof METHODS)[number]];
        if (!op?.responses?.["429"]) missing.push(`${file}: ${id}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
