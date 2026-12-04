/**
 * /api/v1/upload and /api/v1/fetch-urls both gate on files:own/files:all and
 * answer 403 when the caller holds neither (`requireFileAccess` in
 * apps/api/src/permissions.ts, #3781). The API reference has to document that
 * status, in the English spec and in every translated copy, so a scoped-down
 * API client doesn't trust a spec that says 403 can't happen.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");
const ROUTES = ["/api/v1/upload", "/api/v1/fetch-urls"] as const;

interface Operation {
  responses?: Record<string, unknown>;
}
interface Spec {
  paths: Record<string, { post?: Operation }>;
}

const FORBIDDEN_SCHEMA = {
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/ForbiddenError" },
    },
  },
};

function readSpec(file: string): Spec {
  return load(readFileSync(path.join(SPEC_DIR, file), "utf8")) as Spec;
}

const specFiles = readdirSync(SPEC_DIR)
  .filter((file) => /^openapi(\.[A-Za-z-]+)?\.yaml$/.test(file))
  .sort();

describe("file access 403 in the API reference (#3781)", () => {
  it("finds the English spec and all 20 translated copies", () => {
    expect(specFiles).toHaveLength(21);
  });

  it("documents 403 on both routes in the English spec", () => {
    const spec = readSpec("openapi.yaml");
    for (const route of ROUTES) {
      expect(spec.paths[route]?.post?.responses?.["403"], route).toMatchObject({
        ...FORBIDDEN_SCHEMA,
        description: "Insufficient permissions",
      });
    }
  });

  it("documents the shared ForbiddenError 403 in every translated copy", () => {
    for (const file of specFiles) {
      const spec = readSpec(file);
      for (const route of ROUTES) {
        const forbidden = spec.paths[route]?.post?.responses?.["403"] as
          | { description?: string }
          | undefined;
        expect(forbidden, `${file} ${route}`).toMatchObject(FORBIDDEN_SCHEMA);
        expect(forbidden?.description, `${file} ${route}`).toBeTruthy();
      }
    }
  });

  // The 403 is an addition, not a replacement: both routes must still document
  // everything they did before. Extra statuses later (a 429, say) are fine.
  it("leaves the other documented responses in place", () => {
    const expected: Record<(typeof ROUTES)[number], string[]> = {
      "/api/v1/upload": ["200", "400", "401", "403", "413"],
      "/api/v1/fetch-urls": ["200", "400", "401", "403"],
    };
    for (const file of specFiles) {
      const spec = readSpec(file);
      for (const route of ROUTES) {
        expect(Object.keys(spec.paths[route]?.post?.responses ?? {}), `${file} ${route}`).toEqual(
          expect.arrayContaining(expected[route]),
        );
      }
    }
  });
});
