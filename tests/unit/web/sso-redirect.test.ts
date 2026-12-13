import { describe, expect, it } from "vitest";
import { pickIdpLoginUrl } from "../../../apps/web/src/lib/sso-redirect.js";

const ssoConfig = {
  authMode: "sso",
  oidcEnabled: true,
  oidcLoginUrl: "/api/auth/oidc/login",
  samlEnabled: false,
  samlLoginUrl: null,
};

describe("pickIdpLoginUrl", () => {
  it("sends an unsigned-in visitor to the OIDC provider in SSO-only mode", () => {
    expect(pickIdpLoginUrl(ssoConfig, new URLSearchParams())).toBe("/api/auth/oidc/login");
  });

  it("prefers OIDC when both providers are configured", () => {
    expect(
      pickIdpLoginUrl(
        {
          ...ssoConfig,
          samlEnabled: true,
          samlLoginUrl: "/api/auth/saml/login",
        },
        new URLSearchParams(),
      ),
    ).toBe("/api/auth/oidc/login");
  });

  it("uses SAML when it is the only provider", () => {
    expect(
      pickIdpLoginUrl(
        {
          authMode: "sso",
          oidcEnabled: false,
          oidcLoginUrl: null,
          samlEnabled: true,
          samlLoginUrl: "/api/auth/saml/login",
        },
        new URLSearchParams(),
      ),
    ).toBe("/api/auth/saml/login");
  });

  it("keeps the page for the break-glass form", () => {
    expect(pickIdpLoginUrl(ssoConfig, new URLSearchParams("local=1"))).toBeNull();
  });

  it("keeps the page during an MFA challenge", () => {
    expect(pickIdpLoginUrl(ssoConfig, new URLSearchParams("mfaToken=abc"))).toBeNull();
  });

  it("keeps the page after a failed provider round trip", () => {
    expect(
      pickIdpLoginUrl(ssoConfig, new URLSearchParams("error=oidc_provider_unreachable")),
    ).toBeNull();
    expect(pickIdpLoginUrl(ssoConfig, new URLSearchParams("notice=idp_logout_failed"))).toBeNull();
  });

  it("does nothing outside SSO-only mode", () => {
    expect(
      pickIdpLoginUrl({ ...ssoConfig, authMode: "required" }, new URLSearchParams()),
    ).toBeNull();
    expect(
      pickIdpLoginUrl({ ...ssoConfig, authMode: "optional" }, new URLSearchParams()),
    ).toBeNull();
    expect(
      pickIdpLoginUrl({ ...ssoConfig, authMode: undefined }, new URLSearchParams()),
    ).toBeNull();
  });

  it("does nothing when the mode is sso but no provider is configured", () => {
    expect(
      pickIdpLoginUrl(
        { authMode: "sso", oidcEnabled: false, oidcLoginUrl: null, samlEnabled: false },
        new URLSearchParams(),
      ),
    ).toBeNull();
  });
});
