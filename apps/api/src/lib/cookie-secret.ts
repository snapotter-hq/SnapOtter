import { randomUUID } from "node:crypto";
import { ensureSetting } from "./settings-helpers.js";

/**
 * Return the stored cookie signing secret, generating one on first boot.
 * Boot seeds can run on several replicas at once against an empty database, so
 * this adopts whichever secret was stored first. A replica that kept its own
 * generated value would sign the OIDC state cookie with a key its peers do not
 * share, and a login that started on one replica would fail the state check on
 * another (#4500).
 */
export function ensureCookieSecret(): Promise<string> {
  return ensureSetting("cookie_secret", () => randomUUID() + randomUUID());
}
