import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../../apps/api/src/lib/env.js";
import {
  browseWebDavSource,
  normalizeRemoteBrowsePath,
  normalizeRemoteFilePath,
  openWebDavDownload,
  parseWebDavPropfindXml,
  RemoteSourceError,
} from "../../../apps/api/src/lib/remote-sources.js";
import {
  checkConnection,
  configureS3,
  createS3SourceBrowser,
} from "../../../packages/enterprise/src/storage-s3.js";

async function withHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("remote path normalization and traversal guards", () => {
  it("normalizes root and valid nested folder paths", () => {
    expect(normalizeRemoteBrowsePath()).toBe("");
    expect(normalizeRemoteBrowsePath("")).toBe("");
    expect(normalizeRemoteBrowsePath("/")).toBe("");
    expect(normalizeRemoteBrowsePath("Photos/2026")).toBe("Photos/2026");
    expect(normalizeRemoteBrowsePath("/Photos/2026/")).toBe("Photos/2026");
  });

  it.each([
    "..",
    ".",
    "../secret",
    "Photos/../secret",
    "Photos/./sub",
    "Photos//sub",
    "Photos\\sub",
    "Photos\0sub",
    "%2e%2e",
    "Photos/%2e%2e/secret",
    "Photos/%2fsecret",
    "Photos/%5csecret",
  ])("rejects unsafe browse path %j", (bad) => {
    expect(() => normalizeRemoteBrowsePath(bad)).toThrow(RemoteSourceError);
  });

  it("keeps ? and # in names, since real files carry them and segments are encoded", () => {
    expect(normalizeRemoteBrowsePath("Q&A?/#1")).toBe("Q&A?/#1");
    expect(normalizeRemoteFilePath("what?.png").filename).toBe("what?.png");
  });

  it("normalizes valid file paths and rejects root or directory-shaped file paths", () => {
    expect(normalizeRemoteFilePath("Photos/2026/otter.png")).toEqual({
      path: "Photos/2026/otter.png",
      filename: "otter.png",
    });
    expect(normalizeRemoteFilePath("/report 100%.pdf")).toEqual({
      path: "report 100%.pdf",
      filename: "report 100%.pdf",
    });
    expect(() => normalizeRemoteFilePath("")).toThrow(RemoteSourceError);
    expect(() => normalizeRemoteFilePath("/")).toThrow(RemoteSourceError);
    expect(() => normalizeRemoteFilePath("Photos/2026/")).toThrow(RemoteSourceError);
    expect(() => normalizeRemoteFilePath("Photos/../passwd")).toThrow(RemoteSourceError);
  });
});

describe("WebDAV PROPFIND XML parser", () => {
  const baseUrl = "https://cloud.example.com/remote.php/dav/files/alice";

  it("parses Nextcloud d:multistatus XML, skips self directory, decodes names, and sorts folders first", () => {
    const xml = `<?xml version="1.0"?>
      <d:multistatus xmlns:d="DAV:">
        <d:response>
          <d:href>/remote.php/dav/files/alice/Photos/</d:href>
          <d:propstat>
            <d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
        <d:response>
          <d:href>/remote.php/dav/files/alice/Photos/zeta%20shot.jpg</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype/>
              <d:getcontentlength>4096</d:getcontentlength>
              <d:getlastmodified>Wed, 15 Oct 2026 10:30:00 GMT</d:getlastmodified>
              <d:getcontenttype>image/jpeg; charset=binary</d:getcontenttype>
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
        <d:response>
          <d:href>/remote.php/dav/files/alice/Photos/Albums/</d:href>
          <d:propstat>
            <d:prop>
              <d:resourcetype><d:collection/></d:resourcetype>
              <d:getlastmodified>Wed, 15 Oct 2026 09:00:00 GMT</d:getlastmodified>
            </d:prop>
            <d:status>HTTP/1.1 200 OK</d:status>
          </d:propstat>
        </d:response>
      </d:multistatus>`;

    const entries = parseWebDavPropfindXml(xml, baseUrl, "Photos");
    expect(entries).toEqual([
      {
        name: "Albums",
        path: "Photos/Albums",
        type: "directory",
        size: 0,
        lastModified: "2026-10-15T09:00:00.000Z",
        contentType: null,
      },
      {
        name: "zeta shot.jpg",
        path: "Photos/zeta shot.jpg",
        type: "file",
        size: 4096,
        lastModified: "2026-10-15T10:30:00.000Z",
        contentType: "image/jpeg",
      },
    ]);
  });

  it("ignores spoofed href entries outside the requested base path or directory", () => {
    const xml = `<?xml version="1.0"?>
      <multistatus xmlns="DAV:">
        <response>
          <href>/remote.php/dav/files/alice/Photos/</href>
          <propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat>
        </response>
        <response>
          <href>/remote.php/dav/files/bob/secret.pdf</href>
          <propstat><prop><resourcetype/><getcontentlength>99</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
        </response>
        <response>
          <href>/remote.php/dav/files/alice/Photos/Deep/nested.pdf</href>
          <propstat><prop><resourcetype/><getcontentlength>99</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
        </response>
        <response>
          <href>/remote.php/dav/files/alice/Photos/ok.pdf</href>
          <propstat><prop><resourcetype/><getcontentlength>120</getcontentlength></prop><status>HTTP/1.1 200 OK</status></propstat>
        </response>
      </multistatus>`;

    const entries = parseWebDavPropfindXml(xml, baseUrl, "Photos");
    expect(entries.map((e) => e.path)).toEqual(["Photos/ok.pdf"]);
  });

  it("rejects XML payloads with DOCTYPE or ENTITY declarations", () => {
    const xxe = `<?xml version="1.0"?>
      <!DOCTYPE lolz [
        <!ENTITY lol "lol">
      ]>
      <d:multistatus xmlns:d="DAV:"><d:response><d:href>&lol;</d:href></d:response></d:multistatus>`;
    expect(() => parseWebDavPropfindXml(xxe, baseUrl, "")).toThrow(RemoteSourceError);
  });
});

describe("WebDAV HTTP browse and download client", () => {
  it("sends PROPFIND Depth: 1 with Basic Auth and paginates entries", async () => {
    let seenMethod = "";
    let seenDepth = "";
    let seenAuth = "";
    let seenUrl = "";

    await withHttpServer(
      (req, res) => {
        seenMethod = req.method ?? "";
        seenDepth = String(req.headers.depth ?? "");
        seenAuth = String(req.headers.authorization ?? "");
        seenUrl = req.url ?? "";
        res.writeHead(207, { "Content-Type": "application/xml" });
        res.end(`<?xml version="1.0"?>
          <d:multistatus xmlns:d="DAV:">
            <d:response>
              <d:href>/dav/alice/Docs/</d:href>
              <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
            </d:response>
            <d:response>
              <d:href>/dav/alice/Docs/a.pdf</d:href>
              <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>10</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
            </d:response>
            <d:response>
              <d:href>/dav/alice/Docs/b.pdf</d:href>
              <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>20</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
            </d:response>
          </d:multistatus>`);
      },
      async (origin) => {
        const cfg = {
          baseUrl: `${origin}/dav/alice`,
          username: "alice",
          password: "app-password-secret",
        };
        const page1 = await browseWebDavSource(cfg, "Docs", { limit: 1 });
        expect(seenMethod).toBe("PROPFIND");
        expect(seenDepth).toBe("1");
        expect(seenUrl).toBe("/dav/alice/Docs/");
        expect(seenAuth).toBe(
          `Basic ${Buffer.from("alice:app-password-secret", "utf8").toString("base64")}`,
        );
        expect(page1.entries.map((e) => e.name)).toEqual(["a.pdf"]);
        expect(page1.nextCursor).toBe("1");

        const page2 = await browseWebDavSource(cfg, "Docs", {
          limit: 1,
          cursor: page1.nextCursor ?? undefined,
        });
        expect(page2.entries.map((e) => e.name)).toEqual(["b.pdf"]);
        expect(page2.nextCursor).toBeNull();
      },
    );
  });

  it("refuses cross-origin or out-of-prefix 302 redirects and never leaks raw URLs or credentials", async () => {
    await withHttpServer(
      (_req, res) => {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
      },
      async (origin) => {
        const cfg = {
          baseUrl: `${origin}/dav/alice`,
          username: "alice",
          password: "top-secret-password",
        };
        await expect(browseWebDavSource(cfg, "")).rejects.toSatisfy((err: unknown) => {
          expect(err).toBeInstanceOf(RemoteSourceError);
          const e = err as RemoteSourceError;
          expect(e.statusCode).toBe(502);
          expect(e.message).not.toContain("top-secret-password");
          expect(e.message).not.toContain("169.254.169.254");
          expect(e.message).not.toContain(origin);
          return true;
        });
      },
    );
  });

  it("enforces maxBytes on both Content-Length and chunked WebDAV downloads", async () => {
    await withHttpServer(
      (req, res) => {
        if (req.url?.endsWith("/declared-big.bin")) {
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": "2048",
          });
          res.end(Buffer.alloc(2048, 0x61));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.write(Buffer.alloc(600, 0x62));
        res.end(Buffer.alloc(600, 0x63));
      },
      async (origin) => {
        const cfg = { baseUrl: `${origin}/dav`, username: "", password: "" };

        await expect(
          openWebDavDownload(cfg, "declared-big.bin", { maxBytes: 1024 }),
        ).rejects.toMatchObject({
          statusCode: 413,
          code: "PAYLOAD_TOO_LARGE",
        });

        const chunked = await openWebDavDownload(cfg, "chunked-big.bin", { maxBytes: 1024 });
        const chunks: Buffer[] = [];
        await expect(
          (async () => {
            for await (const chunk of chunked.stream) {
              chunks.push(Buffer.from(chunk));
            }
          })(),
        ).rejects.toMatchObject({
          statusCode: 413,
          code: "PAYLOAD_TOO_LARGE",
        });
      },
    );
  });

  it("lets a download keep streaming past the connect timeout once headers arrive", async () => {
    await withHttpServer(
      (_req, res) => {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.write(Buffer.alloc(100, 0x61));
        const later = setTimeout(() => res.end(Buffer.alloc(100, 0x62)), 300);
        res.on("close", () => clearTimeout(later));
      },
      async (origin) => {
        const cfg = { baseUrl: `${origin}/dav`, username: "", password: "" };
        const download = await openWebDavDownload(cfg, "slow.bin", { connectTimeoutMs: 100 });
        const chunks: Buffer[] = [];
        for await (const chunk of download.stream) chunks.push(Buffer.from(chunk));
        expect(Buffer.concat(chunks).length).toBe(200);
      },
    );
  });

  it("still times out when the server never sends headers", async () => {
    await withHttpServer(
      () => {},
      async (origin) => {
        const cfg = { baseUrl: `${origin}/dav`, username: "", password: "" };
        await expect(
          openWebDavDownload(cfg, "hang.bin", { connectTimeoutMs: 100 }),
        ).rejects.toMatchObject({ statusCode: 504, code: "REMOTE_UPSTREAM_TIMEOUT" });
      },
    );
  });
});

describe("enterprise createS3SourceBrowser isolation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("browses and downloads from a dedicated S3 bucket without clobbering singleton configureS3", async () => {
    const sentCommands: Array<{ bucket?: string; cmd: unknown }> = [];
    vi.spyOn(S3Client.prototype, "send").mockImplementation(async (cmd: unknown) => {
      const input = (cmd as { input?: Record<string, unknown> }).input ?? {};
      const name = (cmd as { constructor?: { name?: string } }).constructor?.name;
      sentCommands.push({ bucket: String(input.Bucket ?? ""), cmd });

      if (name === "HeadBucketCommand") {
        return {};
      }
      if (name === "ListObjectsV2Command") {
        return {
          CommonPrefixes: [{ Prefix: "team-assets/marketing/banners/" }],
          Contents: [
            { Key: "team-assets/marketing/", Size: 0 },
            {
              Key: "team-assets/marketing/logo.png",
              Size: 512,
              LastModified: new Date("2026-11-01T08:00:00Z"),
            },
          ],
          IsTruncated: true,
          NextContinuationToken: "tok-2",
        };
      }
      if (name === "GetObjectCommand") {
        return {
          ContentLength: 5,
          ContentType: "image/png",
          Body: Readable.from([Buffer.from("hello")]),
        };
      }
      return {};
    });

    configureS3({
      bucket: "backing-store-bucket",
      region: "us-east-1",
      endpoint: "",
      accessKeyId: "backing-ak",
      secretAccessKey: "backing-sk",
      forcePathStyle: false,
      prefix: "snapotter-internal",
    });

    const browser = createS3SourceBrowser({
      bucket: "remote-source-bucket",
      region: "eu-west-1",
      endpoint: "https://s3.eu.example.com",
      accessKeyId: "source-ak",
      secretAccessKey: "source-sk",
      forcePathStyle: true,
      prefix: "team-assets",
    });

    const listing = await browser.browse("marketing", { limit: 50 });
    expect(listing).toEqual({
      path: "marketing",
      entries: [
        {
          name: "banners",
          path: "marketing/banners",
          type: "directory",
          size: 0,
          lastModified: null,
          contentType: null,
        },
        {
          name: "logo.png",
          path: "marketing/logo.png",
          type: "file",
          size: 512,
          lastModified: "2026-11-01T08:00:00.000Z",
          contentType: null,
        },
      ],
      nextCursor: "tok-2",
    });

    const dl = await browser.openDownload("marketing/logo.png", { maxBytes: 1024 });
    const chunks: Buffer[] = [];
    for await (const c of dl.stream) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).toString("utf8")).toBe("hello");
    expect(dl.contentType).toBe("image/png");

    // Verify singleton backing store still points at backing-store-bucket!
    await checkConnection();
    expect(sentCommands.map((c) => c.bucket)).toEqual([
      "remote-source-bucket",
      "remote-source-bucket",
      "backing-store-bucket",
    ]);

    browser.destroy();
  });
});

describe("remote source env validation", () => {
  it("applies clean defaults when remote sources are unset", () => {
    const parsed = loadEnv({});
    expect(parsed.WEBDAV_SOURCE_URL).toBe("");
    expect(parsed.WEBDAV_SOURCE_NAME).toBe("Nextcloud / WebDAV");
    expect(parsed.S3_SOURCE_BUCKET).toBe("");
    expect(parsed.S3_SOURCE_NAME).toBe("S3");
    expect(parsed.S3_SOURCE_REGION).toBe("us-east-1");
    expect(parsed.S3_SOURCE_FORCE_PATH_STYLE).toBe(false);
  });

  it("rejects non-http(s) or credential-bearing WEBDAV_SOURCE_URL", () => {
    expect(() => loadEnv({ WEBDAV_SOURCE_URL: "ftp://files.example.com/dav" })).toThrow(
      /WEBDAV_SOURCE_URL/,
    );
    expect(() =>
      loadEnv({ WEBDAV_SOURCE_URL: "https://alice:secret@cloud.example.com/dav" }),
    ).toThrow(/WEBDAV_SOURCE_URL/);
    expect(() => loadEnv({ WEBDAV_SOURCE_URL: "https://cloud.example.com/dav?token=123" })).toThrow(
      /WEBDAV_SOURCE_URL/,
    );
  });

  it("requires S3_SOURCE credentials when S3_SOURCE_BUCKET is set", () => {
    expect(() => loadEnv({ S3_SOURCE_BUCKET: "team-bucket" })).toThrow(/S3_SOURCE_ACCESS_KEY_ID/);
    expect(() =>
      loadEnv({
        S3_SOURCE_BUCKET: "team-bucket",
        S3_SOURCE_ACCESS_KEY_ID: "ak",
        S3_SOURCE_SECRET_ACCESS_KEY: "sk",
        S3_SOURCE_ENDPOINT: "not-a-url",
      }),
    ).toThrow(/S3_SOURCE_ENDPOINT/);
  });
});
