// @vitest-environment node
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #4308: `processImage` and its `OPERATION_MAP` have no production caller, but
 * the map read like the image dispatch seam, so a contributor could add an
 * entry expecting it to reach a tool. The doc comment on `processImage` now
 * says it is library and test only and names the real seam. This test keeps
 * that claim honest: if production code starts importing the function, the
 * comment is stale, and the import has to land with whichever of the two
 * should change.
 */
const ROOT = path.resolve(__dirname, "../../..");
const ENGINE_SOURCE = path.join(ROOT, "packages/image-engine/src/engine.ts");

const IMPORT_PROCESS_IMAGE =
  /import\s*(?:type\s*)?\{[^}]*\bprocessImage\b[^}]*\}\s*from\s*["']([^"']+)["']/g;

function importsProcessImage(source: string): boolean {
  for (const match of source.matchAll(IMPORT_PROCESS_IMAGE)) {
    const specifier = match[1];
    if (specifier.startsWith("@snapotter/image-engine")) return true;
    if (/\/engine(?:\.js|\.ts)?$/.test(specifier)) return true;
  }
  return false;
}

const productionFiles = globSync("{apps,packages}/**/*.{ts,tsx}", {
  cwd: ROOT,
  exclude: (name) => name === "node_modules" || name === "dist",
}).filter((file) => !file.includes("/tests/") && !/\.(test|spec)\.tsx?$/.test(file));

function processImageDoc(source: string): string {
  const declaration = source.indexOf("export async function processImage");
  if (declaration === -1) return "";
  const start = source.lastIndexOf("/**", declaration);
  return start === -1 ? "" : source.slice(start, declaration);
}

describe("image engine dispatch seam", () => {
  it("scans the production tree", () => {
    expect(productionFiles.length).toBeGreaterThan(100);
  });

  it("has no production importer of processImage", () => {
    const importers = productionFiles.filter((file) =>
      importsProcessImage(readFileSync(path.join(ROOT, file), "utf8")),
    );
    expect(
      importers,
      "processImage is documented as library-only. If a production import is intentional, update the JSDoc in engine.ts and this test together.",
    ).toEqual([]);
  });

  it("documents processImage as library and test only", () => {
    const doc = processImageDoc(readFileSync(ENGINE_SOURCE, "utf8"));
    expect(doc, "keep the library-only contract next to processImage").toContain(
      "Library and test only",
    );
    expect(doc, "name the real seam, the registered tool process functions").toContain(
      "tool registry",
    );
  });
});
