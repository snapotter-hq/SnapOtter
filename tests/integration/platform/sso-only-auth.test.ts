import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { buildTestApp, createUserAndLogin, type TestApp } from "../test-server.js";

/**
 * AUTH_ENABLED=sso (#781): local password sign-in is refused for every
 * account, the login page is told to redirect to the identity provider, and a
 * time-limited break-glass window is the only local way back in for admins.
 */
const USER_PASSWORD = "Userpass1";

const original = {
  auth: env.AUTH_ENABLED,
  mode: env.AUTH_MODE,
  until: env.SSO_BREAK_GLASS_UNTIL,
  role: env.ANONYMOUS_ROLE,
};

let testApp: TestApp;
let app: TestApp["app"];

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  // Create the non-admin account while normal password login still works.
  await createUserAndLogin(app, "plainuser", "user", USER_PASSWORD);
});

afterEach(() => {
  env.AUTH_ENABLED = original.auth;
  env.AUTH_MODE = original.mode;
  env.SSO_BREAK_GLASS_UNTIL = original.until;
  env.ANONYMOUS_ROLE = original.role;
});

afterAll(async () => {
  await testApp.cleanup();
});

function becomeSso(until = ""): void {
  env.AUTH_ENABLED = true;
  env.AUTH_MODE = "sso";
  env.SSO_BREAK_GLASS_UNTIL = until;
  env.ANONYMOUS_ROLE = "admin";
}

function login(username: string, password: string) {
  return app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password },
  });
}

async function authConfig(): Promise<{
  authEnabled: boolean;
  authOptional: boolean;
  authMode: string;
  breakGlassActive: boolean;
}> {
  const res = await app.inject({ method: "GET", url: "/api/v1/config/auth" });
  expect(res.statusCode).toBe(200);
  return JSON.parse(res.body);
}

describe("SSO-only mode is visible to the web app", () => {
  it("reports the sso mode and a closed break-glass window", async () => {
    becomeSso();

    const config = await authConfig();
    expect(config.authEnabled).toBe(true);
    expect(config.authOptional).toBe(false);
    expect(config.authMode).toBe("sso");
    expect(config.breakGlassActive).toBe(false);
  });

  it("reports the window as open while it is in the future", async () => {
    becomeSso("2999-01-01T00:00:00Z");

    const config = await authConfig();
    expect(config.breakGlassActive).toBe(true);
  });
});

describe("local password sign-in is refused", () => {
  it("refuses a normal user even with the right password", async () => {
    becomeSso();

    const res = await login("plainuser", USER_PASSWORD);
    expect(res.statusCode).toBe(401);
  });

  it("refuses an admin outside the break-glass window", async () => {
    becomeSso();

    const res = await login("admin", "Adminpass1");
    expect(res.statusCode).toBe(401);
  });

  it("refuses an admin after the break-glass window has expired", async () => {
    becomeSso("2020-01-01T00:00:00Z");

    const res = await login("admin", "Adminpass1");
    expect(res.statusCode).toBe(401);
  });

  it("still refuses a normal user while the window is open", async () => {
    becomeSso("2999-01-01T00:00:00Z");

    const res = await login("plainuser", USER_PASSWORD);
    expect(res.statusCode).toBe(401);
  });
});

describe("break-glass recovery", () => {
  it("lets an admin sign in while the window is open", async () => {
    becomeSso("2999-01-01T00:00:00Z");

    const res = await login("admin", "Adminpass1");
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { token?: string; user: { role: string } };
    expect(body.token).toBeTruthy();
    expect(body.user.role).toBe("admin");
  });
});

describe("no anonymous fallback in SSO-only mode", () => {
  it("answers 401 without a token instead of handing out the anonymous admin", async () => {
    becomeSso();

    const res = await app.inject({ method: "GET", url: "/api/v1/settings" });
    expect(res.statusCode).toBe(401);
  });
});
