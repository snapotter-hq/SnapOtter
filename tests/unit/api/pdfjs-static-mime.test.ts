import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ BASE_PATH: "" }));
vi.mock("../../../apps/api/src/config.js", () => ({ env: config }));

import { registerStatic } from "../../../apps/api/src/plugins/static.js";

// pdf.js loads its image decoders as ES modules from /pdfjs/wasm/, so the
// browser refuses a response that isn't served as JavaScript, and a missing
// one has to 404 rather than fall through to the SPA shell. The dev server's
// middleware sets these itself (apps/web/vite.pdfjs-assets.ts); production
// relies on @fastify/static, which is what this pins (#2106).
const root = mkdtempSync(join(tmpdir(), "snapotter-pdfjs-static-"));
mkdirSync(join(root, "pdfjs", "wasm"), { recursive: true });
writeFileSync(join(root, "index.html"), '<html><head><base href="/" /></head></html>');
writeFileSync(
  join(root, "pdfjs", "wasm", "jbig2_nowasm_fallback.js"),
  "export const decode = () => {};\n",
);
writeFileSync(join(root, "pdfjs", "wasm", "jbig2.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));

describe("static pdf.js assets", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await registerStatic(app, root);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("serves the JS decoder fallback with a JavaScript content type", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/pdfjs/wasm/jbig2_nowasm_fallback.js",
    });
    expect(response.statusCode).toBe(200);
    // text/javascript in the dev middleware, application/javascript from
    // @fastify/static; both are module-script types, an octet-stream is not.
    expect(response.headers["content-type"]).toMatch(/^(?:text|application)\/javascript/);
  });

  it("serves the wasm decoder with the type instantiation requires", async () => {
    const response = await app.inject({ method: "GET", url: "/pdfjs/wasm/jbig2.wasm" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/wasm/);
  });

  it("answers a missing decoder with a 404, not the SPA shell", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/pdfjs/wasm/missing_nowasm_fallback.js",
    });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("<html");
  });
});
