// tests/unit/scripts/i18n/release-changelog-i18n.test.ts
// #5548: a release with custom notes inserts a new English section into
// apps/docs/changelog.md and nothing else. Every localized changelog goes stale
// and has to go through the docs translation handoff, not a restamp.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDocsAdapter } from "../../../../scripts/i18n/adapters/docs-md.mjs";
import { checkAdapter } from "../../../../scripts/i18n/check-parity.mjs";
import { checkReleaseChangelog } from "../../../../scripts/i18n/check-release-changelog.mjs";
import { collectPending } from "../../../../scripts/i18n/core.mjs";
import { localeCodes } from "../../../../scripts/i18n/lib/shared-i18n.mjs";
import { syncDocsChangelog } from "../../../../scripts/manage-release-notes.mjs";

const REPO_ROOT = resolve(__dirname, "../../../..");
const DOCS_ROOT = join(REPO_ROOT, "apps/docs");
const VERSION = "9.9.9";
const PREVIOUS_VERSION = "9.9.8";
const LOCALES = localeCodes().filter((code: string) => code !== "en");

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

// Copy just the changelog pages into a docs tree, so the adapter and the release
// guard see the same unit set they do on a real release.
async function copyChangelogTree() {
  const root = await mkdtemp(join(tmpdir(), "i5548-docs-"));
  dirs.push(root);
  const docsRoot = join(root, "apps/docs");
  await mkdir(docsRoot, { recursive: true });
  await cp(join(DOCS_ROOT, "changelog.md"), join(docsRoot, "changelog.md"));
  for (const locale of LOCALES) {
    await mkdir(join(docsRoot, locale), { recursive: true });
    await cp(join(DOCS_ROOT, locale, "changelog.md"), join(docsRoot, locale, "changelog.md"));
  }
  return { root, docsRoot };
}

async function archiveNotes(root: string) {
  await mkdir(join(root, ".release-notes"), { recursive: true });
  await writeFile(
    join(root, ".release-notes", `v${VERSION}.md`),
    `# SnapOtter ${VERSION}\n\n## Highlights\n\nA new release.\n`,
    "utf8",
  );
}

describe("release changelog i18n guard (#5548)", () => {
  it("marks every localized changelog as pending once the English entry is inserted", async () => {
    const { root, docsRoot } = await copyChangelogTree();
    const adapter = createDocsAdapter({ root: docsRoot });

    // The checked-in changelogs start in sync with the committed English page.
    expect((await checkAdapter(adapter, LOCALES)).ok).toBe(true);

    await archiveNotes(root);
    expect(syncDocsChangelog(root, VERSION, PREVIOUS_VERSION)).toBe(true);

    // Every locale now needs the new prose imported.
    const units = await adapter.extract();
    for (const locale of LOCALES) {
      const { pending } = collectPending(units, await adapter.load(locale));
      expect(
        pending.map((entry: { unit: { id: string } }) => entry.unit.id),
        `${locale} needs a changelog.md import`,
      ).toContain("changelog.md");
    }

    const report = await checkReleaseChangelog({ root: docsRoot, locales: LOCALES });
    expect(report.ok).toBe(false);
    const problems = report.problems.join("\n");
    for (const locale of LOCALES) {
      expect(problems).toContain(`[docs] ${locale}: stale translation for unit "changelog.md"`);
    }
  });

  it("stays quiet when there are no custom release notes", async () => {
    const { root, docsRoot } = await copyChangelogTree();

    expect(syncDocsChangelog(root, VERSION, PREVIOUS_VERSION)).toBe(false);

    const report = await checkReleaseChangelog({ root: docsRoot, locales: LOCALES });
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([]);
  });

  it("runs the guard after sync-docs and prints the handoff commands", async () => {
    const script = await readFile(join(REPO_ROOT, "scripts/sync-version.sh"), "utf8");
    const customNotes = script.indexOf('if [ -f "$ROOT/.release-notes/v$VERSION.md" ]; then');
    const syncDocs = script.indexOf('manage-release-notes.mjs" sync-docs');
    const guard = script.indexOf("check-release-changelog.mjs");

    expect(customNotes).toBeGreaterThan(-1);
    expect(syncDocs).toBeGreaterThan(customNotes);
    expect(guard).toBeGreaterThan(syncDocs);
    expect(script).toContain("pnpm i18n:translate --export --surface=docs");
    expect(script).toContain("pnpm i18n:translate --import --surface=docs");
    expect(script).toContain("pnpm i18n:check --surface=api,docs");
  });
});
