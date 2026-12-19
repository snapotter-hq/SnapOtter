// epub-convert integration suite.
// Requires pandoc (and WeasyPrint for the pdf case). docker/Dockerfile.test
// installs both and the lane sets REQUIRE_PYTHON_WEASYPRINT=1, so
// `pnpm test:docker` runs this; dev Macs skip the cases they lack.

import { pandocAvailable } from "@snapotter/doc-engine";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import { hasWeasyprint } from "../../../helpers/python-gate.js";
import { startRequestRecorder } from "../../../helpers/request-recorder.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const EPUB = readFixture(fixtures.document.tiny("epub"));
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Build a minimal valid epub in memory containing a remote image reference and
 * an external link. `imageOrigin` points the image at a caller-supplied host so
 * a test can prove nothing ever asked for it; the default closed port keeps the
 * pandoc-only cases self-contained. When `includeLocalImage` is true, also
 * embeds a 1x1 PNG in the EPUB manifest and chapter so tests can verify local
 * book media is preserved while remote refs stay uninlined.
 */
function buildRemoteRefEpub(imageOrigin = "http://127.0.0.1:9", includeLocalImage = false): Buffer {
  const zip = new AdmZip();
  // mimetype must be first entry, stored (no compression)
  zip.addFile("mimetype", Buffer.from("application/epub+zip"), "", 0o644);
  zip.addFile(
    "META-INF/container.xml",
    Buffer.from(
      `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    ),
  );
  const imgManifest = includeLocalImage
    ? '\n    <item id="img1" href="images/local.png" media-type="image/png"/>'
    : "";
  zip.addFile(
    "OEBPS/content.opf",
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:00000000-0000-0000-0000-000000000001</dc:identifier>
    <dc:title>RemoteRefBook</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2024-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>${imgManifest}
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
    ),
  );
  if (includeLocalImage) {
    zip.addFile("OEBPS/images/local.png", PNG_1X1);
  }
  const localImgTag = includeLocalImage ? '\n  <img src="images/local.png" alt="local-fig"/>' : "";
  zip.addFile(
    "OEBPS/chapter1.xhtml",
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>RemoteRefBook</title></head>
<body>
  <h1>RemoteRefBook</h1>
  <p>Content for remote-ref SSRF test.</p>
  <p>See <a href="https://example.com">the publisher</a>.</p>${localImgTag}
  <img src="${imageOrigin}/x.png" alt="remote"/>
</body>
</html>`,
    ),
  );
  return zip.toBuffer();
}

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(filename: string, content: Buffer, settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/epub-convert",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

/**
 * epub-convert is a "long" tool: it returns 202 + jobId and runs async. Poll the
 * job row to completion, then download the output via the job download route.
 * Mirrors the pattern the pdf-chain tests below already use.
 */
async function convertAndDownload(
  filename: string,
  content: Buffer,
  settings: Record<string, unknown>,
) {
  const res = await runTool(filename, content, settings);
  expect(res.statusCode).toBe(202);
  const { jobId } = JSON.parse(res.body);
  const { db, schema } = await import("../../../../apps/api/src/db/index.js");
  const { eq } = await import("drizzle-orm");
  let row: { status: string; outputRefs: unknown; error: { message: string } | null } | undefined;
  for (let i = 0; i < 120; i++) {
    [row] = await db
      .select({
        status: schema.jobs.status,
        outputRefs: schema.jobs.outputRefs,
        error: schema.jobs.error,
      })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId));
    if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (row?.status !== "completed") {
    throw new Error(
      `epub-convert job ${jobId} ${row?.status}: ${row?.error?.message ?? "unknown"}`,
    );
  }
  const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
  const dl = await testApp.app.inject({
    method: "GET",
    url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
  });
  expect(dl.statusCode).toBe(200);
  return dl;
}

describe.skipIf(!pandocAvailable())("epub-convert (requires pandoc)", () => {
  it("converts epub to HTML containing source text", async () => {
    const dl = await convertAndDownload("tiny.epub", EPUB, { format: "html" });
    expect(dl.payload).toContain("SnapOtter test epub");
  }, 90_000);

  it("converts epub to DOCX with PK magic", async () => {
    const dl = await convertAndDownload("tiny.epub", EPUB, { format: "docx" });
    expect(dl.rawPayload.subarray(0, 2).toString()).toBe("PK");
  }, 90_000);

  it("converts an epub with a remote ref without fetching it (no SSRF)", async () => {
    const remoteEpub = buildRemoteRefEpub();
    // The book references a remote image on a closed port (127.0.0.1:9).
    // runPandoc always passes --sandbox (PandocPure), so even with
    // selfContained: true the conversion completes from the book's own
    // MediaBag and never fetches or base64-inlines the remote ref.
    const dl = await convertAndDownload("remote.epub", remoteEpub, { format: "html" });
    expect(dl.payload).toContain("RemoteRefBook");
    expect(dl.payload).not.toContain("base64");
  }, 90_000);

  it("converts epub to Markdown containing source text", async () => {
    const dl = await convertAndDownload("tiny.epub", EPUB, { format: "md" });
    expect(dl.payload.length).toBeGreaterThan(0);
    expect(dl.payload).toContain("SnapOtter");
  }, 90_000);

  it("converts epub to Markdown without pandoc anchor artifacts", async () => {
    // Pandoc's EPUB reader wraps each chapter in a span whose id is the
    // chapter href. The default markdown writer turns it into
    // `[]{#chapter.xhtml}` (or a raw <span id=...>) at the top of the file
    // (#4381). The output should be plain Markdown with the body intact.
    const dl = await convertAndDownload("tiny.epub", EPUB, { format: "md" });
    expect(dl.payload).toContain("SnapOtter test epub");
    expect(dl.payload).not.toMatch(/\[\]\{#[^}]*\}/);
    expect(dl.payload).not.toMatch(/<span\b[^>]*\bid=/);
    expect(dl.payload).not.toMatch(/^#+ .*\{#[^}]*\}$/m);
  }, 90_000);

  it("inlines embedded EPUB images as data: URIs in HTML output without fetching remote refs", async () => {
    const illustratedEpub = buildRemoteRefEpub("http://127.0.0.1:9", true);
    const dl = await convertAndDownload("illustrated.epub", illustratedEpub, { format: "html" });
    expect(dl.payload).toContain("RemoteRefBook");
    expect(dl.payload).toContain(`data:image/png;base64,${PNG_1X1.toString("base64")}`);
    expect(dl.payload).toContain("127.0.0.1:9/x.png");
  }, 90_000);

  it("classifies a non-EPUB zip container as a 400 input error", async () => {
    const zip = new AdmZip();
    zip.addFile("hello.txt", Buffer.from("not an epub"));
    const res = await runTool("not-an-epub.epub", zip.toBuffer(), { format: "html" });
    expect(res.statusCode).toBe(202);
    const { jobId } = JSON.parse(res.body);
    const { db, schema } = await import("../../../../apps/api/src/db/index.js");
    const { eq } = await import("drizzle-orm");
    let row:
      | { status: string; error: { message?: string; httpStatus?: number } | null }
      | undefined;
    for (let i = 0; i < 120; i++) {
      [row] = await db
        .select({ status: schema.jobs.status, error: schema.jobs.error })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, jobId));
      if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(row?.status).toBe("failed");
    expect(row?.error?.httpStatus).toBe(400);
  }, 90_000);
});

describe.skipIf(!pandocAvailable() || !hasWeasyprint)(
  "epub-convert pdf (requires pandoc + weasyprint)",
  () => {
    it("converts a book with an external link and never fetches its remote image", async () => {
      // A link in the colophon is close to universal, and the pre-scan read
      // every href as a fetch, so most books could not be converted at all
      // (#1157). This is the two-hop path: pandoc keeps both refs in the
      // intermediate HTML (rewriting http:// to http:/ on the way), and
      // WeasyPrint's url_fetcher is what stops the image from being read.
      // The image points at a live recorder, so an empty log means refused
      // rather than unreachable.
      const remote = await startRequestRecorder();
      try {
        await remote.probe();
        const remoteEpub = buildRemoteRefEpub(remote.origin, true);
        const dl = await convertAndDownload("remote.epub", remoteEpub, { format: "pdf" });
        expect(dl.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
        expect(remote.requests).toEqual([]);
        expect(remote.connections()).toBe(0);
      } finally {
        await remote.close();
      }
    }, 90_000);

    it("converts epub to PDF via the weasyprint chain", async () => {
      const res = await runTool("tiny.epub", EPUB, { format: "pdf" });
      // Long hint: expects 202 with jobId
      expect(res.statusCode).toBe(202);
      const { jobId } = JSON.parse(res.body);
      const { db, schema } = await import("../../../../apps/api/src/db/index.js");
      const { eq } = await import("drizzle-orm");
      let row: { status: string; outputRefs: unknown } | undefined;
      for (let i = 0; i < 120; i++) {
        [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
        if (row && ["completed", "failed", "canceled"].includes(row.status)) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!row) throw new Error("job row not found after polling");
      expect(row.status).toBe("completed");
      const outName = (row.outputRefs as string[])[0].split("/").pop() as string;
      const dl = await testApp.app.inject({
        method: "GET",
        url: `/api/v1/download/${jobId}/${encodeURIComponent(outName)}`,
      });
      expect(dl.statusCode).toBe(200);
      expect(dl.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    }, 90_000);
  },
);

// Ungated tests: run locally without pandoc
it("rejects missing format with 400", async () => {
  const res = await runTool("tiny.epub", EPUB, {});
  expect(res.statusCode).toBe(400);
});
