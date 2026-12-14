// docx-to-markdown integration suite.
// Requires pandoc. CI integration shards do not install it, so the suite skips
// there; the fleet hosts and docker/Dockerfile.test both have it.

import { pandocAvailable } from "@snapotter/doc-engine";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const TINY_DOCX = readFixture(fixtures.document.tiny("docx"));
const DOCX_WITH_IMAGE = readFixture(fixtures.document.docxWithImage);
const TRUNCATED_DOCX = readFixture(fixtures.document.hostile.truncatedDocx);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(filename: string, content: Buffer) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify({}) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/docx-to-markdown",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function download(url: string) {
  const res = await testApp.app.inject({ method: "GET", url });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
}

describe.skipIf(!pandocAvailable())("docx-to-markdown (requires pandoc)", () => {
  it("returns a single .md when the document has no images", async () => {
    const res = await runTool("tiny.docx", TINY_DOCX);
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toMatch(/\.md$/);

    const markdown = (await download(envelope.downloadUrl)).toString("utf8");
    expect(markdown.trim()).toBe("SnapOtter test document");
  }, 30_000);

  it("returns a ZIP with a media folder when the document has images", async () => {
    const res = await runTool("with-image.docx", DOCX_WITH_IMAGE);
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toMatch(/\.zip$/);

    const zip = new AdmZip(await download(envelope.downloadUrl));
    const names = zip.getEntries().map((entry) => entry.entryName);
    expect(names).toContain("with-image.md");
    const media = names.filter((name) => name.startsWith("media/"));
    expect(media).toHaveLength(1);

    const markdown = zip.readAsText("with-image.md");
    expect(markdown).toContain("# Report");
    // The image link must point at the archive entry, never an absolute path.
    expect(markdown).toContain(media[0]);
    expect(markdown).not.toMatch(/src="\//);
    expect(markdown).not.toMatch(/\]\(\//);
  }, 30_000);

  it("refuses a corrupt DOCX with DOCUMENT_UNREADABLE", async () => {
    const res = await runTool("truncated.docx", TRUNCATED_DOCX);
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("DOCUMENT_UNREADABLE");
  }, 30_000);
});

it("rejects an unsupported file type with 415", async () => {
  const res = await runTool("readme.txt", Buffer.from("hello"));
  expect(res.statusCode).toBe(415);
});
