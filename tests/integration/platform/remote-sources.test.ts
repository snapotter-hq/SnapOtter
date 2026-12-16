/**
 * Remote input sources (#170): an operator-configured WebDAV folder (core) and
 * S3 bucket (enterprise `s3_storage`) that users browse from the tool dropzone
 * and pull a file from. WebDAV runs against an in-process mock server; S3 runs
 * against a stubbed browser handed out by the mocked enterprise loader, so the
 * licence gate is the only thing that decides 403 vs 200.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  licensed: false,
  s3Calls: [] as Array<{ op: string; path: string }>,
}));

vi.mock("@snapotter/enterprise", () => ({
  isFeatureEnabled: (f: string) => state.licensed && f === "s3_storage",
  getActiveLicense: () => null,
  initEnterprise: vi.fn(),
  loadS3Storage: async () => ({
    createS3SourceBrowser: () => ({
      async browse(subPath: string) {
        state.s3Calls.push({ op: "browse", path: subPath });
        return {
          path: subPath,
          entries: [
            {
              name: "brand",
              path: subPath ? `${subPath}/brand` : "brand",
              type: "directory",
              size: 0,
              lastModified: null,
              contentType: null,
            },
            {
              name: "logo.png",
              path: subPath ? `${subPath}/logo.png` : "logo.png",
              type: "file",
              size: 4,
              lastModified: "2026-11-01T08:00:00.000Z",
              contentType: null,
            },
          ],
          nextCursor: null,
        };
      },
      async openDownload(filePath: string, opts: { maxBytes?: number } = {}) {
        state.s3Calls.push({ op: "download", path: filePath });
        // Mirrors the real helper: a declared size over the cap throws a 413.
        if (opts.maxBytes && opts.maxBytes > 0 && 4 > opts.maxBytes) {
          throw Object.assign(new Error("too big"), {
            statusCode: 413,
            code: "PAYLOAD_TOO_LARGE",
          });
        }
        return {
          stream: Readable.from([Buffer.from("s3ok")]),
          size: 4,
          contentType: "image/png",
        };
      },
      destroy() {},
    }),
  }),
  ENTERPRISE_FEATURES: ["s3_storage"],
  PLAN_FEATURES: { team: [], enterprise: ["s3_storage"] },
}));

import { env } from "../../../apps/api/src/config.js";
import { resetS3SourceBrowserCache } from "../../../apps/api/src/lib/remote-sources.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "../test-server.js";

const WEBDAV_PASSWORD = "dav-app-password-do-not-leak";

let testApp: TestApp;
let adminToken: string;
let noToolsToken: string;
let davServer: Server;
let davOrigin: string;
const davRequests: Array<{ method: string; url: string; auth: string }> = [];

const original = {
  WEBDAV_SOURCE_URL: env.WEBDAV_SOURCE_URL,
  WEBDAV_SOURCE_USERNAME: env.WEBDAV_SOURCE_USERNAME,
  WEBDAV_SOURCE_PASSWORD: env.WEBDAV_SOURCE_PASSWORD,
  WEBDAV_SOURCE_NAME: env.WEBDAV_SOURCE_NAME,
  S3_SOURCE_BUCKET: env.S3_SOURCE_BUCKET,
  S3_SOURCE_ACCESS_KEY_ID: env.S3_SOURCE_ACCESS_KEY_ID,
  S3_SOURCE_SECRET_ACCESS_KEY: env.S3_SOURCE_SECRET_ACCESS_KEY,
  S3_SOURCE_NAME: env.S3_SOURCE_NAME,
  MAX_UPLOAD_SIZE_MB: env.MAX_UPLOAD_SIZE_MB,
};

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function davHandler(req: IncomingMessage, res: ServerResponse) {
  davRequests.push({
    method: req.method ?? "",
    url: req.url ?? "",
    auth: String(req.headers.authorization ?? ""),
  });
  const url = req.url ?? "";
  if (req.method === "PROPFIND" && url === "/dav/alice/Photos/") {
    res.writeHead(207, { "Content-Type": "application/xml; charset=utf-8" });
    res.end(`<?xml version="1.0"?>
      <d:multistatus xmlns:d="DAV:">
        <d:response><d:href>/dav/alice/Photos/</d:href>
          <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dav/alice/Photos/Trips/</d:href>
          <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dav/alice/Photos/otter.png</d:href>
          <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>8</d:getcontentlength><d:getcontenttype>image/png</d:getcontenttype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
        <d:response><d:href>/dav/bob/secret.png</d:href>
          <d:propstat><d:prop><d:resourcetype/><d:getcontentlength>8</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      </d:multistatus>`);
    return;
  }
  if (req.method === "GET" && url === "/dav/alice/Photos/otter.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": String(PNG_BYTES.length) });
    res.end(PNG_BYTES);
    return;
  }
  if (req.method === "GET" && url === "/dav/alice/big.bin") {
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": "2097152" });
    res.end(Buffer.alloc(2 * 1024 * 1024));
    return;
  }
  res.writeHead(404);
  res.end();
}

beforeAll(async () => {
  davServer = createServer(davHandler);
  await new Promise<void>((resolve) => davServer.listen(0, "127.0.0.1", resolve));
  davOrigin = `http://127.0.0.1:${(davServer.address() as AddressInfo).port}`;

  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);

  const role = await testApp.app.inject({
    method: "POST",
    url: "/api/v1/roles",
    headers: { authorization: `Bearer ${adminToken}` },
    payload: { name: "remote-no-tools", description: "no tools:use", permissions: ["files:own"] },
  });
  expect([201, 409]).toContain(role.statusCode);
  ({ token: noToolsToken } = await createUserAndLogin(
    testApp.app,
    "remote-no-tools-user",
    "remote-no-tools",
  ));
});

beforeEach(() => {
  env.WEBDAV_SOURCE_URL = `${davOrigin}/dav/alice`;
  env.WEBDAV_SOURCE_USERNAME = "alice";
  env.WEBDAV_SOURCE_PASSWORD = WEBDAV_PASSWORD;
  env.WEBDAV_SOURCE_NAME = "Team Nextcloud";
  env.S3_SOURCE_BUCKET = "team-assets";
  env.S3_SOURCE_ACCESS_KEY_ID = "ak";
  env.S3_SOURCE_SECRET_ACCESS_KEY = "sk-do-not-leak";
  env.S3_SOURCE_NAME = "Team bucket";
  state.licensed = false;
  state.s3Calls.length = 0;
  davRequests.length = 0;
  resetS3SourceBrowserCache();
});

afterEach(() => {
  Object.assign(env, original);
});

afterAll(async () => {
  resetS3SourceBrowserCache();
  await testApp.cleanup();
  await new Promise<void>((resolve) => davServer.close(() => resolve()));
});

function get(url: string, token: string | null = adminToken) {
  return testApp.app.inject({
    method: "GET",
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("GET /api/v1/remote-sources", () => {
  it("requires authentication and tools:use", async () => {
    expect((await get("/api/v1/remote-sources", null)).statusCode).toBe(401);
    expect((await get("/api/v1/remote-sources", noToolsToken)).statusCode).toBe(403);
  });

  it("lists WebDAV only while unlicensed, and never leaks URLs or credentials", async () => {
    const res = await get("/api/v1/remote-sources");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      sources: [{ id: "webdav", type: "webdav", name: "Team Nextcloud" }],
    });
    expect(res.body).not.toContain(davOrigin);
    expect(res.body).not.toContain(WEBDAV_PASSWORD);
    expect(res.body).not.toContain("team-assets");
  });

  it("adds the S3 source once s3_storage is licensed", async () => {
    state.licensed = true;
    const res = await get("/api/v1/remote-sources");
    expect(res.json().sources.map((s: { id: string }) => s.id)).toEqual(["webdav", "s3"]);
    expect(res.body).not.toContain("sk-do-not-leak");
  });

  it("returns an empty list when nothing is configured", async () => {
    env.WEBDAV_SOURCE_URL = "";
    env.S3_SOURCE_BUCKET = "";
    state.licensed = true;
    expect((await get("/api/v1/remote-sources")).json()).toEqual({ sources: [] });
  });
});

describe("WebDAV browse and download", () => {
  it("browses a folder with PROPFIND Depth 1 and drops entries outside it", async () => {
    const res = await get("/api/v1/remote-sources/webdav/browse?path=Photos");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sourceId).toBe("webdav");
    expect(body.entries.map((e: { path: string; type: string }) => [e.path, e.type])).toEqual([
      ["Photos/Trips", "directory"],
      ["Photos/otter.png", "file"],
    ]);
    expect(davRequests[0]).toMatchObject({ method: "PROPFIND", url: "/dav/alice/Photos/" });
    expect(davRequests[0].auth).toBe(
      `Basic ${Buffer.from(`alice:${WEBDAV_PASSWORD}`).toString("base64")}`,
    );
  });

  it("downloads a file as an attachment with a sanitized name", async () => {
    const res = await get("/api/v1/remote-sources/webdav/download?path=Photos/otter.png");
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PNG_BYTES)).toBe(true);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="otter.png"; filename*=UTF-8''otter.png`,
    );
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it.each([
    "../etc/passwd",
    "Photos/../../bob/secret.png",
    "Photos\\otter.png",
    "Photos/%2e%2e/secret.png",
    "Photos/otter.png%00.txt",
  ])("rejects the traversal attempt %j with 400 before reaching the server", async (bad) => {
    const res = await get(
      `/api/v1/remote-sources/webdav/download?path=${encodeURIComponent(bad).split("%2500").join("%00")}`,
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("INVALID_REMOTE_PATH");
    expect(davRequests).toHaveLength(0);
  });

  it("refuses a file over MAX_UPLOAD_SIZE_MB with 413", async () => {
    env.MAX_UPLOAD_SIZE_MB = 1;
    const res = await get("/api/v1/remote-sources/webdav/download?path=big.bin");
    expect(res.statusCode).toBe(413);
    expect(res.json().code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("maps a missing file to 404 REMOTE_NOT_FOUND", async () => {
    const res = await get("/api/v1/remote-sources/webdav/download?path=nope.png");
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("REMOTE_NOT_FOUND");
  });

  it("answers 404 when WebDAV is not configured, and 404 for an unknown source", async () => {
    env.WEBDAV_SOURCE_URL = "";
    expect((await get("/api/v1/remote-sources/webdav/browse")).statusCode).toBe(404);
    expect((await get("/api/v1/remote-sources/ftp/browse")).statusCode).toBe(404);
  });

  it("gates browse and download on tools:use", async () => {
    expect((await get("/api/v1/remote-sources/webdav/browse", noToolsToken)).statusCode).toBe(403);
    expect(
      (await get("/api/v1/remote-sources/webdav/download?path=Photos/otter.png", null)).statusCode,
    ).toBe(401);
    expect(davRequests).toHaveLength(0);
  });
});

describe("S3 licence gate", () => {
  it("returns 403 ENTERPRISE_REQUIRED for browse and download when unlicensed", async () => {
    const browse = await get("/api/v1/remote-sources/s3/browse?path=marketing");
    expect(browse.statusCode).toBe(403);
    expect(browse.json().code).toBe("ENTERPRISE_REQUIRED");
    const download = await get("/api/v1/remote-sources/s3/download?path=marketing/logo.png");
    expect(download.statusCode).toBe(403);
    expect(state.s3Calls).toHaveLength(0);
  });

  it("browses and downloads through the enterprise browser when licensed", async () => {
    state.licensed = true;
    const browse = await get("/api/v1/remote-sources/s3/browse?path=marketing");
    expect(browse.statusCode).toBe(200);
    expect(browse.json().entries.map((e: { name: string }) => e.name)).toEqual([
      "brand",
      "logo.png",
    ]);
    const download = await get("/api/v1/remote-sources/s3/download?path=marketing/logo.png");
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("s3ok");
    expect(state.s3Calls).toEqual([
      { op: "browse", path: "marketing" },
      { op: "download", path: "marketing/logo.png" },
    ]);
  });

  it("answers 413 when the S3 object is over MAX_UPLOAD_SIZE_MB", async () => {
    state.licensed = true;
    env.MAX_UPLOAD_SIZE_MB = 0.000001;
    const download = await get("/api/v1/remote-sources/s3/download?path=marketing/logo.png");
    expect(download.statusCode).toBe(413);
    expect(download.json().code).toBe("PAYLOAD_TOO_LARGE");
  });
});
