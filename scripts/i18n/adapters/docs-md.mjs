// scripts/i18n/adapters/docs-md.mjs
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fmGet,
  injectAnchors,
  quoteFrontmatterScalars,
  restoreDocs,
  rewriteLinks,
  sourceTextFromParts,
  splitFrontmatter,
  stripI18nFrontmatter,
  unchangedPage,
  upsertFrontmatter,
} from "../lib/docs-md-text.mjs";
import { hash } from "../lib/hash.mjs";
import { localeCodes } from "../lib/shared-i18n.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// scripts/i18n/adapters -> repo root -> apps/docs
const DEFAULT_ROOT = join(HERE, "..", "..", "..", "apps", "docs");

const LOCALE_DIRS = new Set(localeCodes().filter((c) => c !== "en"));
const SKIP_DIRS = new Set(["node_modules", ".vitepress", "public", ...LOCALE_DIRS]);

export { quoteFrontmatterScalars };

/**
 * List every root markdown file (relative POSIX path), excluding locale subtrees
 * and non-content dirs.
 * @param {string} root
 * @returns {Promise<string[]>}
 */
async function listRootMarkdown(root) {
  const out = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        await walk(abs);
      } else if (ent.name.endsWith(".md")) {
        out.push(relative(root, abs).split(sep).join("/"));
      }
    }
  }
  await walk(root);
  return out.sort();
}

/**
 * Read a root doc and compute its anchored form without writing. Returns the
 * original bytes (so callers can detect a no-op), the split frontmatter, the
 * anchored body, and the rebuilt full document. Shared by the read-only
 * extract() and the write-side persistSourceAnchors() (#870).
 * @param {string} abs
 * @returns {Promise<{ original: string, fm: string|null, anchored: string, rebuilt: string }>}
 */
async function anchorDoc(abs) {
  const original = await readFile(abs, "utf8");
  const { fm, body } = splitFrontmatter(original);
  const anchored = injectAnchors(body);
  const rebuilt = fm != null ? `---\n${fm}\n---\n${anchored}` : anchored;
  return { original, fm, anchored, rebuilt };
}

/** Recursively list markdown under a locale dir, relative + POSIX. */
async function listLocaleMarkdown(dir) {
  const out = [];
  async function walk(d) {
    const entries = await readdir(d, { withFileTypes: true });
    for (const ent of entries) {
      const abs = join(d, ent.name);
      if (ent.isDirectory()) await walk(abs);
      else if (ent.name.endsWith(".md")) out.push(relative(dir, abs).split(sep).join("/"));
    }
  }
  await walk(dir);
  return out.sort();
}

/**
 * Build the docs adapter. `root` defaults to apps/docs; tests override it.
 * @param {{ root?: string }} [opts]
 */
export function createDocsAdapter({ root = DEFAULT_ROOT } = {}) {
  // id -> docs token table, populated by extract() and consumed by write() in the
  // same run so the shared translator never needs to know about docs tokens.
  const tokenTables = new Map();

  return {
    name: "docs",
    // Version 1 files load with outputHash = hash(text), so they never trip it.
    verifiesOutputHash: true,

    // Read-only: builds the anchored, masked units in memory without touching
    // the English sources. A parity check must never mutate the tree (#870); the
    // on-disk anchor normalization lives in persistSourceAnchors() on the write
    // path. extract() still anchors in memory so a unit's sourceText (and its
    // hash) matches what persistSourceAnchors() commits.
    async extract() {
      const files = await listRootMarkdown(root);
      const units = [];
      for (const id of files) {
        const { fm, anchored } = await anchorDoc(join(root, id));
        const { tokens, sourceText } = sourceTextFromParts(fm, anchored);
        tokenTables.set(id, tokens);
        units.push({ id, sourceText, kind: "markdown" });
      }
      return units;
    },

    // Adapter extra (not part of the 3-method contract): normalize English
    // headings to explicit {#slug} anchors in place, so the running site and
    // every locale share stable slugs. This is the write half extract() used to
    // do as a side effect; it belongs on the translate write path, never the
    // read-only parity check (#870). Idempotent: already-anchored files are a
    // no-op, so a clean tree stays clean.
    async persistSourceAnchors() {
      const files = await listRootMarkdown(root);
      for (const id of files) {
        const abs = join(root, id);
        const { original, rebuilt } = await anchorDoc(abs);
        if (rebuilt !== original) await writeFile(abs, rebuilt, "utf8");
      }
    },

    async load(locale) {
      const dir = join(root, locale);
      const map = new Map();
      let files = [];
      try {
        files = await listLocaleMarkdown(dir);
      } catch {
        return map; // no locale subtree yet
      }
      for (const rel of files) {
        const text = await readFile(join(dir, rel), "utf8");
        const { fm } = splitFrontmatter(text);
        const provenance = fmGet(fm, "i18n_provenance") === "human" ? "human" : "machine";
        const canonicalText = stripI18nFrontmatter(text);
        const storedOutputHash = fmGet(fm, "i18n_output_hash") ?? "";
        const hashVersion = fmGet(fm, "i18n_hash_version");
        map.set(rel, {
          text: canonicalText,
          sourceHash: fmGet(fm, "i18n_source_hash") ?? "",
          provenance,
          // Version 1 hashed the pre-render translator output, while load()
          // returned the post-render on-disk document. Every machine entry was
          // therefore misclassified as a human edit. For legacy machine files,
          // trust the current canonical document once; the next write stamps v2.
          outputHash:
            hashVersion === "2" || provenance === "human" ? storedOutputHash : hash(canonicalText),
          stale: fmGet(fm, "i18n_stale") === "true",
        });
      }
      return map;
    },

    async write(locale, entries) {
      for (const [id, entry] of entries) {
        const abs = join(root, locale, id);
        await mkdir(dirname(abs), { recursive: true });
        const table = tokenTables.get(id) ?? [];
        const undone = restoreDocs(stripI18nFrontmatter(entry.text), table);
        const linked = quoteFrontmatterScalars(rewriteLinks(undone, locale));
        const meta = {
          i18n_source_hash: entry.sourceHash,
          i18n_provenance: entry.provenance,
          i18n_output_hash: "",
          i18n_hash_version: "2",
          ...(entry.stale ? { i18n_stale: "true" } : {}),
        };
        // Hash what load() will read back (the written file minus i18n_* keys),
        // not the pre-render text, so the stored hash round-trips (#884).
        meta.i18n_output_hash = hash(stripI18nFrontmatter(upsertFrontmatter(linked, meta)));
        const body = upsertFrontmatter(linked, meta);
        // An import writes only what changed. A page whose body and stamps already
        // match is left alone, so a re-import does not re-stamp the whole tree (#884).
        const existing = await readFile(abs, "utf8").catch(() => null);
        if (existing !== null && unchangedPage(existing, body)) continue;
        await writeFile(abs, body, "utf8");
      }
    },

    // Adapter extra (not part of the 3-method contract): write the English body
    // under the locale path, flagged so a real translation replaces it later.
    async writeFallback(locale, id) {
      const abs = join(root, locale, id);
      const original = await readFile(join(root, id), "utf8");
      await mkdir(dirname(abs), { recursive: true });
      const linked = rewriteLinks(original, locale);
      const flagged = upsertFrontmatter(linked, { i18n_fallback: "true" });
      await writeFile(abs, flagged, "utf8");
    },
  };
}

export const adapter = createDocsAdapter();
