// tests/unit/scripts/i18n/validate.test.ts
import { describe, expect, it } from "vitest";
import { validate } from "../../../../scripts/i18n/lib/validate.mjs";

const SRC = "```\ncode\n```\nUse `x` and [t](/u) with {name}.";

describe("validate", () => {
  it("passes when structure is preserved", () => {
    const translated = "```\ncode\n```\nBenutze `x` und [Text](/u) mit {name}.";
    expect(validate(SRC, translated)).toEqual({ ok: true, errors: [] });
  });

  it("fails when a code fence is dropped", () => {
    const translated = "Benutze `x` und [Text](/u) mit {name}.";
    const result = validate(SRC, translated);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toMatch(/fences/);
  });

  it("fails when a placeholder count changes", () => {
    const translated = "```\ncode\n```\nBenutze `x` und [Text](/u) mit {name} {name}.";
    expect(validate(SRC, translated).ok).toBe(false);
  });

  it("fails when a mask token leaked into the output", () => {
    const translated = `${SRC}⸤I18N0⸥`;
    expect(validate(SRC, translated).ok).toBe(false);
  });

  // A paragraph that introduces a fenced block has the same fences, inline code,
  // links, and placeholders whether or not it is translated, so the old checks
  // accepted a translation that dropped it entirely (#5715).
  const PARA_SRC = [
    "**Named volumes** (recommended): Docker manages permissions automatically:",
    "```yaml",
    "volumes:",
    "  - SnapOtter-data:/data",
    "```",
    "",
    "**Bind mounts**: you manage permissions.",
  ].join("\n");

  it("fails when a paragraph is dropped", () => {
    const translated = [
      "```yaml",
      "volumes:",
      "  - SnapOtter-data:/data",
      "```",
      "",
      "**Bind mount**: Du verwaltest die Berechtigungen.",
    ].join("\n");
    const result = validate(PARA_SRC, translated);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toMatch(/paragraph count changed: 2 -> 1/);
  });

  it("passes when every paragraph survives", () => {
    const translated = [
      "**Named volumes** (empfohlen): Docker verwaltet die Berechtigungen automatisch:",
      "```yaml",
      "volumes:",
      "  - SnapOtter-data:/data",
      "```",
      "",
      "**Bind mounts**: Du verwaltest die Berechtigungen.",
    ].join("\n");
    expect(validate(PARA_SRC, translated)).toEqual({ ok: true, errors: [] });
  });
});
