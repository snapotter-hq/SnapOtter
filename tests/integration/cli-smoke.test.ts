/**
 * End-to-end smoke test: the real CLI entry against a real API server.
 *
 * The server is the full Fastify app with Postgres and Redis, so this covers
 * the multipart upload, the sync-wait, the authenticated download, and the
 * on-disk result. Unit tests cover the mock-server cases (202, timeouts,
 * failures); this proves the contract against the routes the CLI actually
 * talks to.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runCli } from "../../packages/cli/src/cli.js";
import type { Io } from "../../packages/cli/src/reporter.js";
import { fixtures, readFixture } from "../fixtures/index.js";
import { buildTestApp, loginAsAdmin, type TestApp } from "./test-server.js";

interface Captured {
  io: Io;
  stdoutText: () => string;
  stderrText: () => string;
}

let testApp: TestApp;
let baseUrl: string;
let token: string;
let dir: string;

function capture(cwd: string): Captured {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      env: {},
      cwd,
    },
    stdoutText: () => out,
    stderrText: () => err,
  };
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "snapotter-cli-smoke-"));
  testApp = await buildTestApp();
  token = await loginAsAdmin(testApp.app);
  await testApp.app.listen({ port: 0, host: "127.0.0.1" });
  const address = testApp.app.server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await testApp.cleanup();
  await rm(dir, { recursive: true, force: true });
});

function connection(): string[] {
  return ["--url", baseUrl, "--api-key", token, "--config", join(dir, "config.json")];
}

it("resizes a real image through the API and writes the file", async () => {
  await writeFile(join(dir, "input.png"), readFixture(fixtures.image.base.png200));
  const harness = capture(dir);

  const code = await runCli(
    ["run", "resize", "input.png", "-s", '{"width":40}', "-o", "out.png", ...connection()],
    harness.io,
  );

  expect(code).toBe(0);
  const written = await readFile(join(dir, "out.png"));
  const metadata = await sharp(written).metadata();
  expect(metadata.format).toBe("png");
  expect(metadata.width).toBe(40);
});

it("exits 4 and names the credential problem when the key is wrong", async () => {
  await writeFile(join(dir, "input.png"), readFixture(fixtures.image.base.png200));
  const harness = capture(dir);

  const code = await runCli(
    [
      "run",
      "resize",
      "input.png",
      "--url",
      baseUrl,
      "--api-key",
      "si_not_a_real_key",
      "--config",
      join(dir, "config.json"),
    ],
    harness.io,
  );

  expect(code).toBe(4);
  expect(harness.stderrText()).toContain("API key was rejected");
});
