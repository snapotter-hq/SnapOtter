import { createPublicKey, verify } from "node:crypto";

const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAmbsNwJdTomjfwc7i9+s7xgSq+MIrDxvYPTki2SOwhI8=
-----END PUBLIC KEY-----`;

export const ENTERPRISE_FEATURES = [
  "saml_sso",
  "s3_storage",
  "scim",
  "webhooks",
  "audit_export",
  "mfa",
  "per_tool_permissions",
  "siem_forwarding",
  "tamper_resistant_audit",
  "legal_hold",
  "gdpr_lifecycle",
  "team_retention_overrides",
  "sso_enforcement",
  "ip_allowlist",
  "config_export_import",
  "upgrade_management",
  "admin_alerts",
  "distributed_tracing",
] as const;

export type EnterpriseFeature = (typeof ENTERPRISE_FEATURES)[number];

/**
 * Reference data describing how each plan is composed. It is not a runtime
 * gate: `validateLicense` returns the signed payload's own `features` array,
 * so a key can carry any subset of `ENTERPRISE_FEATURES` regardless of its
 * `plan`. Keep it in step with the plans you sell, but do not read it to
 * decide access.
 */
export const PLAN_FEATURES: Record<string, readonly EnterpriseFeature[]> = {
  team: [
    "saml_sso",
    "s3_storage",
    "audit_export",
    "siem_forwarding",
    "sso_enforcement",
    "upgrade_management",
    "admin_alerts",
    "webhooks",
  ],
  enterprise: ENTERPRISE_FEATURES,
};

export interface LicensePayload {
  org: string;
  plan: "team" | "enterprise";
  features: EnterpriseFeature[];
  seats: number;
  expiresAt: string;
  issuedAt: string;
}

/**
 * Verifies the key's signature and expiry, then returns the signed payload
 * unchanged. The payload's `features` array is the authoritative entitlement
 * list. `plan`, `seats`, and `issuedAt` are descriptive and are not enforced
 * here, and `PLAN_FEATURES` is not consulted.
 */
export function validateLicense(key: string): LicensePayload | null {
  try {
    const dotIndex = key.indexOf(".");
    if (dotIndex < 1) return null;

    const payloadBytes = Buffer.from(key.slice(0, dotIndex), "base64url");
    const signature = Buffer.from(key.slice(dotIndex + 1), "base64url");

    const publicKey = createPublicKey(PUBLIC_KEY_PEM);
    const valid = verify(null, payloadBytes, publicKey, signature);
    if (!valid) return null;

    const payload = JSON.parse(payloadBytes.toString("utf-8")) as LicensePayload;

    if (new Date(payload.expiresAt) < new Date()) return null;

    return payload;
  } catch {
    return null;
  }
}
