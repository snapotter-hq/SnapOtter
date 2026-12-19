import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAN_FEATURES } from "../../../packages/enterprise/src/license.js";

// Gating contract (#4325): the signed payload's `features` array is the sole
// runtime authority. PLAN_FEATURES describes how plans are composed for the
// signing tooling; validateLicense does not consult it. These tests pin that
// separation so anyone who later makes the plan map authoritative gets a
// failing test and has to make that access-control change deliberately.
//
// The committed suite has no access to the private signing key, so we mock
// node:crypto to let a syntactically valid key through the signature check.

const verifyMock = vi.fn();
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    createPublicKey: vi.fn(
      () => ({ __publicKey: true }) as unknown as ReturnType<typeof actual.createPublicKey>,
    ),
    verify: (...args: unknown[]) => verifyMock(...args),
  };
});

function makeKey(payload: Record<string, unknown>): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sigB64 = Buffer.from("signature-bytes").toString("base64url");
  return `${payloadB64}.${sigB64}`;
}

const FUTURE = "2999-01-01T00:00:00.000Z";

async function loadValidate() {
  const mod = await import("../../../packages/enterprise/src/license.js");
  return mod.validateLicense;
}

afterEach(() => {
  verifyMock.mockReset();
});

describe("validateLicense feature authority", () => {
  it("returns the payload's features unchanged", async () => {
    verifyMock.mockReturnValue(true);
    const validateLicense = await loadValidate();
    const features = ["saml_sso", "s3_storage", "mfa"];

    const result = validateLicense(
      makeKey({
        org: "Acme",
        plan: "enterprise",
        features,
        seats: 10,
        issuedAt: "2020-01-01T00:00:00.000Z",
        expiresAt: FUTURE,
      }),
    );

    expect(result?.features).toEqual(features);
  });

  it("does not drop payload features that PLAN_FEATURES[plan] omits", async () => {
    verifyMock.mockReturnValue(true);
    const validateLicense = await loadValidate();
    // legal_hold is enterprise-only reference data, so a team payload that
    // carries it proves the plan map is not applied as an intersection.
    expect(PLAN_FEATURES.team).not.toContain("legal_hold");

    const result = validateLicense(
      makeKey({
        org: "Acme",
        plan: "team",
        features: ["legal_hold"],
        seats: 1,
        issuedAt: "2020-01-01T00:00:00.000Z",
        expiresAt: FUTURE,
      }),
    );

    expect(result?.features).toEqual(["legal_hold"]);
  });

  it("does not expand an enterprise payload to every plan feature", async () => {
    verifyMock.mockReturnValue(true);
    const validateLicense = await loadValidate();

    const result = validateLicense(
      makeKey({
        org: "Acme",
        plan: "enterprise",
        features: ["saml_sso"],
        seats: 1,
        issuedAt: "2020-01-01T00:00:00.000Z",
        expiresAt: FUTURE,
      }),
    );

    expect(result?.features).toEqual(["saml_sso"]);
    expect(result?.features).toHaveLength(1);
  });

  it("leaves seats and issuedAt unenforced", async () => {
    verifyMock.mockReturnValue(true);
    const validateLicense = await loadValidate();

    // Zero seats and a future issue date are returned as signed, not rejected
    // or rewritten. They are descriptive fields, not runtime gates.
    const result = validateLicense(
      makeKey({
        org: "Acme",
        plan: "team",
        features: [],
        seats: 0,
        issuedAt: FUTURE,
        expiresAt: FUTURE,
      }),
    );

    expect(result).toMatchObject({ seats: 0, issuedAt: FUTURE });
  });
});
