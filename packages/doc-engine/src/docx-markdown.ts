import type { Dirent } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { type PandocOptions, runPandoc } from "./pandoc.js";

export interface DocxMarkdownResult {
  /** Where pandoc wrote the Markdown, already with relative media links. */
  markdownPath: string;
  /** Directory holding the extracted images, mirroring the paths in `mediaFiles`. */
  mediaDir: string;
  /** Image paths relative to `mediaDir`, POSIX separators. Empty when the document has no images. */
  mediaFiles: string[];
}

/**
 * Pandoc writes extracted images under `<extractDir>/media/` and links them by
 * absolute path. The output is meant to travel in an archive, so strip the
 * extract directory and leave the path relative to the folder beside the `.md`.
 */
export function relativizeMediaLinks(markdown: string, extractDir: string): string {
  return markdown.replaceAll(`${extractDir}${sep}`, "");
}

async function listFiles(dir: string, prefix = ""): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(join(dir, prefix), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const out: string[] = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(dir, path)));
    else out.push(path);
  }
  return out.sort();
}

/**
 * Convert a `.docx` to GitHub-flavored Markdown with pandoc, extracting images
 * into `workDir/media`. Pandoc drops the media folder when the document has
 * none, which is how the caller tells a single-file result from an archive.
 *
 * `--extract-media` needs an absolute path or pandoc writes into the process
 * working directory, and it works alongside `--sandbox` on pandoc 3.10.
 */
export async function docxToMarkdown(
  inPath: string,
  workDir: string,
  opts: PandocOptions = {},
): Promise<DocxMarkdownResult> {
  const extractDir = join(workDir, "media");
  const markdownPath = join(workDir, "out.md");
  await runPandoc(inPath, markdownPath, {
    ...opts,
    extraArgs: ["-t", "gfm", `--extract-media=${extractDir}`, ...(opts.extraArgs ?? [])],
  });

  const markdown = await readFile(markdownPath, "utf8");
  await writeFile(markdownPath, relativizeMediaLinks(markdown, extractDir));

  return { markdownPath, mediaDir: extractDir, mediaFiles: await listFiles(extractDir) };
}
