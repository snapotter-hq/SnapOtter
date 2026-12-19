import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

type Part = { filename: string; content: Buffer | string; contentType?: string };

async function mergeText(parts: Part[], settings: Record<string, unknown> = {}) {
  const { body, contentType } = createMultipartPayload([
    ...parts.map((p) => ({
      name: "file",
      filename: p.filename,
      contentType: p.contentType ?? "text/plain",
      content: Buffer.isBuffer(p.content) ? p.content : Buffer.from(p.content),
    })),
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/merge-text",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe("merge-text (pure JS, no skipIf)", () => {
  it("merges Markdown files in upload order under filename headings", async () => {
    const res = await mergeText(
      [
        { filename: "b.md", content: "beta\n", contentType: "text/markdown" },
        { filename: "a.md", content: "alpha\n", contentType: "text/markdown" },
      ],
      { separator: "filename-heading" },
    );

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toMatch(/merged\.md$/);

    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);
    expect(dl.payload).toBe("# b.md\n\nbeta\n\n# a.md\n\nalpha\n");
  }, 30_000);

  it("defaults to a blank line between files and plain text for mixed inputs", async () => {
    const res = await mergeText([
      { filename: "notes.txt", content: "one" },
      { filename: "readme.md", content: "two" },
    ]);

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toMatch(/merged\.txt$/);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.payload).toBe("one\n\ntwo\n");
  }, 30_000);

  it("rejects a single file with 400 before running", async () => {
    const res = await mergeText([{ filename: "only.txt", content: "x" }]);
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("rejects an extension outside the accepted list", async () => {
    const res = await mergeText([
      { filename: "a.txt", content: "x" },
      { filename: "photo.png", content: "not really a png" },
    ]);
    expect(res.statusCode).toBe(415);
  }, 30_000);

  it("merges a mixed .txt and .eml upload with the email flattened to text", async () => {
    const eml = [
      "From: Alice <alice@example.com>",
      "To: Bob <bob@example.com>",
      "Date: Wed, 09 Dec 2026 10:00:00 +0000",
      "Subject: Hello",
      'Content-Type: text/plain; charset="utf-8"',
      "",
      "Message body.",
      "",
    ].join("\n");
    const res = await mergeText([
      { filename: "notes.txt", content: "before" },
      { filename: "mail.eml", content: eml, contentType: "message/rfc822" },
    ]);

    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toMatch(/merged\.txt$/);
    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.payload).toBe(
      "before\n\nFrom: Alice <alice@example.com>\nTo: Bob <bob@example.com>\nDate: 2026-12-09T10:00:00.000Z\nSubject: Hello\n\nMessage body.\n",
    );
  }, 30_000);

  it("rejects a binary file renamed to .txt and names it", async () => {
    const res = await mergeText([
      { filename: "a.txt", content: "x" },
      { filename: "photo.txt", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x1a]) },
    ]);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/photo\.txt/);
  }, 30_000);

  it("rejects an unknown separator", async () => {
    const res = await mergeText(
      [
        { filename: "a.txt", content: "x" },
        { filename: "b.txt", content: "y" },
      ],
      { separator: "page-break" },
    );
    expect(res.statusCode).toBe(400);
  }, 30_000);
});
