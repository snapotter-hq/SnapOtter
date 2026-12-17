import {
  fastLanguageUnsupportedReason,
  getOcrRuntimeCapability,
  OCR_OPTIONAL_LANGUAGE_MODELS,
  type OcrRuntimeCapability,
  type OcrRuntimeQuality,
  type OcrRuntimeUnavailableReason,
} from "@snapotter/ai";
import { InputValidationError } from "../modality/contract.js";
import {
  safeGetRemoteOcrRuntime,
  safeIsRemoteAiConfigured,
  safeRefreshRemoteAiCapabilities,
} from "./remote-ai.js";

export type OcrIngressQuality = "fast" | OcrRuntimeQuality;

const OCR_LANGUAGE_NOT_INSTALLED_GUIDANCE =
  "This language is not in the installed OCR pack. Update the Accurate OCR pack in Settings > AI Features, then run it again.";

const OCR_TEXT_LAYER_PACK_GUIDANCE =
  "Update the Accurate OCR pack in Settings > AI Features so it can draw a searchable text layer, then run it again.";

const FAST_LANGUAGE_REASON_CODES = new Map<string, string>([
  ["ko", "fast-korean-unsupported"],
  ["ar", "fast-arabic-unsupported"],
]);

export type OcrIngressResolution =
  | {
      ok: true;
      settings: unknown;
    }
  | {
      ok: false;
      code: "FEATURE_NOT_INSTALLED" | "FEATURE_INCOMPATIBLE";
      reason: string;
      requestedQuality: OcrIngressQuality;
      guidance?: string;
    };

/**
 * A missing OCR pack is a conflict with the current feature state (409), while
 * a pack that cannot serve the requested quality or language stays the older
 * 501. Callers answer both from the same rejection body.
 */
export function ocrIngressStatus(
  code: "FEATURE_NOT_INSTALLED" | "FEATURE_INCOMPATIBLE",
): 409 | 501 {
  return code === "FEATURE_NOT_INSTALLED" ? 409 : 501;
}

/**
 * What the OCR gates need to know about a runtime. The local capability also
 * carries its descriptor, which a remote worker's runtime has no equivalent of.
 */
export type OcrCapabilityView =
  | Omit<Extract<OcrRuntimeCapability, { available: true }>, "descriptor">
  | Extract<OcrRuntimeCapability, { available: false }>;

/**
 * The runtime an Accurate OCR job would run on. The AI_REMOTE_URL worker's
 * comes first because the job goes there first; this host's own is next, and
 * is also what explains an unavailable answer. Reads the cached remote
 * capabilities only, so the caller refreshes them before a decision that matters.
 */
export function readOcrCapability(): OcrCapabilityView {
  const remote = safeGetRemoteOcrRuntime();
  if (!remote) return getOcrRuntimeCapability();
  return {
    available: true,
    status: "ready",
    qualities: remote.qualities,
    providers: remote.providers,
    installedLanguages: remote.installedLanguages,
    searchablePdf: remote.searchablePdf,
  };
}

/**
 * The same answer for the job worker, which may be another process than the
 * one that probed the remote worker at ingress.
 */
export async function refreshOcrCapability(): Promise<OcrCapabilityView> {
  if (safeIsRemoteAiConfigured()) await safeRefreshRemoteAiCapabilities();
  return readOcrCapability();
}

type CapabilityReader = () => OcrCapabilityView;

export interface OcrIngressOptions {
  /** Original client settings, before a schema applies defaults. */
  requestedSettings?: unknown;
  /** Test seam for the capability reader. */
  readCapability?: CapabilityReader;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOcrQuality(value: unknown): value is OcrIngressQuality {
  return value === "fast" || value === "balanced" || value === "best";
}

/**
 * Pin an OCR quality tier at API ingress and enforce the optional runtime's
 * advertised capabilities. Callers must pass settings only after their tool
 * schema has accepted them; the returned settings are the value persisted on
 * the job, preventing a queued job from silently selecting another tier.
 */
export function resolveOcrIngressSettings(
  toolId: string,
  settings: unknown,
  options: OcrIngressOptions = {},
): OcrIngressResolution {
  if (toolId !== "ocr" && toolId !== "ocr-pdf") {
    return { ok: true, settings };
  }

  const parsedSettings = isRecord(settings) ? settings : {};
  const requestedSettings = isRecord(options.requestedSettings)
    ? options.requestedSettings
    : parsedSettings;
  const readCapability = options.readCapability ?? readOcrCapability;
  const explicitQuality = isOcrQuality(requestedSettings.quality)
    ? requestedSettings.quality
    : undefined;
  const legacyQuality =
    explicitQuality === undefined
      ? requestedSettings.engine === "tesseract"
        ? "fast"
        : requestedSettings.engine === "paddleocr"
          ? "balanced"
          : undefined
      : undefined;

  const language =
    typeof parsedSettings.language === "string" ? parsedSettings.language : undefined;
  const fastUnsupportedReason = fastLanguageUnsupportedReason(language);

  let capability: OcrCapabilityView | undefined;
  let quality = explicitQuality ?? legacyQuality;
  if (!quality) {
    capability = readCapability();
    if (fastUnsupportedReason) {
      quality =
        capability.available && capability.qualities.includes("best")
          ? "best"
          : capability.available && capability.qualities.includes("balanced")
            ? "balanced"
            : "best";
    } else {
      quality =
        capability.available && capability.qualities.includes("best")
          ? "best"
          : capability.available && capability.qualities.includes("balanced")
            ? "balanced"
            : "fast";
    }
  }

  const { engine: _legacyEngine, ...normalizedSettings } = parsedSettings;
  const settingsWithQuality = { ...normalizedSettings, quality };

  if (quality === "fast") {
    if (fastUnsupportedReason && language) {
      return {
        ok: false,
        code: "FEATURE_INCOMPATIBLE",
        reason: FAST_LANGUAGE_REASON_CODES.get(language) ?? "fast-language-unsupported",
        requestedQuality: "fast",
        guidance: fastUnsupportedReason,
      };
    }
    return { ok: true, settings: settingsWithQuality };
  }

  capability ??= readCapability();
  if (capability.available) {
    if (capability.qualities.includes(quality)) {
      // A pack built before text-layer support has no PyMuPDF and no layer
      // writer, so accurate searchable PDF stays an "update the pack" answer
      // instead of a queued job that cannot finish (#5891).
      if (
        toolId === "ocr-pdf" &&
        parsedSettings.outputFormat === "pdf" &&
        !capability.searchablePdf
      ) {
        return {
          ok: false,
          code: "FEATURE_INCOMPATIBLE",
          reason: "ocr-pack-update-required",
          requestedQuality: quality,
          guidance: OCR_TEXT_LAYER_PACK_GUIDANCE,
        };
      }
      if (
        language !== undefined &&
        Object.hasOwn(OCR_OPTIONAL_LANGUAGE_MODELS, language) &&
        !capability.installedLanguages.includes(language)
      ) {
        return {
          ok: false,
          code: "FEATURE_NOT_INSTALLED",
          reason: "language-not-installed",
          requestedQuality: quality,
          guidance: OCR_LANGUAGE_NOT_INSTALLED_GUIDANCE,
        };
      }
      return { ok: true, settings: settingsWithQuality };
    }

    return {
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "quality-not-supported",
      requestedQuality: quality,
    };
  }

  return {
    ok: false,
    code:
      capability.status === "invalid" || capability.status === "incompatible"
        ? "FEATURE_INCOMPATIBLE"
        : "FEATURE_NOT_INSTALLED",
    reason: capability.reason,
    requestedQuality: quality,
  };
}

export const OCR_RUNTIME_UNAVAILABLE = "OCR_RUNTIME_UNAVAILABLE";

type OcrRuntimeUnavailableCause = OcrRuntimeUnavailableReason | "quality-not-supported";

const OCR_RUNTIME_HINTS: Readonly<Record<OcrRuntimeUnavailableCause, string>> = {
  "descriptor-missing":
    "Install the Accurate OCR pack in Settings > AI Features, then run it again.",
  "descriptor-invalid":
    "Reinstall the Accurate OCR pack in Settings > AI Features, then run it again.",
  "artifact-incompatible":
    "Update the Accurate OCR pack in Settings > AI Features so it matches this server version, then run it again.",
  "insufficient-memory": "Free memory or raise the container's memory limit, then run it again.",
  "memory-capacity-unknown":
    "Set the container memory limit in Settings > AI Features, then run it again.",
  "unsupported-host":
    "Accurate OCR needs a supported Linux host. Use Fast OCR here, or move this instance.",
  "quality-not-supported":
    "Update the Accurate OCR pack in Settings > AI Features, then choose a tier it provides.",
};

/**
 * The accurate OCR runtime was there when the file was uploaded and is gone by
 * the time the worker looks. That is the operator's install, not the caller's
 * file, so it is a 503 with a code: the route and a batch of these answer it as
 * a server-side failure instead of a 422 that blames the upload (#2181).
 *
 * The reason travels with the message and picks the hint, so a missing pack, an
 * artifact that no longer matches this server, and a missing tier read
 * differently in the log and in Sentry (#2214). It also gets its own code:
 * ENGINE_UNAVAILABLE grouped an OCR outage with unrelated ffmpeg, qpdf and
 * decoder faults.
 */
export function ocrRuntimeUnavailable(
  quality: OcrRuntimeQuality,
  capability: OcrCapabilityView,
): InputValidationError {
  // `detail` can hold paths, so only the reason token is safe to carry.
  const reason: OcrRuntimeUnavailableCause = capability.available
    ? "quality-not-supported"
    : capability.reason;
  return new InputValidationError(
    `OCR ${quality} runtime is unavailable (${reason})`,
    503,
    OCR_RUNTIME_HINTS[reason],
    OCR_RUNTIME_UNAVAILABLE,
  );
}
