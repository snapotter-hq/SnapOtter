/**
 * The file library keeps images: an upload that claims to be one, by its part
 * type or its filename, and whose bytes don't validate and decode as an image
 * is refused with 400 (#4352).
 *
 * Header-only intake let a garbage, truncated, oversized, or hostile-SVG file
 * land in `user_files` as `application/octet-stream` with null dimensions, even
 * though the endpoint is documented as an image upload. Non-image media
 * (video, audio, PDF, Office) still upload with the type they claim, which is
 * what their previews branch on.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, schema } from "../../../apps/api/src/db/index.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);
const GARBAGE = readFixture(fixtures.image.hostile.garbage);
const TRUNCATED = readFixture(fixtures.image.hostile.truncated);
const BOMB = readFixture(fixtures.image.hostile.bomb);
const XXE_SVG = readFixture(fixtures.security.svgXxeFile);
const MP4 = readFixture(fixtures.video.tiny("mp4"));
const PDF = readFixture(fixtures.document.pdf3);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

type Upload = { filename: string; contentType: string; content: Buffer };

function upload(files: Upload[]) {
  const { body, contentType } = createMultipartPayload(
    files.map((file) => ({ name: "file", ...file })),
  );
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/files/upload",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    payload: body,
  });
}

async function rowsNamed(filename: string) {
  return db.select().from(schema.userFiles).where(eq(schema.userFiles.originalName, filename));
}

describe("library upload refuses bytes that claim to be an image but aren't (#4352)", () => {
  it.each([
    ["garbage bytes labelled .png", "hostile.png", "image/png", GARBAGE],
    ["garbage bytes labelled .jpg", "hostile.jpg", "image/jpeg", GARBAGE],
    ["a header-only truncated JPEG", "truncated.png", "image/png", TRUNCATED],
    ["a 50000x50000 pixel bomb", "bomb.png", "image/png", BOMB],
    ["an SVG with an external entity", "xxe.svg", "image/svg+xml", XXE_SVG],
  ])("rejects %s", async (_label, filename, contentType, content) => {
    const res = await upload([{ filename, contentType, content }]);

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error).toMatch(/not a supported image/i);
    expect(res.json()).not.toHaveProperty("files");
    expect(await rowsNamed(filename)).toEqual([]);
  });

  it("rejects an image extension even when the declared type isn't an image", async () => {
    const res = await upload([
      { filename: "hostile.png", contentType: "application/octet-stream", content: GARBAGE },
    ]);

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error).toMatch(/not a supported image/i);
    expect(await rowsNamed("hostile.png")).toEqual([]);
  });

  it("rejects the whole batch and keeps nothing when one part claims an image but isn't", async () => {
    const res = await upload([
      { filename: "valid-before-reject.png", contentType: "image/png", content: PNG },
      { filename: "batch-hostile.png", contentType: "image/png", content: GARBAGE },
    ]);

    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error).toMatch(/not a supported image/i);
    expect(await rowsNamed("valid-before-reject.png")).toEqual([]);
    expect(await rowsNamed("batch-hostile.png")).toEqual([]);
  });

  it("still accepts a real image, with its sniffed type and dimensions", async () => {
    const res = await upload([{ filename: "valid.png", contentType: "image/png", content: PNG }]);

    expect(res.statusCode, res.body).toBe(201);
    const [file] = res.json().files;
    expect(file).toMatchObject({
      originalName: "valid.png",
      mimeType: "image/png",
      width: 200,
      height: 150,
    });
    expect(await rowsNamed("valid.png")).toHaveLength(1);
  });

  it("keeps the supported non-image uploads: video, PDF, and Office", async () => {
    const video = await upload([{ filename: "clip.mp4", contentType: "video/mp4", content: MP4 }]);
    const pdf = await upload([
      { filename: "doc.pdf", contentType: "application/pdf", content: PDF },
    ]);
    const docx = await upload([
      {
        filename: "report.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        content: Buffer.from("docx"),
      },
    ]);

    expect(video.statusCode, video.body).toBe(201);
    expect(video.json().files[0].mimeType).toBe("video/mp4");
    expect(pdf.statusCode, pdf.body).toBe(201);
    expect(pdf.json().files[0].mimeType).toBe("application/pdf");
    expect(docx.statusCode, docx.body).toBe(201);
    expect(docx.json().files[0].mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });
});
