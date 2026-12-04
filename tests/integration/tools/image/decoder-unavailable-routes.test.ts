/**
 * #1428: hand-written image routes decode HEIC and CLI formats inline and used
 * to answer 422 for any failure, so a host without libheif-examples or
 * ImageMagick blamed the upload and nothing was logged. A missing decoder now
 * propagates to the global handler as 503 ENGINE_UNAVAILABLE, the same as
 * collage (#795) and the factory path.
 *
 * Covers the non-AI routes; the AI routes get the same one-line guard but sit
 * behind a bundle-install check the test environment does not satisfy.
 *
 * The missing binary is simulated as a misconfigured host sees it: PATH points
 * at an empty directory, so every decoder spawn fails with ENOENT.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const SAMPLES = {
  heic: {
    filename: "photo.heic",
    contentType: "image/heic",
    content: readFixture(fixtures.image.base.heic200),
  },
  ico: {
    filename: "icon.ico",
    contentType: "image/x-icon",
    content: readFixture(fixtures.image.formats("ico")),
  },
  cr2: {
    filename: "photo.cr2",
    contentType: "image/x-canon-cr2",
    content: readFixture(fixtures.image.formats("cr2")),
  },
};

const ORIGINAL_PATH = process.env.PATH;
const emptyBinDir = mkdtempSync(join(tmpdir(), "routes-no-decoders-"));

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterEach(() => {
  process.env.PATH = ORIGINAL_PATH;
});

afterAll(async () => {
  process.env.PATH = ORIGINAL_PATH;
  rmSync(emptyBinDir, { recursive: true, force: true });
  await testApp.cleanup();
});

type Sample = (typeof SAMPLES)[keyof typeof SAMPLES];
type Part = { name: string; filename?: string; contentType?: string; content: Buffer | string };

interface RouteCase {
  name: string;
  url: string;
  parts: (sample: Sample) => Part[];
}

const settings = (value: unknown): Part => ({ name: "settings", content: JSON.stringify(value) });

const ROUTES: RouteCase[] = [
  {
    name: "stitch",
    url: "/api/v1/tools/image/stitch",
    parts: (s) => [
      { name: "file1", ...s },
      { name: "file2", filename: "b.png", contentType: "image/png", content: PNG },
      settings({ direction: "horizontal", resizeMode: "fit" }),
    ],
  },
  {
    name: "collage",
    url: "/api/v1/tools/image/collage",
    parts: (s) => [
      { name: "file1", ...s },
      { name: "file2", filename: "b.png", contentType: "image/png", content: PNG },
      settings({ layout: "grid-2x1", width: 200, height: 100 }),
    ],
  },
  {
    name: "split",
    url: "/api/v1/tools/image/split",
    parts: (s) => [{ name: "file", ...s }, settings({ columns: 2, rows: 2 })],
  },
  {
    name: "color-palette",
    url: "/api/v1/tools/image/color-palette",
    parts: (s) => [{ name: "file", ...s }],
  },
  {
    name: "image-to-pdf",
    url: "/api/v1/tools/image/image-to-pdf",
    parts: (s) => [{ name: "file", ...s }, settings({ collate: false })],
  },
  {
    name: "barcode-read",
    url: "/api/v1/tools/image/barcode-read",
    parts: (s) => [{ name: "file", ...s }],
  },
  {
    name: "file preview",
    url: "/api/v1/preview",
    parts: (s) => [{ name: "file", ...s }],
  },
  {
    name: "info",
    url: "/api/v1/tools/image/info",
    parts: (s) => [{ name: "file", ...s }],
  },
  {
    name: "optimize-for-web preview",
    url: "/api/v1/tools/image/optimize-for-web/preview",
    parts: (s) => [{ name: "file", ...s }, settings({ format: "webp", quality: 60 })],
  },
  {
    name: "image-enhancement analyze",
    url: "/api/v1/tools/image/image-enhancement/analyze",
    parts: (s) => [{ name: "file", ...s }, settings({})],
  },
  {
    name: "meme-generator upload",
    url: "/api/v1/tools/image/meme-generator",
    parts: (s) => [
      { name: "file", ...s },
      settings({ textLayout: "top-bottom", textBoxes: [{ id: "top", text: "HI" }] }),
    ],
  },
  {
    name: "pipeline execute",
    url: "/api/v1/pipeline/execute",
    parts: (s) => [
      { name: "file", ...s },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 32 } }] }),
      },
    ],
  },
  {
    name: "vectorize",
    url: "/api/v1/tools/image/vectorize",
    parts: (s) => [{ name: "file", ...s }, settings({})],
  },
  // This one calls the image input handler directly rather than through the
  // factory, so it answers its 503 itself.
  {
    name: "compare",
    url: "/api/v1/tools/image/compare",
    parts: (s) => [
      { name: "file", ...s },
      { name: "file", filename: "b.png", contentType: "image/png", content: PNG },
    ],
  },
  // #1453: multi-file, inline-decode, and batch routes that previously
  // swallowed a missing decoder into per-file errors/skips or raw uploads.
  {
    name: "find-duplicates",
    url: "/api/v1/tools/image/find-duplicates",
    parts: (s) => [
      { name: "file", filename: "good.png", contentType: "image/png", content: PNG },
      { name: "file", ...s },
    ],
  },
  {
    name: "favicon",
    url: "/api/v1/tools/image/favicon",
    parts: (s) => [
      { name: "file", filename: "good.png", contentType: "image/png", content: PNG },
      { name: "file", ...s },
    ],
  },
  {
    name: "image-to-base64",
    url: "/api/v1/tools/image/image-to-base64",
    parts: (s) => [
      { name: "file", filename: "good.png", contentType: "image/png", content: PNG },
      { name: "file", ...s },
    ],
  },
  {
    name: "beautify",
    url: "/api/v1/tools/image/beautify",
    parts: (s) => [{ name: "file", ...s }, settings({})],
  },
  {
    name: "batch",
    url: "/api/v1/tools/image/resize/batch",
    parts: (s) => [{ name: "file", ...s }, settings({ width: 32 })],
  },
  {
    name: "pipeline batch",
    url: "/api/v1/pipeline/batch",
    parts: (s) => [
      { name: "file", ...s },
      {
        name: "pipeline",
        content: JSON.stringify({ steps: [{ toolId: "resize", settings: { width: 32 } }] }),
      },
    ],
  },
];

const EXPECTED_MESSAGE = {
  heic: /HEIF decoder/,
  ico: /ImageMagick/,
  cr2: /ImageMagick|image decoder.*could not be started|No exiftool found/,
};

function post(route: RouteCase, sample: Sample) {
  const { body, contentType } = createMultipartPayload(route.parts(sample));
  return app.inject({
    method: "POST",
    url: route.url,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe("Hand-written image routes: decoder availability (#1428)", () => {
  for (const route of ROUTES) {
    for (const [format, sample] of Object.entries(SAMPLES)) {
      it(`${route.name}: a missing decoder for ${format} answers 503 ENGINE_UNAVAILABLE`, async () => {
        process.env.PATH = emptyBinDir;

        const res = await post(route, sample);

        expect(res.statusCode, res.body).toBe(503);
        expect(res.json().code).toBe("ENGINE_UNAVAILABLE");
        // Routes that rethrow reach the test app's default Fastify handler,
        // which puts the message under `message`; the production handler and
        // sendInputValidationError put it under `error`.
        const body = res.json();
        expect(body.message ?? body.error).toMatch(
          EXPECTED_MESSAGE[format as keyof typeof SAMPLES],
        );
      });
    }
  }

  for (const routeName of ["stitch", "batch", "pipeline execute", "pipeline batch"]) {
    it(`${routeName}: Sharp's own decode still wins when the CLI decoder is missing`, async () => {
      process.env.PATH = emptyBinDir;

      // DNG is a TIFF container; the guard sits behind the Sharp fallback.
      const res = await post(ROUTES.find((r) => r.name === routeName) as RouteCase, {
        filename: "photo.dng",
        contentType: "image/x-adobe-dng",
        content: readFixture(fixtures.image.formats("dng")),
      });

      expect(res.statusCode, res.body).toBe(200);
    });
  }

  it("split: a corrupt ICO still answers 422 when ImageMagick is installed", async () => {
    const ico = SAMPLES.ico.content;
    const res = await post(ROUTES.find((r) => r.name === "split") as RouteCase, {
      ...SAMPLES.ico,
      content: Buffer.concat([ico.subarray(0, 22), Buffer.alloc(2048, 0x5a)]),
    });

    expect(res.statusCode, res.body).toBe(422);
  });

  it("info: an unrecognized upload is a 400 file error, never a 503, even with no HEIF decoder to guess with (#4407)", async () => {
    process.env.PATH = emptyBinDir;

    // info tries HEIF on anything Sharp can't read. A garbage upload is the
    // file's problem whichever decoders the host has, so it gets the same 400
    // the other image tools answer instead of blaming the missing decoder.
    const res = await post(ROUTES.find((r) => r.name === "info") as RouteCase, {
      filename: "junk.jpg",
      contentType: "image/jpeg",
      content: readFixture(fixtures.image.hostile.garbage),
    });

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toMatchObject({ error: "Unrecognized image format" });
  });

  for (const [format, sample] of Object.entries(SAMPLES)) {
    it(`user-file thumbnail: a missing decoder for ${format} answers 503 ENGINE_UNAVAILABLE (#1453)`, async () => {
      const { body: uploadBody, contentType: uploadCt } = createMultipartPayload([
        { name: "file", ...sample },
      ]);
      const uploadRes = await app.inject({
        method: "POST",
        url: "/api/v1/files/upload",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": uploadCt },
        body: uploadBody,
      });
      expect(uploadRes.statusCode, uploadRes.body).toBe(201);
      const fileId = uploadRes.json().files[0].id as string;

      process.env.PATH = emptyBinDir;
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/files/${fileId}/thumbnail`,
        headers: { authorization: `Bearer ${adminToken}` },
      });

      expect(res.statusCode, res.body).toBe(503);
      expect(res.json().code).toBe("ENGINE_UNAVAILABLE");
      expect(res.json().error).toMatch(
        format === "heic" ? /HEIF decoder/ : /ImageMagick|image decoder.*could not be started/,
      );
    });
  }
});
