import { normalizeSearchQuery } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { VERB_ALIASES, verbAliasFor } from "../../../packages/shared/src/search/verb-aliases.js";

describe("verb synonyms (#5442)", () => {
  it("maps the everyday size words to compress", () => {
    expect(normalizeSearchQuery("lighter pdf")).toBe("compress pdf");
    expect(normalizeSearchQuery("make it smaller")).toBe("make it compress");
    expect(normalizeSearchQuery("reduce pdf")).toBe("compress pdf");
  });

  it("maps the growth words to resize", () => {
    expect(normalizeSearchQuery("enlarge photo")).toBe("resize image");
    expect(normalizeSearchQuery("bigger image")).toBe("resize image");
    expect(normalizeSearchQuery("upscale image")).toBe("resize image");
  });

  it("leaves a word that is not a synonym alone", () => {
    expect(normalizeSearchQuery("watermark")).toBe("watermark");
  });

  it("keeps the table keyed by locale, English only for now", () => {
    expect(VERB_ALIASES.compress).toContain("shrink");
    expect(verbAliasFor("shrink")).toBe("compress");
    expect(verbAliasFor("shrink", "de")).toBeUndefined();
  });
});
