// tests/unit/scripts/i18n/docs-md.test.ts
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createDocsAdapter } from "../../../../scripts/i18n/adapters/docs-md.mjs";
import { maskDocs, restoreDocs } from "../../../../scripts/i18n/lib/docs-md-text.mjs";
import { hash } from "../../../../scripts/i18n/lib/hash.mjs";

type Unit = { id: string; sourceText: string };

let root: string;

async function seed(rel: string, body: string) {
  const abs = join(root, rel);
  await mkdir(join(abs, ".."), { recursive: true });
  await writeFile(abs, body, "utf8");
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "docs-i18n-"));
});

describe("docs-md adapter", () => {
  it("extracts one unit per root markdown file, keyed by relative path", async () => {
    await seed(
      "guide/getting-started.md",
      "---\ndescription: Install it\n---\n# Getting Started\n\nHi.",
    );
    await seed("index.md", "---\nlayout: page\n---\n# Home\n");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const ids = units.map((u: Unit) => u.id).sort();
    expect(ids).toEqual(["guide/getting-started.md", "index.md"]);
    expect(units[0].kind).toBe("markdown");
  });

  it("extract does not modify English source files on disk (read-only, #870)", async () => {
    const before = "# Getting Started\n\n## Quick Start\n\nBody.\n"; // no explicit anchors
    await seed("guide/ro.md", before);
    const adapter = createDocsAdapter({ root });
    await adapter.extract();
    const after = await readFile(join(root, "guide/ro.md"), "utf8");
    // A parity check must never mutate sources; extract() is read-only. The
    // anchor normalization moved to persistSourceAnchors() on the write path.
    expect(after).toBe(before);
  });

  it("extract anchors the returned sourceText in memory without writing to disk", async () => {
    await seed("guide/mem.md", "# Getting Started\n\nBody.\n");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    // Anchors are masked out of sourceText, but the slug survives inside a mask
    // token, so the translated unit still carries the stable anchor. The point
    // here: extraction produced anchored units while leaving the file untouched.
    expect(units[0].sourceText).toContain("Getting Started");
    const onDisk = await readFile(join(root, "guide/mem.md"), "utf8");
    expect(onDisk).toBe("# Getting Started\n\nBody.\n");
  });

  it("persistSourceAnchors injects stable explicit anchors into English headings, idempotently", async () => {
    await seed("guide/x.md", "# Getting Started\n\n## Quick Start\n\n## Already {#pinned}\n");
    const adapter = createDocsAdapter({ root });
    await adapter.persistSourceAnchors();
    const onDisk = await readFile(join(root, "guide/x.md"), "utf8");
    expect(onDisk).toContain("# Getting Started {#getting-started}");
    expect(onDisk).toContain("## Quick Start {#quick-start}");
    expect(onDisk).toContain("## Already {#pinned}"); // untouched
    // Running it again does not double-anchor.
    await adapter.persistSourceAnchors();
    const again = await readFile(join(root, "guide/x.md"), "utf8");
    expect(again).toBe(onDisk);
  });

  it("de-duplicates repeated heading slugs like markdown-it-anchor (-1, -2)", async () => {
    await seed(
      "guide/z.md",
      "## Example Request\n\ntext\n\n## Example Request\n\nmore\n\n## Example Request\n",
    );
    const adapter = createDocsAdapter({ root });
    await adapter.persistSourceAnchors();
    const onDisk = await readFile(join(root, "guide/z.md"), "utf8");
    expect(onDisk).toContain("## Example Request {#example-request}");
    expect(onDisk).toContain("## Example Request {#example-request-1}");
    expect(onDisk).toContain("## Example Request {#example-request-2}");
  });

  it("does not treat fenced # lines as headings", async () => {
    await seed("guide/y.md", "# Real Heading\n\n```bash\n# not a heading\n```\n");
    const adapter = createDocsAdapter({ root });
    await adapter.persistSourceAnchors();
    const onDisk = await readFile(join(root, "guide/y.md"), "utf8");
    expect(onDisk).toContain("# Real Heading {#real-heading}");
    expect(onDisk).toContain("# not a heading\n"); // still inside the fence, no anchor
    expect(onDisk).not.toContain("# not a heading {#");
  });

  it("write persists translated body under the locale path with the source hash", async () => {
    await seed(
      "guide/x.md",
      "---\ndescription: Install it\n---\n# Getting Started {#getting-started}\n\nHi.",
    );
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const entry = {
      text: units[0].sourceText.replace("Hi.", "Hallo."),
      sourceHash: "abc123def456",
      provenance: "machine" as const,
      outputHash: "0".repeat(12),
      stale: false,
    };
    await adapter.write("de", new Map([[units[0].id, entry]]));
    const out = await readFile(join(root, "de/guide/x.md"), "utf8");
    expect(out).toContain("i18n_source_hash: abc123def456");
    expect(out).toContain("{#getting-started}"); // anchor restored intact
    expect(out).not.toContain("i18n_fallback");
  });

  it("write rewrites internal links to the locale path", async () => {
    await seed("guide/x.md", "# X {#x}\n");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const entry = {
      text: `${units[0].sourceText}\n\nSee [Config](/guide/configuration#embedded-mode) and [ext](https://example.test/guide/x).`,
      sourceHash: "hash00000001",
      provenance: "machine" as const,
      outputHash: "0".repeat(12),
      stale: false,
    };
    await adapter.write("de", new Map([[units[0].id, entry]]));
    const out = await readFile(join(root, "de/guide/x.md"), "utf8");
    expect(out).toContain("[Config](/de/guide/configuration#embedded-mode)");
    expect(out).toContain("[ext](https://example.test/guide/x)"); // external untouched
  });

  it("load reads back a StoredEntry from a translated file's frontmatter", async () => {
    await seed("guide/x.md", "# X {#x}\n");
    await mkdir(join(root, "de/guide"), { recursive: true });
    await writeFile(
      join(root, "de/guide/x.md"),
      "---\ni18n_source_hash: abc123def456\ni18n_provenance: human\n---\n# Iks {#x}\n",
      "utf8",
    );
    const adapter = createDocsAdapter({ root });
    const stored = await adapter.load("de");
    const e = stored.get("guide/x.md");
    expect(e?.sourceHash).toBe("abc123def456");
    expect(e?.provenance).toBe("human");
    expect(e?.text).toContain("# Iks {#x}");
  });

  it("hashes the canonical post-render document and detects later edits", async () => {
    await seed(
      "guide/x.md",
      "---\ndescription: Install: quickly\n---\n# X {#x}\n\nSee [Config](/guide/configuration).",
    );
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const entry = {
      text: units[0].sourceText.replace("Install: quickly", "Installieren: schnell"),
      sourceHash: "abc123def456",
      provenance: "machine" as const,
      outputHash: "0".repeat(12),
      stale: false,
    };

    await adapter.write("de", new Map([[units[0].id, entry]]));

    const written = await readFile(join(root, "de/guide/x.md"), "utf8");
    expect(written).toContain("i18n_hash_version: 2");
    expect(written).toContain("[Config](/de/guide/configuration)");
    const stored = await adapter.load("de");
    const loaded = stored.get("guide/x.md");
    expect(loaded?.text).not.toContain("i18n_output_hash");
    expect(loaded?.outputHash).toBe(hash(loaded?.text ?? ""));

    await writeFile(join(root, "de/guide/x.md"), written.replace("schnell", "bearbeitet"));
    const edited = (await adapter.load("de")).get("guide/x.md");
    expect(edited?.outputHash).not.toBe(hash(edited?.text ?? ""));
  });

  it("stored outputHash round-trips through load and an unchanged re-write is byte-identical (#884)", async () => {
    await seed(
      "guide/x.md",
      "---\ndescription: Install: quickly\ntitle: Hi # there\n---\n# X {#x}\n\nSee [Config](/guide/configuration).",
    );
    await seed("guide/plain.md", "# Plain {#plain}\n\nNo frontmatter, [link](/tools/a).\n");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const entries = new Map(
      units.map((u: Unit) => [
        u.id,
        {
          text: u.sourceText.replace("Install: quickly", "Installieren: schnell"),
          sourceHash: "abc123def456",
          provenance: "machine" as const,
          outputHash: "0".repeat(12),
          stale: false,
        },
      ]),
    );
    await adapter.write("de", entries);
    const first = await adapter.load("de");
    expect(first.size).toBe(2);
    for (const e of first.values()) {
      expect(hash(e.text)).toBe(e.outputHash);
      expect(e.provenance).toBe("machine");
    }
    const bytes = async () => ({
      x: await readFile(join(root, "de/guide/x.md"), "utf8"),
      plain: await readFile(join(root, "de/guide/plain.md"), "utf8"),
    });
    const before = await bytes();

    // Re-import of the loaded map must not rewrite anything.
    await adapter.write("de", first);
    expect(await bytes()).toEqual(before);

    // A human edit of the body is still classified human by core's rule.
    await writeFile(join(root, "de/guide/x.md"), before.x.replace("schnell", "bearbeitet"));
    const { collectPending } = await import("../../../../scripts/i18n/core.mjs");
    const { merged } = collectPending(
      [{ id: "guide/x.md", sourceText: "changed" }],
      await adapter.load("de"),
    );
    expect(merged.get("guide/x.md")?.provenance).toBe("human");
  });

  it("an import leaves a legacy page alone when its body and stamps already match (#884)", async () => {
    // A page written before i18n_hash_version existed. Re-stamping it on every
    // import is the churn #884 describes; only a real change should rewrite it.
    await seed("guide/legacy.md", "# Legacy {#legacy}\n\nHallo.\n");
    const legacy = join(root, "de/guide/legacy.md");
    await mkdir(join(root, "de/guide"), { recursive: true });
    const stamped =
      "---\ni18n_source_hash: abc123def456\ni18n_provenance: machine\ni18n_output_hash: 000000000000\n---\n# Legacy {#legacy}\n\nHallo.\n";
    await writeFile(legacy, stamped, "utf8");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const entries = new Map(
      units.map((u: Unit) => [
        u.id,
        {
          text: "# Legacy {#legacy}\n\nHallo.\n",
          sourceHash: "abc123def456",
          provenance: "machine" as const,
          outputHash: "0".repeat(12),
          stale: false,
        },
      ]),
    );
    await adapter.write("de", entries);
    expect(await readFile(legacy, "utf8")).toBe(stamped);
  });

  it("migrates legacy machine hashes without misclassifying rendered output as human", async () => {
    await seed("guide/x.md", "# X {#x}\n");
    await seed(
      "de/guide/x.md",
      "---\ni18n_source_hash: oldsource001\ni18n_provenance: machine\ni18n_output_hash: 000000000000\n---\n# Iks {#x}\n",
    );
    const adapter = createDocsAdapter({ root });
    const loaded = (await adapter.load("de")).get("guide/x.md");
    expect(loaded?.provenance).toBe("machine");
    expect(loaded?.outputHash).toBe(hash(loaded?.text ?? ""));
  });

  it("writeFallback emits an English copy flagged for a missing translation", async () => {
    await seed("guide/x.md", "---\ndescription: Install it\n---\n# X {#x}\n\nBody.");
    const adapter = createDocsAdapter({ root });
    await adapter.extract();
    await adapter.writeFallback("de", "guide/x.md");
    const out = await readFile(join(root, "de/guide/x.md"), "utf8");
    expect(out).toContain("i18n_fallback: true");
    expect(out).toContain("# X {#x}"); // English content preserved
  });

  it("docs pre-mask hides ::: markers and [[toc]] but keeps the container title translatable", async () => {
    await seed("guide/x.md", "# X {#x}\n\n::: tip Try before installing\nBody.\n:::\n\n[[toc]]\n");
    const adapter = createDocsAdapter({ root });
    const units = await adapter.extract();
    const src = units[0].sourceText;
    expect(src).not.toContain(":::");
    expect(src).not.toContain("[[toc]]");
    expect(src).toContain("Try before installing"); // title label stays for the model
  });

  it("anchors docs tokens to their literal so a renumbered token restores correctly (#5892)", () => {
    const body = "# Title {#title}\n\n::: tip Note\nBody.\n:::\n";
    const { masked, tokens } = maskDocs(body);
    // A tool that assigns indices from the localized order can hand the anchor
    // token the container marker's index. The fingerprint still recovers it.
    const renumbered = masked.replace(
      /⟦DOCS(\d+):([0-9a-f]{8})⟧/,
      (_m: string, _i: string, fp: string) => `⟦DOCS1:${fp}⟧`,
    );
    expect(restoreDocs(renumbered, tokens)).toBe(body);
  });

  it("leaves a docs token from an old unanchored batch in place instead of guessing", () => {
    const { tokens } = maskDocs("::: tip Note\nBody.\n:::\n");
    expect(restoreDocs("::: tip Note\nBody.\n⟦DOCS1⟧\n", tokens)).toContain("⟦DOCS1⟧");
  });
});

import { quoteFrontmatterScalars } from "../../../../scripts/i18n/adapters/docs-md.mjs";

describe("quoteFrontmatterScalars", () => {
  it("quotes a bare description containing a colon", () => {
    const out = quoteFrontmatterScalars(
      "---\ndescription: Formats: over 55 inputs\ni18n_source_hash: abc\n---\nBody",
    );
    expect(out).toContain('description: "Formats: over 55 inputs"');
    expect(out).toContain("i18n_source_hash: abc");
    expect(out).toContain("Body");
  });

  it("leaves already-quoted and non-target values untouched", () => {
    const src = '---\ntitle: "Already quoted: x"\ni18n_source_hash: abc\n---\nBody';
    expect(quoteFrontmatterScalars(src)).toBe(src);
  });

  it("escapes embedded double quotes", () => {
    const out = quoteFrontmatterScalars('---\ndescription: say "hi" now\n---\nB');
    expect(out).toContain('description: "say \\"hi\\" now"');
  });
});
