import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("MAX_OCR_INPUT_PIXELS is documented (#4425)", () => {
  test(".env.example ships the default", () => {
    expect(read(".env.example")).toMatch(/^MAX_OCR_INPUT_PIXELS=40000000$/m);
  });

  test("configuration.md names the default and the 0 behavior", () => {
    const row = read("apps/docs/guide/configuration.md")
      .split("\n")
      .find((line) => line.startsWith("| `MAX_OCR_INPUT_PIXELS` |"));
    expect(row).toBeDefined();
    expect(row).toContain("40000000");
    expect(row).toMatch(/400/);
    expect(row).toMatch(/Set to 0/);
  });
});

describe("MAX_OCR_PDF_PAGES is documented (#1043)", () => {
  test(".env.example ships the default", () => {
    expect(read(".env.example")).toMatch(/^MAX_OCR_PDF_PAGES=50$/m);
  });

  test("configuration.md names the default and the 0 behavior", () => {
    const row = read("apps/docs/guide/configuration.md")
      .split("\n")
      .find((line) => line.startsWith("| `MAX_OCR_PDF_PAGES` |"));
    expect(row).toBeDefined();
    expect(row).toContain("`50`");
    expect(row).toMatch(/Set to 0/);
  });
});
