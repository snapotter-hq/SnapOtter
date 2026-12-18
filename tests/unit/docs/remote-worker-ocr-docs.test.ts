// @vitest-environment node
// Accurate OCR pack install on a dedicated remote AI worker (#6423). The
// procedure is documentation and a Compose profile, so pin both so the worker
// section cannot drift back to "not installed" with no way out.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("remote AI worker Accurate OCR install docs (#6423)", () => {
  it("documents the one-off install with the ocr-install Compose profile", () => {
    const doc = read("apps/docs/guide/configuration.md");
    for (const token of [
      "ocr-install",
      "docker compose -f docker-compose-ai-worker.yml --profile ocr-install",
      "SnapOtter-ai-worker-ocr",
      "snapotter-features preload --bundles ocr",
      "ocrRuntime",
    ]) {
      expect(doc, token).toContain(token);
    }
  });

  it.each(SUPPORTED_LOCALES.map((l) => l.code))("%s keeps the ocr-install commands", (locale) => {
    const doc = read(
      locale === "en"
        ? "apps/docs/guide/configuration.md"
        : `apps/docs/${locale}/guide/configuration.md`,
    );
    expect(doc).toContain("--profile ocr-install");
    expect(doc).toContain("snapotter-features preload --bundles ocr");
    expect(doc).toContain("SnapOtter-ai-worker-ocr");
  });
});
