import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { RESULT_PAYLOAD_FILENAME } from "../../../apps/api/src/jobs/types.js";
import {
  createShareToken,
  hashSharePassword,
  hashShareToken,
  isResultSharingEnabledFor,
  isShareFilename,
  isSharePasswordAllowed,
  isShareTokenShape,
  SHARE_PASSWORD_MAX_LENGTH,
  SHARE_PASSWORD_MIN_LENGTH,
  shareAccessTokenMatches,
  shareExpiresAt,
  verifySharePassword,
} from "../../../apps/api/src/lib/result-share.js";

describe("share token helpers", () => {
  it("creates URL-safe 256-bit tokens and stores only their digest", () => {
    const token = createShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isShareTokenShape(token)).toBe(true);
    expect(createShareToken()).not.toBe(token);

    const digest = hashShareToken(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain(token);
    expect(hashShareToken(token)).toBe(digest);
  });

  it("rejects short, padded, or non-token strings", () => {
    for (const candidate of ["", "short", `${"a".repeat(42)}=`, `${"a".repeat(44)}`]) {
      expect(isShareTokenShape(candidate), candidate).toBe(false);
    }
  });

  it("compares access grants in constant time without accepting a different digest", () => {
    const raw = createShareToken();
    const stored = hashShareToken(raw);
    expect(shareAccessTokenMatches(raw, stored)).toBe(true);
    expect(shareAccessTokenMatches(createShareToken(), stored)).toBe(false);
    expect(shareAccessTokenMatches(raw, "0".repeat(64))).toBe(false);
  });
});

describe("share password helpers", () => {
  it("stores a salted scrypt digest, never the plaintext", async () => {
    const stored = await hashSharePassword("correct horse battery staple");
    expect(stored).not.toContain("correct horse");
    expect(stored.split(":")).toHaveLength(2);
    await expect(verifySharePassword("correct horse battery staple", stored)).resolves.toBe(true);
    await expect(verifySharePassword("wrong password", stored)).resolves.toBe(false);
  });

  it("keeps the configured password length bounds", () => {
    expect(isSharePasswordAllowed("a".repeat(SHARE_PASSWORD_MIN_LENGTH - 1))).toBe(false);
    expect(isSharePasswordAllowed("a".repeat(SHARE_PASSWORD_MIN_LENGTH))).toBe(true);
    expect(isSharePasswordAllowed("a".repeat(SHARE_PASSWORD_MAX_LENGTH))).toBe(true);
    expect(isSharePasswordAllowed("a".repeat(SHARE_PASSWORD_MAX_LENGTH + 1))).toBe(false);
  });
});

describe("share expiry", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");

  it("uses the chosen window when the result lives longer", () => {
    const expires = shareExpiresAt(now, "1h", new Date("2026-01-10T00:00:00.000Z"));
    expect(expires?.toISOString()).toBe("2026-01-01T01:00:00.000Z");
  });

  it("clamps to the result's retention deadline", () => {
    const deadline = new Date("2026-01-01T00:20:00.000Z");
    const expires = shareExpiresAt(now, "7d", deadline);
    expect(expires?.toISOString()).toBe(deadline.toISOString());
  });

  it("refuses a result whose retention deadline has already passed", () => {
    expect(shareExpiresAt(now, "1h", new Date("2025-12-31T23:59:00.000Z"))).toBeNull();
  });
});

describe("share filenames", () => {
  it("accepts one plain result basename, including a hidden name", () => {
    expect(isShareFilename("result.png")).toBe(true);
    expect(isShareFilename(".hidden.png")).toBe(true);
  });

  it("rejects traversal, separators, NUL, and the worker sidecar", () => {
    for (const filename of [
      "../result.png",
      "a/b.png",
      "a\\b.png",
      "result\0.png",
      "..",
      RESULT_PAYLOAD_FILENAME,
      "",
    ]) {
      expect(isShareFilename(filename), JSON.stringify(filename)).toBe(false);
    }
  });
});

describe("isResultSharingEnabledFor", () => {
  const anonymousUser = { id: "anonymous", role: "user" };
  const signedInUser = { id: "user-1", role: "user" };
  const adminUser = { id: "admin-1", role: "admin" };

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

  it("refuses sharing for a restricted anonymous user when auth is off", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "user";
    expect(isResultSharingEnabledFor(anonymousUser)).toBe(false);
    expect(isResultSharingEnabledFor(null)).toBe(false);
  });

  it("allows sharing for the admin anonymous role when auth is off", () => {
    env.AUTH_ENABLED = false;
    env.AUTH_MODE = "disabled";
    env.ANONYMOUS_ROLE = "admin";
    expect(isResultSharingEnabledFor({ id: "anonymous", role: "admin" })).toBe(true);
    expect(isResultSharingEnabledFor(null)).toBe(true);
  });

  it("keeps sharing for a signed-in session on an optional-auth restricted instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "user";
    expect(isResultSharingEnabledFor(anonymousUser)).toBe(false);
    // A route with no resolved user is still the anonymous visitor on an
    // optional-auth instance.
    expect(isResultSharingEnabledFor(null)).toBe(false);
    expect(isResultSharingEnabledFor(signedInUser)).toBe(true);
    expect(isResultSharingEnabledFor(adminUser)).toBe(true);
  });

  it("allows sharing for the admin anonymous role on an optional-auth instance", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "optional";
    env.ANONYMOUS_ROLE = "admin";
    expect(isResultSharingEnabledFor(null)).toBe(true);
    expect(isResultSharingEnabledFor({ id: "anonymous", role: "admin" })).toBe(true);
  });

  it("allows sharing for any signed-in user when auth is required", () => {
    env.AUTH_ENABLED = true;
    env.AUTH_MODE = "required";
    env.ANONYMOUS_ROLE = "user";
    expect(isResultSharingEnabledFor(signedInUser)).toBe(true);
    expect(isResultSharingEnabledFor(adminUser)).toBe(true);
    expect(isResultSharingEnabledFor(null)).toBe(true);
  });
});
