// scripts/i18n/lib/docs-md-text.mjs
// Pure docs-markdown text transforms shared by the docs adapter and the release
// version sync. This module must not import the TypeScript locale list
// (shared-i18n.mjs), so plain `node` can load it from scripts/sync-version.sh.
import { fingerprint } from "./mask.mjs";
import { slugify } from "./slugify.mjs";

// Docs-dialect masking tokens (distinct delimiters from the shared mask lib so
// the two layers never collide). Like the shared tokens, each carries a short
// fingerprint of its literal so a moved token restores to its own span (#5892).
const DTOKEN = (i, fp) => `⟦DOCS${i}:${fp}⟧`;
const DTOKEN_RE = /⟦DOCS\d+(?::[0-9a-f]+)?⟧/g;
const DTOKEN_PARTS = /^⟦DOCS(\d+)(?::([0-9a-f]+))?⟧$/;

/**
 * Split frontmatter from body. Returns { fm, body } where fm is the raw
 * frontmatter block WITHOUT the fences (or null), and body is everything after.
 * @param {string} text
 * @returns {{ fm: string|null, body: string }}
 */
export function splitFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: null, body: text };
  return { fm: m[1], body: text.slice(m[0].length) };
}

/**
 * Read a single scalar value from a raw frontmatter block, e.g. key: value.
 * @param {string|null} fm
 * @param {string} key
 * @returns {string|undefined}
 */
export function fmGet(fm, key) {
  if (!fm) return undefined;
  const m = fm.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!m) return undefined;
  return m[1].trim().replace(/^["']|["']$/g, "");
}

/**
 * Split a body into fenced-code segments and prose segments so heading/anchor and
 * docs-mask logic never touch lines inside ``` fences.
 * @param {string} body
 * @returns {Array<{ code: boolean, text: string }>}
 */
export function segmentFences(body) {
  const parts = [];
  const re = /(^|\n)(```|~~~)[\s\S]*?\n\2/g;
  let last = 0;
  let m;
  while ((m = re.exec(body)) !== null) {
    if (m.index > last) parts.push({ code: false, text: body.slice(last, m.index) });
    parts.push({ code: true, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < body.length) parts.push({ code: false, text: body.slice(last) });
  return parts;
}

/**
 * Inject `{#slug}` into ATX headings that lack an explicit anchor. Idempotent.
 * Only runs over non-code segments.
 * @param {string} body
 * @returns {string}
 */
export function injectAnchors(body) {
  // De-duplicate slugs exactly like markdown-it-anchor: a base slug already used
  // in the file gets "-1", "-2", ... appended (start index 1). Explicit {#id}
  // anchors already in the source claim their slot too, so injected slugs never
  // collide with them. Seen-set spans every prose segment, matching VitePress.
  const seen = new Set();
  const unique = (base) => {
    let slug = base;
    let i = 1;
    while (seen.has(slug)) {
      slug = `${base}-${i}`;
      i += 1;
    }
    seen.add(slug);
    return slug;
  };
  return segmentFences(body)
    .map((seg) => {
      if (seg.code) return seg.text;
      return seg.text.replace(/^(#{1,6})[ \t]+(.+?)[ \t]*$/gm, (line, hashes, title) => {
        const explicit = title.match(/\{#([^}]+)\}\s*$/);
        if (explicit) {
          seen.add(explicit[1]); // pre-existing anchor claims its slug
          return line;
        }
        const clean = title.replace(/[ \t]+#*$/, ""); // drop optional closing ATX hashes
        return `${hashes} ${clean} {#${unique(slugify(clean))}}`;
      });
    })
    .join("");
}

/**
 * Docs-dialect pre-mask over non-code segments: hide `:::` container markers
 * (keep the title label), `[[toc]]`, and explicit `{#anchor}` slugs so the model
 * never rewrites them. Returns masked text plus the token table.
 * @param {string} body
 * @returns {{ masked: string, tokens: string[] }}
 */
export function maskDocs(body) {
  const tokens = [];
  const push = (v) => {
    tokens.push(v);
    return DTOKEN(tokens.length - 1, fingerprint(v));
  };
  const masked = segmentFences(body)
    .map((seg) => {
      if (seg.code) return seg.text;
      let out = seg.text;
      // ::: type  (mask the "::: type " marker, leave the title text after it)
      out = out.replace(/^(:{3,})[ \t]*([a-zA-Z-]+)[ \t]*/gm, (_m, colons, type) =>
        push(`${colons} ${type} `),
      );
      // bare closing :::
      out = out.replace(/^:{3,}[ \t]*$/gm, (m) => push(m));
      // [[toc]]
      out = out.replace(/\[\[toc\]\]/gi, (m) => push(m));
      // explicit {#anchor}
      out = out.replace(/\{#[^}\n]+\}/g, (m) => push(m));
      return out;
    })
    .join("");
  return { masked, tokens };
}

/**
 * Restore docs-dialect tokens. As with the shared layer, each token resolves
 * through the fingerprint it carries, so a moved token restores to its own
 * literal; an unanchored, invented, or over-copied token stays in place.
 * @param {string} masked
 * @param {string[]} tokens
 * @returns {string}
 */
export function restoreDocs(masked, tokens) {
  const byFp = new Map();
  const budget = new Map();
  for (const value of tokens) {
    const fp = fingerprint(value);
    if (!byFp.has(fp)) byFp.set(fp, value);
    budget.set(fp, (budget.get(fp) ?? 0) + 1);
  }
  return String(masked).replace(DTOKEN_RE, (t) => {
    const m = t.match(DTOKEN_PARTS);
    if (!m?.[2]) return t;
    const index = Number(m[1]);
    const fp = m[2];
    const exact = tokens[index];
    const literal = exact !== undefined && fingerprint(exact) === fp ? exact : byFp.get(fp);
    if (literal === undefined) return t;
    const left = budget.get(fp) ?? 0;
    if (left <= 0) return t;
    budget.set(fp, left - 1);
    return literal;
  });
}

/**
 * Rewrite internal absolute links (/guide/x, /tools/y, /api/z) to /<locale>/...
 * Leaves external URLs, already-prefixed links, and root asset paths alone.
 * @param {string} body
 * @param {string} locale
 * @returns {string}
 */
export function rewriteLinks(body, locale) {
  return body.replace(/(\]\()(\/[^)\s]*)(\))/g, (_m, open, url, close) => {
    if (url.startsWith(`/${locale}/`)) return `${open}${url}${close}`;
    // Do not prefix asset paths VitePress serves from root public/.
    if (/^\/(fonts|screenshots|logo|favicon|apple-touch|og-|llms)/.test(url)) {
      return `${open}${url}${close}`;
    }
    return `${open}/${locale}${url}${close}`;
  });
}

/**
 * Insert or replace scalar frontmatter keys, preserving existing ones.
 * @param {string} text
 * @param {Record<string,string>} fields
 * @returns {string}
 */
export function upsertFrontmatter(text, fields) {
  const { fm, body } = splitFrontmatter(text);
  const lines = fm != null ? fm.split("\n") : [];
  const seen = new Set();
  const next = lines.map((line) => {
    const m = line.match(/^([A-Za-z0-9_]+):/);
    if (m && fields[m[1]] !== undefined) {
      seen.add(m[1]);
      return `${m[1]}: ${fields[m[1]]}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(fields)) {
    if (!seen.has(k)) next.push(`${k}: ${v}`);
  }
  return `---\n${next.join("\n")}\n---\n${body}`;
}

// The value of one i18n_* stamp in a page's frontmatter, unquoted, or undefined.
export function stampOf(text, key) {
  const m = text.match(new RegExp(`^${key}: (.*)$`, "m"));
  return m ? m[1].replace(/^"(.*)"$/, "$1") : undefined;
}

/**
 * Remove pipeline-owned metadata before hashing or rendering a stored document.
 * The returned text is the canonical localized document a person can edit: it
 * includes rendered links/anchors/frontmatter quoting, but excludes the
 * self-referential i18n bookkeeping fields.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripI18nFrontmatter(text) {
  const { fm, body } = splitFrontmatter(text);
  if (fm == null) return text;
  const kept = fm.split("\n").filter((line) => !/^i18n_[A-Za-z0-9_]+:/.test(line));
  return kept.length > 0 ? `---\n${kept.join("\n")}\n---\n${body}` : body;
}

// True when re-writing a page would change nothing a reader or the pipeline
// reads: the same body and the same source, provenance and stale stamps.
export function unchangedPage(existing, next) {
  if (stripI18nFrontmatter(existing) !== stripI18nFrontmatter(next)) return false;
  return ["i18n_source_hash", "i18n_provenance", "i18n_stale"].every(
    (key) => stampOf(existing, key) === stampOf(next, key),
  );
}

/**
 * Double-quote bare `description`/`title` frontmatter values so a translated
 * value containing a colon, `#`, or other YAML-significant character does not
 * break frontmatter parsing (VitePress loads it as YAML).
 * @param {string} text
 * @returns {string}
 */
export function quoteFrontmatterScalars(text) {
  const { fm, body } = splitFrontmatter(text);
  if (fm == null) return text;
  const next = fm.split("\n").map((line) => {
    const m = line.match(/^(description|title):[ \t]*(.*)$/);
    if (!m) return line;
    const val = m[2];
    // Leave empty, already-quoted, or block-scalar values alone.
    if (val === "" || /^["'|>]/.test(val)) return line;
    const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `${m[1]}: "${escaped}"`;
  });
  return `---\n${next.join("\n")}\n---\n${body}`;
}

/**
 * Build the docs adapter's source unit from an anchored English body. The source
 * hash covers the frontmatter plus the docs-masked body, so a release sync must
 * recompute it with this exact function to stay in step with extract().
 * @param {string|null} fm
 * @param {string} anchored
 * @returns {{ masked: string, tokens: string[], sourceText: string }}
 */
export function sourceTextFromParts(fm, anchored) {
  const { masked, tokens } = maskDocs(anchored);
  const sourceText = fm != null ? `---\n${fm}\n---\n${masked}` : masked;
  return { masked, tokens, sourceText };
}

/**
 * Compute the source text (and therefore the source hash) an English docs page
 * would produce, without touching disk. Mirrors extract(): split frontmatter,
 * inject anchors, docs-mask the body, reassemble.
 * @param {string} text raw English markdown file contents
 * @returns {string}
 */
export function buildSourceText(text) {
  const { fm, body } = splitFrontmatter(text);
  return sourceTextFromParts(fm, injectAnchors(body)).sourceText;
}
