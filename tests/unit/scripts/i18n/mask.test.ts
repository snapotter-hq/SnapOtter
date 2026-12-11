// tests/unit/scripts/i18n/mask.test.ts
import { describe, expect, it } from "vitest";
import { countStructures, fingerprint, mask, restore } from "../../../../scripts/i18n/lib/mask.mjs";

const TOKEN = /⸤I18N(\d+):([0-9a-f]{8})⸥/g;

// Renumber tokens by order of appearance, the way the first import of #5849
// assigned indices from the localized text instead of the English source.
function renumber(text: string) {
  let n = 0;
  return text.replace(/⸤I18N\d+(:[0-9a-f]{8})⸥/g, (_m, fp) => `⸤I18N${n++}${fp}⸥`);
}

describe("mask/restore", () => {
  it("round-trips arbitrary markdown exactly", () => {
    const src = [
      "Upload a `file` then run:",
      "",
      "```bash",
      "curl -X POST /api/v1/tools/image/convert",
      "```",
      "",
      "See ![diagram](/img/x.png) and [the guide](/guide/x).",
      "Greeting: {username}, you have {count} files.",
    ].join("\n");
    const { masked, tokens } = mask(src);
    expect(restore(masked, tokens)).toBe(src);
  });

  it("hides code, link URLs, and placeholders from the masked text", () => {
    const { masked } = mask("Run `x` see [t](/u) for {name}");
    expect(masked).not.toContain("`x`");
    expect(masked).not.toContain("/u");
    expect(masked).not.toContain("{name}");
    expect(masked).toContain("[t]"); // link TEXT stays translatable
  });

  it("countStructures counts fences, inline code, links/images, placeholders", () => {
    const src = "```\nc\n```\n`a` `b` [l](/x) ![i](/y) {p}";
    expect(countStructures(src)).toEqual({ fences: 1, inlineCode: 2, links: 2, placeholders: 1 });
  });

  it("anchors each token to a fingerprint of the literal it hides", () => {
    const { masked, tokens } = mask("Run `x` for {n}");
    const found = [...masked.matchAll(TOKEN)];
    expect(found).toHaveLength(2);
    for (const [, index, fp] of found) {
      expect(fp).toBe(fingerprint(tokens[Number(index)]));
    }
  });

  it("restores a token renumbered by a reordered translation to its own literal (#5892)", () => {
    const source = "Back up the entire `/data` volume, not just the `snapotter.db` file.";
    const { masked, tokens } = mask(source);
    const [t0, t1] = masked.match(/⸤I18N\d+:[0-9a-f]{8}⸥/g) ?? [];
    // Hindi-style order: the negated object comes first. A tool that renumbers
    // tokens by first appearance gives the /data token index 1 even though its
    // literal belongs to the volume.
    const translated = renumber(`सिर्फ़ ${t1} फ़ाइल नहीं, पूरे ${t0} वॉल्यूम का बैकअप लें।`);
    const restored = restore(translated, tokens);
    expect(restored).toContain("`snapotter.db` फ़ाइल");
    expect(restored).toContain("`/data` वॉल्यूम");
  });

  it("leaves an invented anchored token in place for the validator", () => {
    const { masked, tokens } = mask("Run `x`.");
    const invented = masked.replace(/⸤I18N\d+:[0-9a-f]{8}⸥/, "⸤I18N0:deadbeef⸥");
    expect(restore(invented, tokens)).toContain("⸤I18N0:deadbeef⸥");
  });

  it("leaves a token from an old unanchored batch file in place instead of guessing", () => {
    const { tokens } = mask("Run `x` and `y`.");
    expect(restore("Run ⸤I18N1⸥ and `y`.", tokens)).toBe("Run ⸤I18N1⸥ and `y`.");
  });

  it("leaves a token repeated beyond the source's copies in place", () => {
    const { masked, tokens } = mask("Run `x` and `y`.");
    const [first] = masked.match(/⸤I18N\d+:[0-9a-f]{8}⸥/g) ?? [];
    const duplicated = `${first} ${first}`;
    const restored = restore(duplicated, tokens);
    expect(restored.match(/⸤I18N\d+:[0-9a-f]{8}⸥/g)).toHaveLength(1);
  });
});
