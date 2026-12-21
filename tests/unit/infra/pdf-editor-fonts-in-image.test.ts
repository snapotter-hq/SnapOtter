import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The PDF editor resolves its font catalog from /usr/share/fonts/truetype/noto
 * and /usr/share/fonts/opentype/noto. Without the Noto packages every text edit
 * silently degrades to the base-14 fallback, so both images must install them
 * and the production image must fail the build if the files are missing.
 */

const root = join(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

// Join backslash continuations so a package split across lines still matches.
const flatten = (text: string) => text.replace(/\\\n/g, " ");

describe("PDF editor fonts in the images", () => {
  for (const file of ["docker/Dockerfile", "docker/Dockerfile.test"]) {
    it(`${file} installs fonts-noto-core and fonts-noto-cjk`, () => {
      const text = flatten(read(file));
      expect(text).toMatch(/\bfonts-noto-core\b/);
      expect(text).toMatch(/\bfonts-noto-cjk\b/);
    });
  }

  it("docker/Dockerfile guards the Noto Sans and CJK files in the apt layer", () => {
    const text = flatten(read("docker/Dockerfile"));
    expect(text).toContain("test -f /usr/share/fonts/truetype/noto/NotoSans-Regular.ttf");
    expect(text).toContain("test -f /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc");
  });
});
