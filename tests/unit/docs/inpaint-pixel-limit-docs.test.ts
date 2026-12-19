import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("MAX_INPAINT_INPUT_PIXELS is documented (#6431)", () => {
  test(".env.example ships the default", () => {
    expect(read(".env.example")).toMatch(/^MAX_INPAINT_INPUT_PIXELS=40000000$/m);
  });

  test("configuration.md names the default, the code, and the 0 behavior", () => {
    const row = read("apps/docs/guide/configuration.md")
      .split("\n")
      .find((line) => line.startsWith("| `MAX_INPAINT_INPUT_PIXELS` |"));
    expect(row).toBeDefined();
    expect(row).toContain("40000000");
    expect(row).toContain("IMAGE_TOO_LARGE");
    expect(row).toMatch(/Set to 0/);
  });

  test("every locale has the row", () => {
    for (const locale of SUPPORTED_LOCALES.map((l) => l.code)) {
      if (locale === "en") continue;
      const doc = read(`apps/docs/${locale}/guide/configuration.md`);
      expect(
        doc.split("\n").some((line) => line.startsWith("| `MAX_INPAINT_INPUT_PIXELS` |")),
        locale,
      ).toBe(true);
    }
  });
});
