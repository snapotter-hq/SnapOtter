import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { isRestrictedAnonymousUser } from "../../../apps/api/src/lib/shared-surfaces.js";

const saved = {
  authEnabled: env.AUTH_ENABLED,
  authMode: env.AUTH_MODE,
  anonymousRole: env.ANONYMOUS_ROLE,
};

afterEach(() => {
  env.AUTH_ENABLED = saved.authEnabled;
  env.AUTH_MODE = saved.authMode;
  env.ANONYMOUS_ROLE = saved.anonymousRole;
});

const anonymousUser = { id: "anonymous", role: "user" };

describe("isRestrictedAnonymousUser", () => {
  it("withholds surfaces for the restricted synthetic user when auth is off", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "user";
    expect(isRestrictedAnonymousUser(anonymousUser)).toBe(true);
    expect(isRestrictedAnonymousUser(null)).toBe(true);
  });

  it("keeps surfaces for the admin anonymous role", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "admin";
    expect(isRestrictedAnonymousUser({ id: "anonymous", role: "admin" })).toBe(false);
    expect(isRestrictedAnonymousUser(null)).toBe(false);
  });

  it("withholds surfaces for a restricted anonymous request on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isRestrictedAnonymousUser(anonymousUser)).toBe(true);
    // Public routes in optional mode leave request.user unset; they still run
    // as the anonymous visitor.
    expect(isRestrictedAnonymousUser(null)).toBe(true);
  });

  it("keeps surfaces for a signed-in user on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isRestrictedAnonymousUser({ id: "admin-id", role: "admin" })).toBe(false);
    expect(isRestrictedAnonymousUser({ id: "user-id", role: "user" })).toBe(false);
  });

  it("keeps the admin anonymous role on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "admin";
    expect(isRestrictedAnonymousUser(null)).toBe(false);
    expect(isRestrictedAnonymousUser({ id: "anonymous", role: "admin" })).toBe(false);
  });

  it("does not treat required-auth requests without a user as anonymous", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "required";
    env.ANONYMOUS_ROLE = "user";
    expect(isRestrictedAnonymousUser(null)).toBe(false);
  });
});
