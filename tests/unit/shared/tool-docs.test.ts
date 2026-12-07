// @vitest-environment node
import { globSync } from "node:fs";
import path from "node:path";
import { TOOLS, type Tool, toolDocsUrl, toolSection } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");

function tool(id: string): Tool {
  const found = TOOLS.find((t) => t.id === id);
  if (!found) throw new Error(`unknown test tool "${id}"`);
  return found;
}

/** Docs pages keyed as "<section>/<id>", relative to apps/docs/tools. */
const PAGES = new Set(
  globSync("apps/docs/tools/*/*.md", { cwd: ROOT }).map((file) =>
    file.replace(/^apps\/docs\/tools\//, "").replace(/\.md$/, ""),
  ),
);

describe("toolDocsUrl", () => {
  it("builds the English docs page for the tool's section", () => {
    expect(toolDocsUrl(tool("crop"))).toBe("https://docs.snapotter.com/tools/image/crop");
    expect(toolDocsUrl(tool("ocr-pdf"))).toBe("https://docs.snapotter.com/tools/pdf/ocr-pdf");
    expect(toolDocsUrl(tool("word-to-pdf"))).toBe(
      "https://docs.snapotter.com/tools/files/word-to-pdf",
    );
    expect(toolDocsUrl(tool("merge-pdf"))).toBe("https://docs.snapotter.com/tools/pdf/merge-pdf");
  });

  it("links exactly the tools that have a page", () => {
    const linked = TOOLS.filter((t) => toolDocsUrl(t) !== null).map(
      (t) => `${toolSection(t)}/${t.id}`,
    );
    expect(linked.filter((page) => !PAGES.has(page))).toEqual([]);
  });

  it("returns null only for tools with no page", () => {
    const unlinked = TOOLS.filter((t) => toolDocsUrl(t) === null).map(
      (t) => `${toolSection(t)}/${t.id}`,
    );
    expect(unlinked.filter((page) => PAGES.has(page))).toEqual([]);
  });

  it("marks shipped tools without a docs page as unlinked", () => {
    expect(toolDocsUrl(tool("remove-gif-background"))).toBeNull();
    expect(toolDocsUrl(tool("rounded-crop"))).toBeNull();
  });

  it("marks preset tools as unlinked instead of pointing at a missing page", () => {
    // Conversion and compress presets are covered by collective pages rather
    // than one page each (apps/docs/tools/conversion-presets.md).
    expect(toolDocsUrl(tool("heic-to-jpg"))).toBeNull();
    expect(toolDocsUrl(tool("png-to-pdf"))).toBeNull();
    expect(toolDocsUrl(tool("compress-image-to-100kb"))).toBeNull();
    expect(toolDocsUrl(tool("compress-pdf-to-1mb"))).toBeNull();
  });
});
