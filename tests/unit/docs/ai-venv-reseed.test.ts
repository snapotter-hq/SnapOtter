import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";
import {
  buildSourceText,
  fmGet,
  splitFrontmatter,
} from "../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../scripts/i18n/lib/hash.mjs";

// #5728: when the image's base venv stamp moves, the first start reseeds
// /data/ai/venv and clears installed.json, so installed AI bundles stop working
// until they are reinstalled. Users only saw a container log line, and a future
// release that moves the stamp would surprise them again unless the docs say so.
const ROOT = join(process.cwd());
const PAGE = "guide/deployment.md";
const ANCHOR = "{#ai-bundles-after-an-image-upgrade}";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const deploymentFor = (locale: string) =>
  read(locale === "en" ? `apps/docs/${PAGE}` : `apps/docs/${locale}/${PAGE}`);

function section(doc: string): string {
  const parts = doc.split(ANCHOR);
  expect(parts.length, `no ${ANCHOR} section`).toBeGreaterThan(1);
  return parts[1].split("\n## ")[0];
}

describe("AI bundle reseed after a base venv change (#5728)", () => {
  it("documents the reseed in the English deployment guide", () => {
    const text = section(deploymentFor("en"));
    expect(text).toContain("/data/ai/venv");
    expect(text).toContain("/opt/venv/.venv-version");
    expect(text).toContain("/data/ai/installed.json");
    expect(text).toContain("/data/ai/models");
    expect(text).toMatch(/Settings → AI Features/);
    expect(text).toMatch(/reinstall/i);
    expect(deploymentFor("en")).toContain("/data/ai` as a whole");
  });

  it("quotes the container log line the entrypoint actually prints", () => {
    const warning =
      /WARNING: Installed AI feature bundles were reset after base venv upgrade\. They will be reinstalled automatically on startup\./;
    expect(read("docker/embedded-lib.sh")).toMatch(warning);
    expect(section(deploymentFor("en"))).toMatch(warning);
  });

  it("carries the section through every locale and keeps the source hash current", () => {
    const englishHash = hash(buildSourceText(deploymentFor("en")));
    for (const { code } of SUPPORTED_LOCALES) {
      if (code === "en") continue;
      const doc = deploymentFor(code);
      const text = section(doc);
      expect(text, code).toContain("/data/ai/venv");
      expect(text, code).toContain("/opt/venv/.venv-version");
      expect(text, code).toContain("/data/ai/installed.json");
      expect(text, code).toContain("/data/ai/models");
      expect(text, code).toMatch(/WARNING: Installed AI feature bundles were reset/);
      const { fm } = splitFrontmatter(doc);
      expect(fmGet(fm, "i18n_source_hash"), `${code} source hash`).toBe(englishHash);
    }
  });

  it("tells the release step to put the reseed in the Upgrade Notes", () => {
    const release = read("RELEASE.md");
    expect(release).toContain("/opt/venv/.venv-version");
    expect(release).toMatch(/Upgrade Notes/);
    expect(release).toContain("AI bundles after an image upgrade");
  });
});
