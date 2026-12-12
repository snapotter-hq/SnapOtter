import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { isFileLibraryEnabled } from "../../../apps/api/src/lib/file-library.js";

const original = { auth: env.AUTH_ENABLED, role: env.ANONYMOUS_ROLE };

afterEach(() => {
  env.AUTH_ENABLED = original.auth;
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
