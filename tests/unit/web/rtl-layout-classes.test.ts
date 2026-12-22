import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB_SRC = join(__dirname, "../../../apps/web/src");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

function hits(pattern: RegExp, skip: string[] = []): string[] {
  return sources(WEB_SRC).flatMap((path) => {
    const file = relative(WEB_SRC, path).split("\\").join("/");
    if (skip.includes(file)) return [];
    return [...readFileSync(path, "utf8").matchAll(pattern)].map((m) => `${file}: ${m[0].trim()}`);
  });
}

// Prev/next controls pinned to a physical side of an image, which stays
// left-to-right in every language.
const PHYSICAL_PAGERS = [
  "components/common/multi-image-viewer.tsx",
  "pages/automate-page.tsx",
  "pages/tool-page.tsx",
];

describe("layout classes mirror in Arabic", () => {
  it("uses logical margin, padding, border and text alignment utilities", () => {
    expect(
      hits(
        /["'` ](?:[a-z-]+:)*(?:-?(?:ml|mr|pl|pr)-[\w.[]+|text-(?:left|right)|border-[lr])(?=[-"'` ])/g,
      ),
    ).toEqual([]);
  });

  it("places search icons at the inline start, where the input pads for them", () => {
    expect(hits(/<Search className="[^"]*\bleft-\d[^"]*"/g)).toEqual([]);
  });

  it("flips every arrow and chevron that points along the reading direction", () => {
    const icons = hits(
      /<(?:Chevrons?|Arrow)(?:Left|Right)\b(?:(?!\/>)[\s\S])*\/>/g,
      PHYSICAL_PAGERS,
    );
    expect(icons.length).toBeGreaterThan(20);
    expect(icons.filter((icon) => !icon.includes("rtl:"))).toEqual([]);
  });
});
