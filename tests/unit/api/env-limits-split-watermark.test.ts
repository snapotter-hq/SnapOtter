/**
 * #4426: `.env.example` documented MAX_SPLIT_GRID and MAX_LOGO_SIZE_KB, but the
 * split route capped at a literal 100 and the watermark route never checked the
 * logo cap. The config values here are deliberately not the defaults, so a
 * route that ignores them fails the same assertions.
 */
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../apps/api/src/config.js")>();
  return { env: { ...actual.env, MAX_SPLIT_GRID: 3, MAX_LOGO_SIZE_KB: 1 } };
});

import { registerErrorHandler } from "../../../apps/api/src/plugins/error-handler.js";
import { registerSplit } from "../../../apps/api/src/routes/tools/split.js";
import { registerWatermarkImage } from "../../../apps/api/src/routes/tools/watermark-image.js";

async function buildApp(register: (app: FastifyInstance) => void) {
  const app = Fastify();
  await app.register(multipart);
  registerErrorHandler(app);
  register(app);
  await app.ready();
  return app;
}

function multipartBody(
  files: { field: string; name: string; data: Buffer }[],
  settings: Record<string, unknown>,
) {
  const boundary = "----env-limits";
  const chunks: Buffer[] = [];
  for (const f of files) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      f.data,
      Buffer.from("\r\n"),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="settings"\r\n\r\n${JSON.stringify(settings)}\r\n`,
    ),
    Buffer.from(`--${boundary}--\r\n`),
  );
  return {
    payload: Buffer.concat(chunks),
    headers: {
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "content-length": String(Buffer.concat(chunks).length),
    },
  };
}

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#f00" } })
    .png()
    .toBuffer();

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("MAX_SPLIT_GRID bounds the split grid (#4426)", () => {
  it("rejects a grid over the configured axis limit", async () => {
    app = await buildApp(registerSplit);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/split",
      ...multipartBody([{ field: "file", name: "in.png", data: await png(8, 8) }], {
        columns: 4,
        rows: 1,
      }),
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.body).toContain("Invalid settings");
    expect(res.body).toMatch(/columns/);
    expect(res.body).toMatch(/\b3\b/);
  });

  it("accepts a grid at the configured axis limit", async () => {
    app = await buildApp(registerSplit);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/split",
      ...multipartBody([{ field: "file", name: "in.png", data: await png(8, 8) }], {
        columns: 3,
        rows: 1,
      }),
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  });
});

describe("MAX_LOGO_SIZE_KB bounds the watermark upload (#4426)", () => {
  it("rejects an oversized watermark with a message naming the limit", async () => {
    app = await buildApp(registerWatermarkImage);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/tools/image/watermark-image",
      ...multipartBody(
        [
          { field: "file", name: "in.png", data: await png(16, 16) },
          { field: "watermark", name: "logo.png", data: Buffer.alloc(2048, 1) },
        ],
        {},
      ),
    });
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json().error).toMatch(/MAX_LOGO_SIZE_KB/);
    expect(res.json().error).toMatch(/\b1 KB\b/);
  });
});
