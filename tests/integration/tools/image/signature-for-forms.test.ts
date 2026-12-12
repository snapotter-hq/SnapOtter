/**
 * Integration tests for the signature-for-forms tool.
 *
 * The route must return exactly the requested pixel box, honour white or
 * transparent paper, keep the file under the KB cap, and refuse the run with
 * the numbers when the cap cannot be met at that size.
 */

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitForJob } from "../../../../apps/api/src/jobs/enqueue.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

let testApp: TestApp;
let app: TestApp["app"];
let adminToken: string;
/** Off-white paper with one dark stroke, sized so the trim box is predictable. */
let scan: Buffer;
/** A blank page, for the no-ink refusal. */
let blank: Buffer;

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);

  const stroke = await sharp({
    create: { width: 260, height: 24, channels: 3, background: { r: 30, g: 30, b: 30 } },
  })
    .png()
    .toBuffer();
  scan = await sharp({
    create: { width: 640, height: 360, channels: 3, background: { r: 246, g: 243, b: 234 } },
  })
    .composite([{ input: stroke, left: 120, top: 140 }])
    .png()
    .toBuffer();
  blank = await sharp({
    create: { width: 320, height: 180, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .png()
    .toBuffer();
});

afterAll(async () => {
  await testApp.cleanup();
});

function postSignature(
  settings: Record<string, unknown>,
  buffer: Buffer = scan,
  filename = "scan.png",
) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "image/png", content: buffer },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return app.inject({
    method: "POST",
    url: "/api/v1/tools/image/signature-for-forms",
    payload: body,
    headers: { "content-type": contentType, authorization: `Bearer ${adminToken}` },
  });
}

async function downloadFor(res: Awaited<ReturnType<typeof postSignature>>) {
  const body = JSON.parse(res.body);
  if (res.statusCode === 200) return body.downloadUrl as string;

  expect(res.statusCode).toBe(202);
  const result = await waitForJob("image", body.jobId, 20_000);
  if (!result) throw new Error(`signature job ${body.jobId} did not finish`);
  return `/api/v1/download/${body.jobId}/${encodeURIComponent(result.filename)}`;
}

async function download(url: string) {
  const res = await app.inject({
    method: "GET",
    url,
    headers: { authorization: `Bearer ${adminToken}` },
  });
  expect(res.statusCode).toBe(200);
  return { buffer: res.rawPayload, contentType: String(res.headers["content-type"]) };
}

const BASE = {
  width: 140,
  height: 60,
  background: "white",
  format: "png",
  maxSizeKb: 10,
  threshold: 180,
};

describe("signature-for-forms", () => {
  it("returns the exact pixel box on white", async () => {
    const res = await postSignature(BASE);
    expect(res.statusCode).toBe(200);

    const { buffer, contentType } = await download(await downloadFor(res));
    expect(contentType).toContain("image/png");
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBe(140);
    expect(meta.height).toBe(60);
    expect(meta.hasAlpha).toBe(false);

    const stats = await sharp(buffer).stats();
    expect(stats.channels[0]?.min).toBe(0);
    expect(stats.channels[0]?.max).toBe(255);
  });

  it("keeps the background transparent when asked", async () => {
    const res = await postSignature({ ...BASE, background: "transparent" });
    expect(res.statusCode).toBe(200);

    const { buffer } = await download(await downloadFor(res));
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBe(140);
    expect(meta.height).toBe(60);
    expect(meta.hasAlpha).toBe(true);

    const raw = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
    expect(raw.info.channels).toBe(4);
    expect(raw.data[3]).toBe(0);
  });

  it("writes JPEG when the portal wants JPEG and the background is white", async () => {
    const res = await postSignature({ ...BASE, width: 100, height: 70, format: "jpeg" });
    expect(res.statusCode).toBe(200);

    const body = JSON.parse(res.body);
    expect(body.format).toBe("jpeg");
    const { buffer, contentType } = await download(await downloadFor(res));
    expect(contentType).toContain("image/jpeg");
    const meta = await sharp(buffer).metadata();
    expect(meta.width).toBe(100);
    expect(meta.height).toBe(70);
    expect(meta.format).toBe("jpeg");
  });

  it("keeps the file under the KB cap", async () => {
    const res = await postSignature({ ...BASE, maxSizeKb: 2 });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.byteSize).toBeGreaterThan(0);
    expect(body.byteSize).toBeLessThanOrEqual(2 * 1024);
    expect(body.maxSizeKb).toBe(2);
  });

  it("refuses a cap it cannot reach at the exact size, with the numbers", async () => {
    const res = await postSignature({ ...BASE, maxSizeKb: 0.1 });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("TARGET_SIZE_UNREACHABLE");
    expect(body.error).toContain("0.1 KB");
    expect(body.error).toContain("140x60");
  });

  // The fuzz counterexample from #6015: a tall box with a cap no PNG can meet.
  // It used to run every scale pass before refusing and hit the 8 s watchdog.
  it("refuses an unreachable cap on a tall box with the box size", async () => {
    const res = await postSignature({ ...BASE, width: 493, height: 8184, maxSizeKb: 0.0066 });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe("TARGET_SIZE_UNREACHABLE");
    expect(body.error).toContain("493x8184");
  });

  it("refuses a blank page instead of returning an empty signature", async () => {
    const res = await postSignature(BASE, blank, "blank.png");
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).code).toBe("NO_SIGNATURE_INK");
  });

  it("rejects an invalid size or cap", async () => {
    const badWidth = await postSignature({ ...BASE, width: -5 });
    expect(badWidth.statusCode).toBe(400);
    expect(JSON.parse(badWidth.body).error).toBe("Invalid settings");

    const badCap = await postSignature({ ...BASE, maxSizeKb: 0 });
    expect(badCap.statusCode).toBe(400);
    expect(JSON.parse(badCap.body).error).toBe("Invalid settings");
  });
});
