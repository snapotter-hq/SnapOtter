// Analytics error codes are lowercase, identifier-shaped tokens. The HTTP
// API already lowercases codes it parses from JSON payloads; worker errors can
// carry engine codes like ENGINE_UNAVAILABLE or SQLSTATE/errno values, so this
// normalizes them at the same boundary. Anything that does not fit the shape is
// dropped to "other" rather than leaking free text into PostHog.
const SAFE_ANALYTICS_ERROR_CODE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

export function normalizeAnalyticsErrorCode(code: string | null | undefined): string {
  if (!code) return "other";
  const normalized = code.trim().toLowerCase();
  return SAFE_ANALYTICS_ERROR_CODE.test(normalized) ? normalized : "other";
}
