/**
 * Every file route that goes through `requireFileAccess` or
 * `requireLibraryAccess` in `apps/api/src/permissions.ts` can answer 403: the
 * caller lacks `files:own` and `files:all`, or the library is disabled on the
 * instance (#6199; #3781 covered the two upload routes first). The API reference
 * has to document that status, in the English spec and in every translated copy,
 * so a scoped-down API client doesn't trust a spec that says 403 can't happen.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const SPEC_DIR = path.resolve(import.meta.dirname, "../../../apps/api/src");

type Method = "get" | "post" | "delete";
interface Route {
  path: string;
  method: Method;
  /** requireLibraryAccess adds the FILE_LIBRARY_DISABLED cause. */
  library: boolean;
  /** Statuses the operation documented before the 403 was added. */
  existing: string[];
}
const ROUTES: Route[] = [
  {
    path: "/api/v1/upload",
    method: "post",
    library: false,
    existing: ["200", "400", "401", "413"],
  },
  {
    path: "/api/v1/fetch-urls",
    method: "post",
    library: false,
    existing: ["200", "400", "401"],
  },
  { path: "/api/v1/files", method: "get", library: true, existing: ["200", "400", "401", "429"] },
  {
    path: "/api/v1/files",
    method: "delete",
    library: true,
    existing: ["200", "400", "401", "429"],
  },
  {
    path: "/api/v1/files/download",
    method: "post",
    library: true,
    existing: ["200", "400", "401", "404", "429"],
  },
  {
    path: "/api/v1/files/restore",
    method: "post",
    library: true,
    existing: ["200", "400", "401", "413", "429"],
  },
  {
    path: "/api/v1/files/upload",
    method: "post",
    library: true,
    existing: ["201", "400", "401", "413", "429", "503"],
  },
  {
    path: "/api/v1/files/save-result",
    method: "post",
    library: true,
    existing: ["201", "400", "401", "404", "413", "503"],
  },
  {
    path: "/api/v1/files/{id}",
    method: "get",
    library: true,
    existing: ["200", "401", "404", "429"],
  },
  {
    path: "/api/v1/files/{id}/download",
    method: "get",
    library: true,
    existing: ["200", "401", "404", "429"],
  },
  {
    path: "/api/v1/files/{id}/thumbnail",
    method: "get",
    library: true,
    existing: ["200", "404", "422", "429"],
  },
  {
    path: "/api/v1/files/{id}/preview",
    method: "get",
    library: true,
    existing: ["200", "400", "401", "404", "422", "429"],
  },
];

interface Operation {
  responses?: Record<string, unknown>;
}
interface Spec {
  paths: Record<string, Partial<Record<Method, Operation>>>;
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

describe("file access 403 in the API reference (#3781, #6199, #6252)", () => {
  it("finds the English spec and all 20 translated copies", () => {
    expect(specFiles).toHaveLength(21);
  });

  it("documents 403 on every file route in the English spec", () => {
    const spec = readSpec("openapi.yaml");
    for (const route of ROUTES) {
      expect(spec.paths[route.path]?.[route.method]?.responses?.["403"], route.path).toMatchObject(
        FORBIDDEN_SCHEMA,
      );
    }
  });

  it("documents the shared ForbiddenError 403 in every translated copy", () => {
    for (const file of specFiles) {
      const spec = readSpec(file);
      for (const route of ROUTES) {
        expect(
          spec.paths[route.path]?.[route.method]?.responses?.["403"],
          `${file} ${route.method} ${route.path}`,
        ).toMatchObject(FORBIDDEN_SCHEMA);
      }
    }
  });

  it("names the library-disabled cause on the library routes in every copy", () => {
    const library = ROUTES.filter((entry) => entry.library);
    const english = readSpec("openapi.yaml");
    const description = (spec: Spec, route: Route) =>
      (spec.paths[route.path]?.[route.method]?.responses?.["403"] as { description?: string })
        ?.description;
    for (const route of library) {
      expect(description(english, route), `openapi.yaml ${route.method} ${route.path}`).toMatch(
        /library is disabled/i,
      );
    }
    for (const file of specFiles.filter((entry) => entry !== "openapi.yaml")) {
      const spec = readSpec(file);
      for (const route of library) {
        const translated = description(spec, route);
        expect(translated, `${file} ${route.method} ${route.path}`).toBeTruthy();
        // A copy that kept the English sentence is not translated.
        expect(translated, `${file} ${route.method} ${route.path}`).not.toBe(
          description(english, route),
        );
      }
    }
  });

  // The 403 is an addition, not a replacement: every route must still document
  // everything it did before. Extra statuses later (a 429, say) are fine.
  it("leaves the other documented responses in place", () => {
    for (const file of specFiles) {
      const spec = readSpec(file);
      for (const route of ROUTES) {
        expect(
          Object.keys(spec.paths[route.path]?.[route.method]?.responses ?? {}),
          `${file} ${route.method} ${route.path}`,
        ).toEqual(expect.arrayContaining([...route.existing, "403"]));
      }
    }
  });
});
