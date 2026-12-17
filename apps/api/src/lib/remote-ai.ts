import type {
  RemoteAiCapabilities,
  RemoteAiFallbackMode,
  RemoteOcrRuntimeCapability,
} from "@snapotter/ai";
import * as ai from "@snapotter/ai";

const EMPTY_BUNDLES: ReadonlySet<string> = new Set();

function hasAiExport<K extends keyof typeof ai>(key: K): boolean {
  return Object.keys(ai).includes(key);
}

/**
 * Safe wrappers around the remote AI client exports in `@snapotter/ai`.
 *
 * Several existing unit and integration suites replace `@snapotter/ai` with
 * partial `vi.mock()` objects that omit `importOriginal`. Reading namespace
 * keys through `Object.keys()` avoids Vitest's missing-export proxy trap while
 * delegating directly to the real or mocked functions whenever present.
 */
export function safeIsRemoteAiConfigured(): boolean {
  if (!hasAiExport("isRemoteAiConfigured") || typeof ai.isRemoteAiConfigured !== "function") {
    return false;
  }
  return ai.isRemoteAiConfigured();
}

export async function safeRefreshRemoteAiCapabilities(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<RemoteAiCapabilities | null> {
  if (
    !hasAiExport("refreshRemoteAiCapabilities") ||
    typeof ai.refreshRemoteAiCapabilities !== "function"
  ) {
    return null;
  }
  return ai.refreshRemoteAiCapabilities(options);
}

export function safeGetRemoteAiCapabilities(): RemoteAiCapabilities | null {
  if (!hasAiExport("getRemoteAiCapabilities") || typeof ai.getRemoteAiCapabilities !== "function") {
    return null;
  }
  return ai.getRemoteAiCapabilities();
}

export function safeGetRemoteInstalledBundles(): ReadonlySet<string> {
  if (
    !hasAiExport("getRemoteInstalledBundles") ||
    typeof ai.getRemoteInstalledBundles !== "function"
  ) {
    return EMPTY_BUNDLES;
  }
  return ai.getRemoteInstalledBundles();
}

export function safeGetRemoteOcrRuntime(): RemoteOcrRuntimeCapability | undefined {
  if (!hasAiExport("getRemoteOcrRuntime") || typeof ai.getRemoteOcrRuntime !== "function") {
    return undefined;
  }
  return ai.getRemoteOcrRuntime();
}

/**
 * Whether a job the worker cannot take may run on this host instead. Asked of
 * the same resolver the dispatchers use, so a gate cannot read the mode
 * differently from the job it admits.
 */
export function safeGetRemoteAiFallback(): RemoteAiFallbackMode {
  if (!hasAiExport("resolveRemoteAiConfig") || typeof ai.resolveRemoteAiConfig !== "function") {
    return "local";
  }
  return ai.resolveRemoteAiConfig()?.fallback ?? "local";
}
