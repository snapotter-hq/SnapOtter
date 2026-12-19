import type { TranslationKeys } from "@snapotter/shared";
import { format } from "@/lib/format";

/**
 * FEATURE_BUNDLES carries English names and descriptions as data, and the API
 * serves them as-is. Display strings come from the featureBundles namespace,
 * keyed by bundle id, falling back to the server's string for ids the locale
 * files don't know (an API newer than this client).
 */

type BundleLabels = { id: string; name: string; description: string };

function entry(t: TranslationKeys, id: string): { name?: string; description?: string } {
  return (t.featureBundles as Record<string, { name?: string; description?: string }>)[id] ?? {};
}

export function bundleName(t: TranslationKeys, bundle: Pick<BundleLabels, "id" | "name">): string {
  return entry(t, bundle.id).name ?? bundle.name;
}

export function bundleDescription(
  t: TranslationKeys,
  bundle: Pick<BundleLabels, "id" | "description">,
): string {
  return entry(t, bundle.id).description ?? bundle.description;
}

/** The label used when naming a bundle as something installable on a worker. */
export function bundleFeatureLabel(
  t: TranslationKeys,
  bundle: Pick<BundleLabels, "id" | "name">,
): string {
  return bundle.id === "ocr" ? t.settings.aiFeatures.importOcr : bundleName(t, bundle);
}

/** Why the remote worker's gate refused a bundle, rather than a local install. */
export function isRemoteGateReason(
  reason: string | null | undefined,
): reason is "remote-unreachable" | "remote-unauthorized" | "remote-bundle-missing" {
  return (
    reason === "remote-unreachable" ||
    reason === "remote-unauthorized" ||
    reason === "remote-bundle-missing"
  );
}

/** Localized, actionable message when the remote worker is why a bundle can't run. */
export function remoteWorkerGateMessage(
  t: TranslationKeys,
  reason: string | null | undefined,
  bundle: Pick<BundleLabels, "id" | "name">,
): string | null {
  if (reason === "remote-unreachable") return t.errors.remoteWorkerUnreachable;
  if (reason === "remote-unauthorized") return t.errors.remoteWorkerUnauthorized;
  if (reason === "remote-bundle-missing") {
    return format(t.errors.remoteWorkerBundleMissing, {
      feature: bundleFeatureLabel(t, bundle),
    });
  }
  return null;
}

/**
 * The message for a 409 FEATURE_NOT_INSTALLED answer. The API names the
 * bundle by id (`feature`) and in English (`featureName`); the id wins so the
 * user reads the bundle in their own language. Pass the already-translated
 * tool name when the failure belongs to one tool rather than a pipeline.
 * Remote AI worker reasons (#6441) name the worker instead of an install the
 * user can't fix from Settings. A rejected worker token names AI_REMOTE_TOKEN.
 */
export function featureNotInstalledMessage(
  t: TranslationKeys,
  error: { feature: string; featureName: string; compatibilityReason?: string },
  toolName?: string,
): string {
  if (error.compatibilityReason === "remote-unauthorized") {
    return t.errors.remoteWorkerUnauthorized;
  }
  if (error.compatibilityReason === "remote-unreachable") {
    return t.errors.codes["ai-remote-unreachable"];
  }
  const feature = bundleName(t, { id: error.feature, name: error.featureName });
  if (error.compatibilityReason === "remote-runtime-missing") {
    return format(t.errors.aiWorkerRuntimeMissing, { feature });
  }
  if (error.compatibilityReason === "remote-bundle-missing") {
    return format(t.errors.remoteWorkerBundleMissing, {
      feature: bundleFeatureLabel(t, { id: error.feature, name: error.featureName }),
    });
  }
  return toolName === undefined
    ? format(t.errors.featureNotInstalled, { feature })
    : format(t.errors.featureNotInstalledForTool, { tool: toolName, feature });
}

/**
 * Why an incompatible bundle can't be installed here, for reasons the remote
 * AI worker owns. The reason token comes from the API's feature state.
 */
export function remoteOcrCompatibilityMessage(
  t: TranslationKeys,
  compatibilityReason: string | null | undefined,
): string | null {
  switch (compatibilityReason) {
    case "remote-ocr-version-mismatch":
      return t.settings.aiFeatures.remoteOcrVersionMismatch;
    case "not-installed":
      return t.settings.aiFeatures.remoteOcrNotInstalled;
    case "invalid-runtime":
      return t.settings.aiFeatures.remoteOcrInvalidRuntime;
    case "unsupported-host":
      return t.settings.aiFeatures.remoteOcrUnsupportedHost;
    case "probe-failed":
      return t.settings.aiFeatures.remoteOcrProbeFailed;
    default:
      return null;
  }
}

/**
 * The message for a 501 FEATURE_INCOMPATIBLE answer (#1438). Fast OCR with
 * Korean and Arabic carry their own localized guidance; hardware and runtime
 * incompatibilities name the bundle in the active locale.
 */
export function featureIncompatibleMessage(
  t: TranslationKeys,
  error: { feature: string; featureName: string; compatibilityReason?: string },
): string {
  if (error.compatibilityReason === "fast-korean-unsupported") {
    return t.toolSettings.ocr.fastKoreanUnsupported;
  }
  if (error.compatibilityReason === "fast-arabic-unsupported") {
    return t.toolSettings.ocr.fastArabicUnsupported;
  }
  if (error.compatibilityReason === "ocr-pack-update-required") {
    return t.errors.codes.OCR_RUNTIME_UNAVAILABLE;
  }
  const feature = bundleName(t, { id: error.feature, name: error.featureName });
  return format(t.errors.featureIncompatible, { feature });
}
