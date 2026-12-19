import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("an .svgz upload that holds no SVG is refused", () => {
  it("rejects a gzipped non-SVG as not a supported image (#4352)", async () => {
    // A gzipped file containing a plain text string
    const gzippedText = gzipSync(Buffer.from("This is just some text, not an SVG"));

    const { body, contentType } = createMultipartPayload([
      {
        name: "file",
        filename: "test-invalid.svgz",
        contentType: "application/octet-stream",
        content: gzippedText,
      },
    ]);

    const uploadRes = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/files/upload",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
      payload: body,
    });

    expect(uploadRes.statusCode, uploadRes.body).toBe(400);
    expect(uploadRes.json().error).toMatch(/not a supported image/i);
    expect(uploadRes.json()).not.toHaveProperty("files");
  });
});
