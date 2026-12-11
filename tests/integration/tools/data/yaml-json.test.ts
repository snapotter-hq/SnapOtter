import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../../apps/api/src/config.js";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const YAML = readFixture(fixtures.data.yaml);

let testApp: TestApp;
let adminToken: string;
const originalUploadLimit = env.MAX_UPLOAD_SIZE_MB;

beforeAll(async () => {
  // The harness caps the request body at 10 MB; the cap tests send larger
  // conversion inputs, so give the Fastify instance room for them.
  env.MAX_UPLOAD_SIZE_MB = 100;
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
  env.MAX_UPLOAD_SIZE_MB = originalUploadLimit;
});

async function runTool(filename: string, content: Buffer, settings: Record<string, unknown> = {}) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/yaml-json",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

describe("yaml-json (pure JS, no skipIf)", () => {
  it("converts tiny.yaml to JSON containing 'alpha'", async () => {
    const res = await runTool("tiny.yaml", YAML);
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({ method: "GET", url: envelope.downloadUrl });
    expect(dl.statusCode).toBe(200);

    const json = dl.payload;
    expect(json).toContain("alpha");
    const parsed = JSON.parse(json);
    expect(parsed.name).toBe("SnapOtter");
  }, 30_000);

  it("round-trips: converts the produced JSON back to YAML", async () => {
    // First: yaml -> json
    const res1 = await runTool("tiny.yaml", YAML);
    expect(res1.statusCode).toBe(200);
    const env1 = JSON.parse(res1.body);
    const dl1 = await testApp.app.inject({ method: "GET", url: env1.downloadUrl });
    const jsonBuf = Buffer.from(dl1.payload, "utf8");

    // Second: json -> yaml
    const res2 = await runTool("tiny.json", jsonBuf);
    expect(res2.statusCode).toBe(200);
    const env2 = JSON.parse(res2.body);
    const dl2 = await testApp.app.inject({ method: "GET", url: env2.downloadUrl });
    expect(dl2.statusCode).toBe(200);

    const yamlText = dl2.payload;
    expect(yamlText).toContain("alpha");
    expect(yamlText).toContain("SnapOtter");
  }, 30_000);

  it("rejects malformed YAML with 400", async () => {
    const bad = Buffer.from("a: [unclosed");
    const res = await runTool("bad.yaml", bad);
    expect(res.statusCode).toBe(400);
    const parsed = JSON.parse(res.body);
    expect(parsed.error).toMatch(/not valid yaml/i);
  }, 30_000);
});

describe("yaml-json input cap (#4382)", () => {
  const originalLimit = env.MAX_CONVERSION_INPUT_SIZE_MB;

  afterEach(() => {
    env.MAX_CONVERSION_INPUT_SIZE_MB = originalLimit;
  });

  it("refuses input over the configured limit and names it", async () => {
    env.MAX_CONVERSION_INPUT_SIZE_MB = 1;
    const res = await runTool("big.yaml", Buffer.alloc(1024 * 1024 + 1));
    expect(res.statusCode).toBe(400);
    const parsed = JSON.parse(res.body);
    expect(parsed.error).toContain("1 MB limit");
    expect(parsed.error).toContain("MAX_CONVERSION_INPUT_SIZE_MB");
  }, 30_000);

  it("honors a raised limit and treats 0 as unlimited", async () => {
    const big = Buffer.from(`# ${"a".repeat(11 * 1024 * 1024)}\nkey: value\n`);

    env.MAX_CONVERSION_INPUT_SIZE_MB = 12;
    const raised = await runTool("big.yaml", big);
    expect(raised.statusCode).toBe(200);

    env.MAX_CONVERSION_INPUT_SIZE_MB = 0;
    const unlimited = await runTool("big.yaml", big);
    expect(unlimited.statusCode).toBe(200);
  }, 60_000);
});
