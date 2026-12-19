/**
 * SSO disabled-gate coverage (#4357).
 *
 * Both OIDC_ENABLED and SAML_ENABLED are off, the default for a Community
 * install. The SSO endpoints used to fall through to the generic 404, which
 * reads as "this route does not exist" rather than "this feature is off". They
 * now answer 403 with the same plain `{ error }` shape the other enterprise
 * gates use, so an admin configuring SSO can tell the endpoint exists and why
 * it refuses. The enabled paths are covered by oidc-auth.test.ts and
 * saml-auth.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.resetModules();
const { mockNoEnterprise } = await import("../../helpers/enterprise-mock.js");
mockNoEnterprise();

const { env } = await import("../../../apps/api/src/config.js");
const { buildTestApp } = await import("../test-server.js");

import type { TestApp } from "../test-server.js";

let testApp: TestApp;

// Pin both flags off even if the invoking shell exports them; env validation
// already ran at module load, so mutating the cached object is safe here.
const saved: Record<string, unknown> = {};
const SSO_OFF = { OIDC_ENABLED: false, SAML_ENABLED: false };

beforeAll(async () => {
  for (const [k, v] of Object.entries(SSO_OFF)) {
    saved[k] = (env as Record<string, unknown>)[k];
    (env as Record<string, unknown>)[k] = v;
  }
  testApp = await buildTestApp();
});

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    (env as Record<string, unknown>)[k] = v;
  }
  await testApp.cleanup();
});

describe("SSO endpoints with SSO off", () => {
  it("names the disabled OIDC gate on the login route", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/auth/oidc/login" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "OIDC SSO is not enabled" });
  });

  it("names the disabled SAML gate on the metadata route", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/auth/saml/metadata" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "SAML SSO is not enabled" });
  });

  it("names the disabled SAML gate on the login route", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/auth/saml/login" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "SAML SSO is not enabled" });
  });
});
