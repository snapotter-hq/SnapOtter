import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

/** Where the Python that ships in the image, the bundles and the OCR runtime lives. */
const SHIPPED_PYTHON_ROOTS = ["packages/ai/python", "docker"];

function pythonFiles(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // A local virtualenv holds Pillow itself, which does mention ImageMath.
      return /^\.?venv|^__pycache__$/.test(entry.name) ? [] : pythonFiles(relative);
    }
    return entry.name.endsWith(".py") ? [relative] : [];
  });
}

describe("pip-audit ignore reasons", () => {
  // ci.yml ignores CVE-2026-137940 (Pillow 13.0.0) because nothing calls
  // ImageMath. A new caller would make that reason false. Delete this with the
  // ignore when Pillow moves to 13.1.0 (#6710).
  it("keeps Pillow's ImageMath out of shipped Python while CVE-2026-137940 is ignored", () => {
    const files = SHIPPED_PYTHON_ROOTS.flatMap(pythonFiles);
    expect(files).toContain(path.join("packages/ai/python", "remove_bg.py"));
    const callers = files.filter((file) =>
      /imagemath/i.test(readFileSync(path.join(root, file), "utf8")),
    );
    expect(callers).toEqual([]);
  });
});
