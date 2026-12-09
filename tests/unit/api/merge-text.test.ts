/**
 * merge-text joins text, Markdown and email files into one, in the order given
 * (#1101, #5049).
 *
 * Each file loses its BOM and trailing blank lines so the separator sits
 * cleanly between documents, the output ends in exactly one newline, and a
 * file that is not UTF-8 text is refused by name instead of being mangled.
 * An .eml message becomes a short From / To / Date / Subject block plus its
 * plain-text body, with attachment names listed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InputValidationError } from "../../../apps/api/src/modality/contract.js";
import { mergeTexts } from "../../../apps/api/src/routes/tools/merge-text.js";

const file = (filename: string, text: string | Buffer) => ({
  filename,
  buffer: typeof text === "string" ? Buffer.from(text, "utf8") : text,
});

const sampleEml = () =>
  readFileSync(join(import.meta.dirname, "../../fixtures/data/email/sample.eml"));

describe("mergeTexts", () => {
  it("joins files in the given order with a blank line between them", async () => {
    const out = await mergeTexts(
      [file("b.txt", "second\n"), file("a.txt", "first\n")],
      "blank-line",
    );
    expect(out.text).toBe("second\n\nfirst\n");
  });

  it("puts a horizontal rule between documents", async () => {
    const out = await mergeTexts([file("a.md", "# A\n"), file("b.md", "# B")], "rule");
    expect(out.text).toBe("# A\n\n---\n\n# B\n");
  });

  it("heads each Markdown document with its filename", async () => {
    const out = await mergeTexts(
      [file("notes/one.md", "alpha\n"), file("two.markdown", "beta\n")],
      "filename-heading",
    );
    expect(out.text).toBe("# one.md\n\nalpha\n\n# two.markdown\n\nbeta\n");
  });

  it("heads plain-text documents with a marker line instead of a Markdown heading", async () => {
    const out = await mergeTexts(
      [file("a.txt", "alpha"), file("b.log", "beta")],
      "filename-heading",
    );
    expect(out.text).toBe("==> a.txt <==\n\nalpha\n\n==> b.log <==\n\nbeta\n");
  });

  it("strips a UTF-8 BOM and trailing blank lines from each file", async () => {
    const out = await mergeTexts(
      [file("a.txt", "\uFEFFalpha\n\n\n"), file("b.txt", "\uFEFFbeta\r\n\r\n")],
      "blank-line",
    );
    expect(out.text).toBe("alpha\n\nbeta\n");
  });

  it("keeps a file's leading whitespace and inner blank lines", async () => {
    const out = await mergeTexts(
      [file("a.md", "    code\n\npara\n"), file("b.md", "x")],
      "blank-line",
    );
    expect(out.text).toBe("    code\n\npara\n\nx\n");
  });

  it("names the output after the shared extension when every input has it", async () => {
    expect(await mergeTexts([file("a.md", "a"), file("b.MD", "b")], "blank-line")).toMatchObject({
      filename: "merged.md",
      contentType: "text/markdown",
    });
    expect(await mergeTexts([file("a.log", "a"), file("b.log", "b")], "blank-line")).toMatchObject({
      filename: "merged.log",
      contentType: "text/plain",
    });
  });

  it("never labels joined CSVs as CSV, since each file brings its own header row", async () => {
    expect(
      await mergeTexts([file("a.csv", "h\n1"), file("b.csv", "h\n2")], "blank-line"),
    ).toMatchObject({
      filename: "merged.txt",
      contentType: "text/plain",
    });
  });

  it("uses CRLF separators when every file uses CRLF", async () => {
    const out = await mergeTexts(
      [file("a.txt", "a1\r\na2\r\n"), file("b.txt", "b1\r\nb2")],
      "rule",
    );
    expect(out.text).toBe("a1\r\na2\r\n\r\n---\r\n\r\nb1\r\nb2\r\n");
  });

  it("falls back to LF separators when line endings are mixed", async () => {
    const out = await mergeTexts(
      [file("a.txt", "a1\r\na2"), file("b.txt", "b1\nb2")],
      "blank-line",
    );
    expect(out.text).toBe("a1\r\na2\n\nb1\nb2\n");
  });

  it("trims a long trailing whitespace run quickly", async () => {
    const padded = `${" ".repeat(1_000_000)}x${" ".repeat(1_000_000)}`;
    const started = performance.now();
    const out = await mergeTexts([file("a.txt", padded), file("b.txt", "y")], "blank-line");
    expect(out.text.endsWith("x\n\ny\n")).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("treats .md and .markdown as the same Markdown output", async () => {
    expect(
      (await mergeTexts([file("a.md", "a"), file("b.markdown", "b")], "blank-line")).filename,
    ).toBe("merged.md");
  });

  it("falls back to plain text when the inputs mix extensions", async () => {
    expect(await mergeTexts([file("a.md", "a"), file("b.txt", "b")], "blank-line")).toMatchObject({
      filename: "merged.txt",
      contentType: "text/plain",
    });
  });

  it("keeps an empty file as an empty section rather than dropping it", async () => {
    const out = await mergeTexts([file("a.txt", ""), file("b.txt", "beta")], "rule");
    expect(out.text).toBe("\n\n---\n\nbeta\n");
  });

  it("refuses a binary file and names it", async () => {
    const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]);
    await expect(
      mergeTexts([file("a.txt", "ok"), file("photo.txt", bin)], "blank-line"),
    ).rejects.toThrow(InputValidationError);
    await expect(
      mergeTexts([file("a.txt", "ok"), file("photo.txt", bin)], "blank-line"),
    ).rejects.toThrow(/photo\.txt/);
  });

  it("refuses a file with NUL bytes even when it decodes as UTF-8", async () => {
    const nul = Buffer.from("PK\u0000\u0000archive", "utf8");
    await expect(
      mergeTexts([file("a.txt", "ok"), file("notes.txt", nul)], "blank-line"),
    ).rejects.toThrow(/notes\.txt is not a text file/);
  });

  it("refuses a file that is not valid UTF-8", async () => {
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9]);
    await expect(
      mergeTexts([file("a.txt", "ok"), file("cafe.txt", latin1)], "blank-line"),
    ).rejects.toThrow(/cafe\.txt.*UTF-8/);
  });

  it("needs at least two files", async () => {
    await expect(mergeTexts([file("a.txt", "a")], "blank-line")).rejects.toThrow(
      InputValidationError,
    );
  });
});

describe("mergeTexts with .eml messages", () => {
  it("flattens an email into a header block and its plain-text body", async () => {
    const out = await mergeTexts(
      [file("mail.eml", sampleEml()), file("after.txt", "after")],
      "blank-line",
    );
    expect(out.text).toContain("From: Alice Müller <alice@example.com>");
    expect(out.text).toContain("To: Bob <bob@example.com>");
    expect(out.text).toContain("Date: 2026-12-09T10:00:00.000Z");
    expect(out.text).toContain("Subject: Hello from München");
    expect(out.text).toContain("Attachments: notes.txt");
    expect(out.text).toContain(
      "Das café ist offen. This line is long and wraps with a soft break right here.",
    );
    expect(out.text).toContain("right here.\n\nafter\n");
    expect(out.text).not.toContain("--outer");
    expect(out.text).not.toContain("PGh0bWw");
  });

  it("converts an HTML-only body to text when there is no plain part", async () => {
    const html = [
      "From: sender@example.com",
      "Subject: HTML only",
      'Content-Type: text/html; charset="utf-8"',
      "",
      "<p>Hello <b>world</b></p>",
      "",
    ].join("\n");
    const out = await mergeTexts([file("html.eml", html), file("b.txt", "tail")], "blank-line");
    expect(out.text).toContain("Hello world");
    expect(out.text).not.toContain("<p>");
  });

  it("names the output merged.txt when every input is an email", async () => {
    const out = await mergeTexts(
      [file("one.eml", sampleEml()), file("two.eml", sampleEml())],
      "blank-line",
    );
    expect(out).toMatchObject({ filename: "merged.txt", contentType: "text/plain" });
  });

  it("returns just the body when the message has no display headers", async () => {
    const raw = "Content-Type: text/plain; charset=utf-8\n\nplain body\n";
    const out = await mergeTexts([file("bare.eml", raw), file("b.txt", "tail")], "blank-line");
    expect(out.text).toBe("plain body\n\ntail\n");
  });

  it("keeps a sender-controlled display name on one line", async () => {
    const raw = [
      "From: =?UTF-8?Q?Eve=0ABcc=3A_victim@example.com?= <eve@example.com>",
      "Subject: folded name",
      'Content-Type: text/plain; charset="utf-8"',
      "",
      "body",
      "",
    ].join("\n");
    const out = await mergeTexts([file("inject.eml", raw), file("b.txt", "tail")], "blank-line");
    expect(out.text).toContain("From: Eve Bcc: victim@example.com <eve@example.com>");
    expect(out.text).not.toContain("\nBcc: victim@example.com");
  });

  it("heads an email section with its filename like any other file", async () => {
    const out = await mergeTexts(
      [file("mail.eml", sampleEml()), file("b.txt", "tail")],
      "filename-heading",
    );
    expect(out.text.startsWith("==> mail.eml <==\n\nFrom: Alice Müller")).toBe(true);
  });
});
