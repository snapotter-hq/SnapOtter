import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runPandoc = vi.fn<(inPath: string, outPath: string, opts: unknown) => Promise<void>>();

vi.mock("../src/pandoc.js", () => ({
  runPandoc: (inPath: string, outPath: string, opts: unknown) => runPandoc(inPath, outPath, opts),
}));

const { docxToMarkdown, relativizeMediaLinks } = await import("../src/docx-markdown.js");

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "docx-markdown-"));
  runPandoc.mockReset();
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("relativizeMediaLinks", () => {
  it("strips the extract directory from every media link", () => {
    const markdown =
      '<img src="/tmp/job/media/media/rId9.png" />\n\n![x](/tmp/job/media/media/a.png)';
    expect(relativizeMediaLinks(markdown, "/tmp/job/media")).toBe(
      '<img src="media/rId9.png" />\n\n![x](media/a.png)',
    );
  });

  it("leaves a link that is not under the extract directory alone", () => {
    const markdown = "![x](https://example.com/pic.png)";
    expect(relativizeMediaLinks(markdown, "/tmp/job/media")).toBe(markdown);
  });

  it("treats the prefix literally rather than as a pattern", () => {
    const markdown = "![x](/tmp/a+b/media/media/x.png)";
    expect(relativizeMediaLinks(markdown, "/tmp/a+b/media")).toBe("![x](media/x.png)");
  });
});

describe("docxToMarkdown", () => {
  it("converts to gfm and extracts media into the work directory", async () => {
    runPandoc.mockImplementation(async (_in, outPath, opts) => {
      const extractDir = (opts as { extraArgs: string[] }).extraArgs
        .find((arg) => arg.startsWith("--extract-media="))
        ?.slice("--extract-media=".length);
      if (!extractDir) throw new Error("no --extract-media");
      await mkdir(join(extractDir, "media"), { recursive: true });
      await writeFile(join(extractDir, "media", "rId9.png"), "png");
      await writeFile(outPath, `# Title\n\n![a red dot](${extractDir}/media/rId9.png)\n`);
    });

    const result = await docxToMarkdown("/in.docx", workDir);

    expect(result.markdownPath).toBe(join(workDir, "out.md"));
    expect(result.mediaFiles).toEqual(["media/rId9.png"]);
    expect(await readFile(result.markdownPath, "utf8")).toBe(
      "# Title\n\n![a red dot](media/rId9.png)\n",
    );
    const opts = runPandoc.mock.calls[0]?.[2] as { extraArgs: string[] };
    expect(opts.extraArgs.slice(0, 2)).toEqual(["-t", "gfm"]);
    expect(opts.extraArgs[2]).toBe(`--extract-media=${join(workDir, "media")}`);
  });

  it("returns no media files when pandoc writes none", async () => {
    runPandoc.mockImplementation(async (_in, outPath) => {
      await writeFile(outPath, "SnapOtter test document\n");
    });

    const result = await docxToMarkdown("/in.docx", workDir);

    expect(result.mediaFiles).toEqual([]);
    expect(await readFile(result.markdownPath, "utf8")).toBe("SnapOtter test document\n");
  });

  it("forwards the abort signal to pandoc", async () => {
    runPandoc.mockImplementation(async (_in, outPath) => {
      await writeFile(outPath, "text\n");
    });
    const controller = new AbortController();

    await docxToMarkdown("/in.docx", workDir, { signal: controller.signal });

    const opts = runPandoc.mock.calls[0]?.[2] as { signal: AbortSignal };
    expect(opts.signal).toBe(controller.signal);
  });
});
