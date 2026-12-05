// tests/unit/scripts/i18n/release-version-restamp.test.ts
// #5546: the release version sync rewrites version references in localized docs
// in place. It must bring their i18n hashes forward too, or the required
// `pnpm i18n:check --surface=docs` gate goes red on the next docs PR.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDocsAdapter } from "../../../../scripts/i18n/adapters/docs-md.mjs";
import { checkAdapter } from "../../../../scripts/i18n/check-parity.mjs";
import { hash } from "../../../../scripts/i18n/lib/hash.mjs";
import { syncPublishedDocsVersion } from "../../../../scripts/sync-published-docs-version.mjs";

const ID = "guide/getting-started.md";
const OLD = "2.4.0";
const NEW = "9.9.9";

// One of each release-reference shape the sync rewrites: a pinned Compose link,
// a pinned image tag, and a pinned SBOM asset name.
const EN_PAGE = `---
description: Install SnapOtter
---

# Getting Started {#getting-started}

Pull the [Compose file](https://github.com/snapotter-hq/SnapOtter/blob/v${OLD}/docker/docker-compose.yml).

Run \`docker run snapotter/snapotter:${OLD}\`.

Verify \`snapotter-v${OLD}-image-linux-amd64-sbom.cdx.json\`.
`;

const DE_PAGE = `---
description: SnapOtter installieren
---

# Erste Schritte {#getting-started}

Ziehen Sie die [Compose-Datei](https://github.com/snapotter-hq/SnapOtter/blob/v${OLD}/docker/docker-compose.yml).

Führen Sie \`docker run snapotter/snapotter:${OLD}\` aus.

Prüfen Sie \`snapotter-v${OLD}-image-linux-amd64-sbom.cdx.json\`.
`;

const FR_PAGE = `---
description: Installer SnapOtter
---

# Démarrage {#getting-started}

Récupérez le [fichier Compose](https://github.com/snapotter-hq/SnapOtter/blob/v${OLD}/docker/docker-compose.yml).

Exécutez \`docker run snapotter/snapotter:${OLD}\`.

Vérifiez \`snapotter-v${OLD}-image-linux-amd64-sbom.cdx.json\`.
`;

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "i5546-docs-"));
  dirs.push(root);
  const docsRoot = join(root, "apps/docs");
  await mkdir(join(docsRoot, "guide"), { recursive: true });
  await writeFile(join(docsRoot, ID), EN_PAGE, "utf8");
  const adapter = createDocsAdapter({ root: docsRoot });
  const [unit] = await adapter.extract();

  // Seed one machine and one human translation, both in sync with the English
  // source before the release bump.
  for (const [locale, text, provenance] of [
    ["de", DE_PAGE, "machine"],
    ["fr", FR_PAGE, "human"],
  ] as const) {
    await adapter.write(
      locale,
      new Map([
        [
          unit.id,
          {
            text,
            sourceHash: hash(unit.sourceText),
            provenance,
            outputHash: "",
            stale: false,
          },
        ],
      ]),
    );
  }

  return {
    root,
    docsRoot,
    adapter,
    page: (locale: string) => join(docsRoot, locale, ID),
  };
}

describe("release version sync restamps localized docs (#5546)", () => {
  it("keeps i18n:check --surface=docs clean after a version bump", async () => {
    const { root, adapter, page } = await fixture();

    expect((await checkAdapter(adapter, ["de", "fr"])).ok).toBe(true);

    syncPublishedDocsVersion(root, NEW);

    const report = await checkAdapter(adapter, ["de", "fr"]);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);

    for (const locale of ["de", "fr"]) {
      const text = await readFile(page(locale), "utf8");
      expect(text).toContain(`snapotter/snapotter:${NEW}`);
      expect(text).toContain(`blob/v${NEW}/docker/docker-compose.yml`);
      expect(text).not.toContain(OLD);
    }
  });

  it("preserves provenance and translated prose", async () => {
    const { root, page } = await fixture();

    syncPublishedDocsVersion(root, NEW);

    const de = await readFile(page("de"), "utf8");
    const fr = await readFile(page("fr"), "utf8");
    expect(de).toContain("i18n_provenance: machine");
    expect(fr).toContain("i18n_provenance: human");
    expect(de).toContain("Erste Schritte");
    expect(fr).toContain("Démarrage");
  });

  it("does not advance a page that was already stale for a prose reason", async () => {
    const { root, adapter } = await fixture();
    const stored = (await adapter.load("de")).get(ID);
    expect(stored).toBeDefined();

    // Corrupt only the source hash: the page no longer matches the pre-release
    // English source. The sync must leave it stale rather than stamping it clean.
    const pagePath = join(root, "apps/docs/de", ID);
    const corrupted = (await readFile(pagePath, "utf8")).replace(
      /^i18n_source_hash: .*$/m,
      "i18n_source_hash: deadbeefdead",
    );
    await writeFile(pagePath, corrupted, "utf8");

    syncPublishedDocsVersion(root, NEW);

    expect((await adapter.load("de")).get(ID)?.sourceHash).toBe("deadbeefdead");
  });

  it("does not clean a machine page that was hand-edited before the release", async () => {
    const { root, adapter } = await fixture();
    const pagePath = join(root, "apps/docs/de", ID);
    const edited = (await readFile(pagePath, "utf8")).replace("Erste Schritte", "Erste Schritte!");
    await writeFile(pagePath, edited, "utf8");

    syncPublishedDocsVersion(root, NEW);

    const loaded = (await adapter.load("de")).get(ID);
    // The output hash still records the last pipeline write, so the edit stays
    // visible instead of being silently stamped clean.
    expect(hash(loaded?.text ?? "")).not.toBe(loaded?.outputHash);
  });
});
