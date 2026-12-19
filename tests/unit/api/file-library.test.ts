import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import {
  isFileLibraryEnabled,
  isFileLibraryEnabledFor,
  isFileLibraryEnabledForJobUser,
} from "../../../apps/api/src/lib/file-library.js";

const original = {
  auth: env.AUTH_ENABLED,
  mode: env.AUTH_MODE,
  role: env.ANONYMOUS_ROLE,
};

afterEach(() => {
  env.AUTH_ENABLED = original.auth;
  env.AUTH_MODE = original.mode;
  env.ANONYMOUS_ROLE = original.role;
});

describe("isFileLibraryEnabled", () => {
  it("keeps the library for every authenticated deployment", () => {
    env.AUTH_ENABLED = true;
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabled()).toBe(true);
  });

  it("keeps the library when the anonymous role is admin, the historical no-login mode", () => {
    env.AUTH_ENABLED = false;
    env.ANONYMOUS_ROLE = "admin";
    expect(isFileLibraryEnabled()).toBe(true);
  });

  it("disables the library for a restricted anonymous role", () => {
    for (const role of ["user", "editor", "guest"]) {
      env.AUTH_ENABLED = false;
      env.ANONYMOUS_ROLE = role;
      expect(isFileLibraryEnabled(), role).toBe(false);
    }
  });
});

describe("isFileLibraryEnabledFor", () => {
  const anonymousUser = { id: "anonymous", role: "user" };
  const signedInUser = { id: "user-1", role: "user" };
  const adminUser = { id: "admin-1", role: "admin" };

  it("withholds the library from a restricted anonymous user when auth is off", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledFor(anonymousUser)).toBe(false);
    expect(isFileLibraryEnabledFor(null)).toBe(false);
  });

  it("keeps the library for the admin anonymous role when auth is off", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "admin";
    expect(isFileLibraryEnabledFor({ id: "anonymous", role: "admin" })).toBe(true);
    expect(isFileLibraryEnabledFor(null)).toBe(true);
  });

  it("keeps the library for a signed-in session on an optional-auth restricted instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledFor(anonymousUser)).toBe(false);
    // A public route can leave the request user unset; that is still the
    // anonymous visitor on an optional-auth instance.
    expect(isFileLibraryEnabledFor(null)).toBe(false);
    expect(isFileLibraryEnabledFor(signedInUser)).toBe(true);
    expect(isFileLibraryEnabledFor(adminUser)).toBe(true);
  });

  it("keeps the library for the admin anonymous role on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "admin";
    expect(isFileLibraryEnabledFor(null)).toBe(true);
    expect(isFileLibraryEnabledFor({ id: "anonymous", role: "admin" })).toBe(true);
  });

  it("keeps the library for any signed-in user when auth is required", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "required";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledFor(signedInUser)).toBe(true);
    expect(isFileLibraryEnabledFor(adminUser)).toBe(true);
    expect(isFileLibraryEnabledFor(null)).toBe(true);
  });
});

describe("isFileLibraryEnabledForJobUser", () => {
  it("keeps the library for a signed-in job on an optional-auth restricted instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledForJobUser("user-1")).toBe(true);
  });

  it("withholds the library for an anonymous job on an optional-auth restricted instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledForJobUser("anonymous")).toBe(false);
    expect(isFileLibraryEnabledForJobUser(null)).toBe(false);
  });

  it("keeps the library for the admin anonymous role on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "admin";
    expect(isFileLibraryEnabledForJobUser("user-1")).toBe(true);
    expect(isFileLibraryEnabledForJobUser("anonymous")).toBe(true);
    expect(isFileLibraryEnabledForJobUser(null)).toBe(true);
  });

  it("keeps the no-login instance gate for auth-off jobs even when a payload names a real user", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledForJobUser("user-1")).toBe(false);
    expect(isFileLibraryEnabledForJobUser("anonymous")).toBe(false);

    env.ANONYMOUS_ROLE = "admin";
    expect(isFileLibraryEnabledForJobUser("user-1")).toBe(true);
    expect(isFileLibraryEnabledForJobUser("anonymous")).toBe(true);
  });

  it("keeps the library for every job when auth is required", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "required";
    env.ANONYMOUS_ROLE = "user";
    expect(isFileLibraryEnabledForJobUser("user-1")).toBe(true);
    expect(isFileLibraryEnabledForJobUser("anonymous")).toBe(true);
    expect(isFileLibraryEnabledForJobUser(null)).toBe(true);
  });
});
