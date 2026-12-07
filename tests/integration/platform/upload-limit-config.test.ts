/**
 * GET /api/v1/config/limits exposes the instance's per-file upload cap so the
 * dropzone can show it before an upload is attempted (#5435). 0 means
 * unlimited, and the endpoint stays public when auth is disabled.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { buildTestApp, type TestApp } from "../test-server.js";

let testApp: TestApp;
const originalLimit = env.MAX_UPLOAD_SIZE_MB;
const originalAuth = env.AUTH_ENABLED;

async function fetchLimits(): Promise<Record<string, unknown>> {
  const res = await testApp.app.inject({ method: "GET", url: "/api/v1/config/limits" });
  expect(res.statusCode).toBe(200);
  return JSON.parse(res.body);
}

beforeAll(async () => {
  testApp = await buildTestApp();
});

afterEach(() => {
  env.MAX_UPLOAD_SIZE_MB = originalLimit;
  env.AUTH_ENABLED = originalAuth;
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("GET /api/v1/config/limits", () => {
  it("returns the configured per-file cap", async () => {
    env.MAX_UPLOAD_SIZE_MB = 100;
    expect((await fetchLimits()).maxUploadSizeMb).toBe(100);
  });

  it("returns 0 for an unlimited instance", async () => {
    env.MAX_UPLOAD_SIZE_MB = 0;
    expect((await fetchLimits()).maxUploadSizeMb).toBe(0);
  });

  it("stays public when authentication is disabled", async () => {
    env.AUTH_ENABLED = false;
    env.MAX_UPLOAD_SIZE_MB = 25;
    expect((await fetchLimits()).maxUploadSizeMb).toBe(25);
  });
});
