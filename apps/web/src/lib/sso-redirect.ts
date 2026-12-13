/**
 * Where the login page should send an unsigned-in visitor on an
 * AUTH_ENABLED=sso instance (#781), or null to keep the page as it is.
 *
 * The escape hatches stay out of the redirect: `?local=1` asks for the
 * break-glass form, and `error`, `notice`, and `mfaToken` mean the visitor
 * already came back from the provider (or is mid-MFA) and must see the page.
 * Preferring OIDC over SAML keeps a two-provider instance deterministic.
 */
export interface SsoRedirectConfig {
  authMode?: string;
  oidcEnabled?: boolean;
  oidcLoginUrl?: string | null;
  samlEnabled?: boolean;
  samlLoginUrl?: string | null;
}

export function pickIdpLoginUrl(
  config: SsoRedirectConfig,
  search: Pick<URLSearchParams, "get">,
): string | null {
  if (config.authMode !== "sso") return null;
  if (search.get("local") === "1") return null;
  if (search.get("mfaToken") || search.get("error") || search.get("notice")) return null;
  if (config.oidcEnabled && config.oidcLoginUrl) return config.oidcLoginUrl;
  if (config.samlEnabled && config.samlLoginUrl) return config.samlLoginUrl;
  return null;
}
