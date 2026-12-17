import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("AI_REMOTE_MAX_OCR_QUEUE is documented", () => {
  test(".env.example ships the default", () => {
    expect(read(".env.example")).toMatch(/^# AI_REMOTE_MAX_OCR_QUEUE=8$/m);
  });

  test("configuration.md names the default and the 0 behavior", () => {
    const row = read("apps/docs/guide/configuration.md")
      .split("\n")
      .find((line) => line.startsWith("| `AI_REMOTE_MAX_OCR_QUEUE` |"));
    expect(row).toBeDefined();
    expect(row).toContain("`8`");
    expect(row).toContain("`503`");
    expect(row).toMatch(/Set to 0/);
  });

  test("every locale has the row", () => {
    for (const locale of SUPPORTED_LOCALES.map((l) => l.code)) {
      if (locale === "en") continue;
      const doc = read(`apps/docs/${locale}/guide/configuration.md`);
      expect(
        doc.split("\n").some((line) => line.startsWith("| `AI_REMOTE_MAX_OCR_QUEUE` |")),
        locale,
      ).toBe(true);
    }
  });
});
