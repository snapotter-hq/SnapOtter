import { readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { type FontStyleKey, findPdfEditorFont, PDF_EDITOR_FONTS } from "@snapotter/shared";
import { env } from "../../config.js";

/**
 * Catalog fonts resolved to files under PDF_EDITOR_FONT_DIRS.
 *
 * Only catalog file names are ever looked up, so no request data reaches a
 * path. The scan is cached per configured value: font packages change only
 * with the image, and a rescan on every apply would stat the same dirs again.
 */

const STYLE_KEYS: readonly FontStyleKey[] = ["regular", "bold", "italic", "boldItalic"];

let cache: { dirs: string; files: Map<string, string> } | null = null;

function scan(dirs: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const dir of dirs.split(":")) {
    if (!dir || !isAbsolute(dir)) continue;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (files.has(name)) continue;
      const path = join(dir, name);
      try {
        if (statSync(path).isFile()) files.set(name, path);
      } catch {
        // A dangling symlink or a file removed mid-scan is simply not installed.
      }
    }
  }
  return files;
}

function installedFiles(): Map<string, string> {
  const dirs = env.PDF_EDITOR_FONT_DIRS;
  if (!cache || cache.dirs !== dirs) cache = { dirs, files: scan(dirs) };
  return cache.files;
}

export function clearFontPathCache(): void {
  cache = null;
}

/**
 * The `fonts` argument of doc_editor_apply: `"<fontId>:<style>"` to an
 * absolute path, `path#index` for a face inside a .ttc, or null when the file
 * is not installed (the script then falls back to the builtin face). Styles a
 * font does not ship are left out; FontResolver walks the fallback chain.
 */
export function resolveFontPaths(): Record<string, string | null> {
  const files = installedFiles();
  const out: Record<string, string | null> = {};
  for (const font of PDF_EDITOR_FONTS) {
    for (const style of STYLE_KEYS) {
      const spec = font.files[style];
      if (!spec) continue;
      const path = spec.file ? files.get(spec.file) : undefined;
      out[`${font.id}:${style}`] = path
        ? spec.index !== undefined
          ? `${path}#${spec.index}`
          : path
        : null;
    }
  }
  return out;
}

/**
 * The installed file for a browser-loadable catalog font in exactly this
 * style, or null. No fallback: the browser asks only for styles that exist.
 */
export function fontFilePath(fontId: string, style: string): string | null {
  const font = findPdfEditorFont(fontId);
  if (!font?.web || !(STYLE_KEYS as readonly string[]).includes(style)) return null;
  const spec = font.files[style as FontStyleKey];
  if (!spec?.file || spec.index !== undefined) return null;
  return installedFiles().get(spec.file) ?? null;
}
