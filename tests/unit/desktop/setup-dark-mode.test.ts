import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  path.resolve(import.meta.dirname, "../../../apps/desktop/ui/src/styles.css"),
  "utf8",
);

describe("desktop shell setup page appearance", () => {
  it("declares a dark token set for both color schemes", () => {
    expect(css).toMatch(/color-scheme:\s*light dark;/u);
    const start = css.indexOf("@media (prefers-color-scheme: dark)");
    expect(start, "missing prefers-color-scheme: dark block").toBeGreaterThanOrEqual(0);
    const block = css.slice(start, css.indexOf("\n}\n", start));
    for (const token of [
      "--bg",
      "--bg-alt",
      "--surface",
      "--text",
      "--muted",
      "--border",
      "--done",
      "--ink",
      "--fill",
      "--on-fill",
    ]) {
      expect(block, `${token} is not set for dark mode`).toMatch(
        new RegExp(`${token}:\\s*#[0-9a-fA-F]{6};`, "u"),
      );
    }
  });

  it("keeps orange as a fill with dark text on it in both schemes", () => {
    const primary = css.match(/\.primary\s*\{[^}]*\}/su)?.[0] ?? "";
    expect(primary).toMatch(/background:\s*var\(--fill\);/u);
    expect(primary).toMatch(/color:\s*var\(--on-fill\);/u);
    expect(css).toMatch(/--on-fill:\s*#1a1814;/u);
  });
});
