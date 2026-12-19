import type { EnterpriseFeature } from "@snapotter/enterprise";
import { type ReportContext, reportError } from "./error-report.js";

/**
 * Node raises one of these codes when a dynamically imported module genuinely is
 * not installed. Any other import failure means the module is present but failed
 * to load, which is a real fault, not the expected OSS "no enterprise" state.
 * Exported for direct unit testing: vitest wraps a throwing module mock in its
 * own error and strips the original code, so this branch cannot be driven with a
 * real ERR_MODULE_NOT_FOUND through the module mock.
 */
export function isModuleNotFound(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND";
}

/**
 * Log and report a genuine enterprise-check failure. Two guards, because the
 * whole point of this helper is to degrade gracefully: reporting the degradation
 * must never itself throw.
 *
 * `reportError` runs first and is internally guarded. `logger` is imported lazily
 * (it keeps the logger out of every gate consumer's module graph) and its use is
 * wrapped, so a logging fault can never turn a disabled feature into a throw.
 */
async function reportFeatureFailure(
  err: unknown,
  feature: EnterpriseFeature,
  source: ReportContext["source"],
  message: string,
): Promise<void> {
  void reportError(err, { source, subsystem: "enterprise-feature" });
  try {
    const { logger } = await import("./logger.js");
    logger.error({ err, feature }, message);
  } catch {
    // Best-effort local log; telemetry must never throw.
  }
}

/**
 * In-flight dynamic import of `@snapotter/enterprise`, shared by every caller
 * that arrives while it is pending (snapotter-hq/SnapOtter#1000).
 *
 * Under vitest's module mocker, two overlapping imports of a `vi.doMock`ed
 * module resolve differently: one caller gets the mock and the other gets the
 * real, unlicensed module. Concurrent SCIM requests in the integration suite
 * hit that, one of the two was denied with a 403, and the race tests timed out.
 * Node's own loader has no such split, so in production this only saves
 * duplicate import calls.
 *
 * Only the pending promise is held. Once it settles the slot is cleared and the
 * next call imports again, so a `vi.resetModules()` plus a fresh `vi.doMock`
 * between tests still applies, and a failed load is not remembered.
 */
let pendingEnterpriseImport: Promise<typeof import("@snapotter/enterprise")> | null = null;

function loadEnterpriseModule(): Promise<typeof import("@snapotter/enterprise")> {
  if (pendingEnterpriseImport) {
    return pendingEnterpriseImport;
  }
  const inflight = import("@snapotter/enterprise");
  pendingEnterpriseImport = inflight;
  // Both handlers are needed: `.finally()` would return a promise that
  // rejects again with the load error, and nothing awaits it, so a failed
  // load would also raise an unhandled rejection. Callers still see the
  // error through `inflight` itself.
  inflight.then(
    () => {
      pendingEnterpriseImport = null;
    },
    () => {
      pendingEnterpriseImport = null;
    },
  );
  return inflight;
}

/**
 * Stable code on a 403 body when the enterprise licence gate refused, as
 * opposed to the RBAC guard. The status stays 403, so clients that only check
 * the status are unaffected; this code lets others branch on the reason
 * without parsing the message (#5557).
 */
export const ENTERPRISE_REQUIRED_CODE = "ENTERPRISE_REQUIRED" as const;

/**
 * Error body for an enterprise licence refusal. Send it with status 403. The
 * response envelope keeps an explicit code rather than stamping `FORBIDDEN`.
 */
export function enterpriseRequired(message: string): {
  error: string;
  code: typeof ENTERPRISE_REQUIRED_CODE;
} {
  return { error: message, code: ENTERPRISE_REQUIRED_CODE };
}

/**
 * Whether an enterprise feature is licensed, resolved through the sanctioned
 * `@snapotter/enterprise` boundary (the same dynamic import every gate uses).
 *
 * Returns false when the enterprise package is absent (the OSS build) and stays
 * silent, because that is the expected state. Every other failure degrades to
 * false too, but is logged and reported first: a present-but-broken enterprise
 * module, or `isFeatureEnabled` throwing (it cannot today, but a future refactor
 * that adds IO could). Without that split, a licensed instance whose license
 * machinery faulted is indistinguishable from an unlicensed one and the gate
 * denies with no trace (snapotter-hq/SnapOtter#868).
 *
 * `source` only tags the Sentry report with where the check ran (a request is
 * "http", boot-time registration is "boot", a job is "worker"); it never changes
 * the result.
 */
export async function isEnterpriseFeatureEnabled(
  feature: EnterpriseFeature,
  source: ReportContext["source"] = "http",
): Promise<boolean> {
  let mod: typeof import("@snapotter/enterprise");
  try {
    mod = await loadEnterpriseModule();
  } catch (err) {
    if (!isModuleNotFound(err)) {
      await reportFeatureFailure(
        err,
        feature,
        source,
        "enterprise module failed to load; treating feature as disabled",
      );
    }
    return false;
  }
  try {
    return mod.isFeatureEnabled(feature);
  } catch (err) {
    await reportFeatureFailure(
      err,
      feature,
      source,
      "isFeatureEnabled threw; treating feature as disabled",
    );
    return false;
  }
}
