/**
 * SAML license-gate coverage.
 *
 * saml-auth.test.ts licenses the saml_sso feature so the routes register. This
 * companion drives the *other* branch: SAML_ENABLED is on, but the enterprise
 * saml_sso feature is NOT licensed. registerSaml() logs a warning and keeps the
 * metadata and login routes registered behind a 403 license gate, so an admin
 * can tell the feature exists but is not licensed (#4357). The ACS callback is
 * only meaningful with a signed assertion from a configured IdP, so it stays
 * unregistered. Isolated in its own file because the enterprise gate is mocked
 * to deny (mockNoEnterprise via vi.doMock), the inverse of the sibling suite.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.resetModules();
const { mockNoEnterprise } = await import("../../helpers/enterprise-mock.js");
mockNoEnterprise();

const { env } = await import("../../../apps/api/src/config.js");
const { buildTestApp } = await import("../test-server.js");

import type { TestApp } from "../test-server.js";

let testApp: TestApp;

// SAML env is validated by loadEnv()'s superRefine only at load time; the
// module graph is already loaded here, so mutating the cached env after the
// fact turns SAML on for registerSaml() without tripping that validation.
const saved: Record<string, unknown> = {};
const SAML_ENV = {
  SAML_ENABLED: true,
  EXTERNAL_URL: "http://localhost:9999",
  SAML_IDP_SSO_URL: "http://localhost:0/sso",
  SAML_IDP_CERTIFICATE: "MIIC-test-certificate",
};

beforeAll(async () => {
  for (const [k, v] of Object.entries(SAML_ENV)) {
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

describe("SAML routes when saml_sso is not licensed", () => {
  it("answers the metadata route with the license gate", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/auth/saml/metadata" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({
      error: "SAML SSO requires an enterprise license with the saml_sso feature",
    });
  });

  it("answers the login route with the license gate", async () => {
    const res = await testApp.app.inject({ method: "GET", url: "/api/auth/saml/login" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({
      error: "SAML SSO requires an enterprise license with the saml_sso feature",
    });
  });

  it("does not register the ACS callback route", async () => {
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/auth/saml/callback",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "SAMLResponse=stub",
    });
    expect(res.statusCode).toBe(404);
  });
});
