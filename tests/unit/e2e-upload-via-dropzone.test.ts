import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const E2E_DIR = path.resolve(import.meta.dirname, "../e2e");

const CONVERTED_SPECS = [
  "pdf-page-range-default.spec.ts",
  "document-mode.spec.ts",
  "media-player-mode.spec.ts",
  "gui-tools-format.spec.ts",
  "gui-tools-expanded.spec.ts",
] as const;

function codeLinesOnly(source: string): string {
  return source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
}

describe("dropzone file-chooser upload helper (#5967)", () => {
  it("exports uploadViaDropzone in tests/e2e/helpers.ts without an isVisible probe or border-dashed click fallback", () => {
    const helpers = readFileSync(path.join(E2E_DIR, "helpers.ts"), "utf8");
    const match = helpers.match(/export async function uploadViaDropzone[\s\S]*?\n\}/);
    expect(
      match,
      "uploadViaDropzone helper must be exported from tests/e2e/helpers.ts",
    ).toBeTruthy();

    const fnCode = codeLinesOnly(match?.[0] ?? "");
    expect(fnCode).toContain("toBeVisible(");
    expect(fnCode).toContain("scrollIntoViewIfNeeded()");
    expect(fnCode).toContain('waitForEvent("filechooser")');
    expect(fnCode).toContain("setFiles(filePath)");
    expect(fnCode).not.toContain("isVisible(");
    expect(fnCode).not.toContain("border-dashed");
    expect(fnCode).not.toContain(`${"waitFor"}${"Timeout"}`);
  });

  it("keeps uploadTestImage a thin wrapper over uploadViaDropzone instead of its own chooser click (#6046)", () => {
    const helpers = readFileSync(path.join(E2E_DIR, "helpers.ts"), "utf8");
    const match = helpers.match(/export async function uploadTestImage[\s\S]*?\n\}/);
    expect(match, "uploadTestImage helper must be exported from tests/e2e/helpers.ts").toBeTruthy();

    const fnCode = codeLinesOnly(match?.[0] ?? "");
    expect(fnCode).toContain("uploadViaDropzone(page, getTestImagePath())");
    expect(fnCode).not.toContain('waitForEvent("filechooser")');
    expect(fnCode).not.toMatch(/\.click\s*\(/);
    expect(fnCode).not.toContain("setFiles(");
  });

  it("uses uploadViaDropzone in all five specs and never clicks border-dashed or probes uploadButton.isVisible()", () => {
    for (const spec of CONVERTED_SPECS) {
      const source = codeLinesOnly(readFileSync(path.join(E2E_DIR, spec), "utf8"));
      expect(source, `${spec} should import and call uploadViaDropzone`).toContain(
        "uploadViaDropzone",
      );
      expect(source, `${spec} must not probe the upload button with isVisible()`).not.toMatch(
        /uploadButton\.isVisible\s*\(/,
      );
      expect(
        source,
        `${spec} must not click the drag-only border-dashed dropzone section`,
      ).not.toMatch(/border-dashed[\s\S]{0,60}\.click\s*\(/);
    }
  });
});
