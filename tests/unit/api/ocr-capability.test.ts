import type { OcrRuntimeCapability } from "@snapotter/ai";
import { OCR_FAST_UNSUPPORTED_LANGUAGES } from "@snapotter/shared";
import { describe, expect, it, vi } from "vitest";
import {
  ocrRuntimeUnavailable,
  resolveOcrIngressSettings,
} from "../../../apps/api/src/lib/ocr-capability.js";

const missingCapability: OcrRuntimeCapability = {
  available: false,
  status: "missing",
  reason: "descriptor-missing",
  qualities: [],
  providers: [],
};

const incompatibleCapability: OcrRuntimeCapability = {
  available: false,
  status: "invalid",
  reason: "descriptor-invalid",
  qualities: [],
  providers: [],
};

const artifactIncompatibleCapability: OcrRuntimeCapability = {
  available: false,
  status: "incompatible",
  reason: "artifact-incompatible",
  qualities: [],
  providers: [],
};

function readyCapability(
  qualities: readonly ("balanced" | "best")[],
  installedLanguages: readonly string[] = ["ar"],
  searchablePdf = true,
): OcrRuntimeCapability {
  return {
    available: true,
    status: "ready",
    qualities,
    providers: ["CPUExecutionProvider"],
    installedLanguages,
    searchablePdf,
    descriptor: {} as never,
  };
}

describe("resolveOcrIngressSettings", () => {
  it("leaves non-OCR tool settings alone without inspecting OCR capability", () => {
    const settings = { quality: 80 };
    const getCapability = vi.fn(() => missingCapability);

    expect(
      resolveOcrIngressSettings("compress", settings, { readCapability: getCapability }),
    ).toEqual({
      ok: true,
      settings,
    });
    expect(getCapability).not.toHaveBeenCalled();
  });

  it.each(["ocr", "ocr-pdf"])("admits an explicit Fast tier for non-Korean %s", (toolId) => {
    const getCapability = vi.fn(() => incompatibleCapability);

    expect(
      resolveOcrIngressSettings(
        toolId,
        { quality: "fast", language: "en" },
        { readCapability: getCapability },
      ),
    ).toEqual({
      ok: true,
      settings: { quality: "fast", language: "en" },
    });
    expect(getCapability).not.toHaveBeenCalled();
  });

  it.each(["ocr", "ocr-pdf"])(
    "rejects explicit Fast Korean %s before reading or queueing an accurate runtime",
    (toolId) => {
      const getCapability = vi.fn(() => readyCapability(["balanced", "best"]));

      expect(
        resolveOcrIngressSettings(
          toolId,
          { quality: "fast", language: "ko" },
          { readCapability: getCapability },
        ),
      ).toEqual({
        ok: false,
        code: "FEATURE_INCOMPATIBLE",
        reason: "fast-korean-unsupported",
        requestedQuality: "fast",
        guidance:
          "Fast OCR does not support Korean. Install the Accurate OCR bundle and choose Balanced or Best.",
      });
      expect(getCapability).not.toHaveBeenCalled();
    },
  );

  it("resolves an omitted tier to Best when the healthy runtime supports it", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { language: "auto" },
        {
          readCapability: () => readyCapability(["balanced", "best"]),
        },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "auto", quality: "best" },
    });
  });

  it("resolves an omitted non-Korean tier to Balanced when it is the best available tier", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { language: "en", pages: "all" },
        { readCapability: () => readyCapability(["balanced"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "en", pages: "all", quality: "balanced" },
    });
  });

  it("resolves an omitted tier to Fast when no healthy runtime is active", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { pages: "all" },
        {
          readCapability: () => missingCapability,
        },
      ),
    ).toEqual({
      ok: true,
      settings: { pages: "all", quality: "fast" },
    });
  });

  it("resolves omitted Korean to Best when Best is available", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { language: "ko" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "ko", quality: "best" },
    });
  });

  it("resolves omitted Korean to Balanced when it is the available accurate tier", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { language: "ko", pages: "all" },
        { readCapability: () => readyCapability(["balanced"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "ko", pages: "all", quality: "balanced" },
    });
  });

  it("pins omitted Korean to an accurate tier when the pack is missing", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { language: "ko" },
        { readCapability: () => missingCapability },
      ),
    ).toEqual({
      ok: false,
      code: "FEATURE_NOT_INSTALLED",
      reason: "descriptor-missing",
      requestedQuality: "best",
    });
  });

  it("uses the request to detect omission even if a schema supplied a quality default", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "balanced", language: "auto" },
        {
          requestedSettings: { language: "auto" },
          readCapability: () => readyCapability(["balanced", "best"]),
        },
      ),
    ).toEqual({
      ok: true,
      settings: { quality: "best", language: "auto" },
    });
  });

  it.each([
    ["tesseract", "fast"],
    ["paddleocr", "balanced"],
  ] as const)("maps legacy engine %s only when quality is absent", (engine, quality) => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { engine, language: "en" },
        {
          readCapability: () => readyCapability(["balanced", "best"]),
        },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "en", quality },
    });
  });

  it.each(["ocr", "ocr-pdf"])(
    "rejects explicit Fast Arabic %s before reading or queueing an accurate runtime",
    (toolId) => {
      const getCapability = vi.fn(() => readyCapability(["balanced", "best"]));

      expect(
        resolveOcrIngressSettings(
          toolId,
          { quality: "fast", language: "ar" },
          { readCapability: getCapability },
        ),
      ).toEqual({
        ok: false,
        code: "FEATURE_INCOMPATIBLE",
        reason: "fast-arabic-unsupported",
        requestedQuality: "fast",
        guidance:
          "Fast OCR does not support Arabic. Install the Accurate OCR bundle and choose Balanced or Best.",
      });
      expect(getCapability).not.toHaveBeenCalled();
    },
  );

  it("defaults Arabic to the accurate tier like Korean when no quality is requested", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { language: "ar" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toMatchObject({ ok: true, settings: { language: "ar", quality: "best" } });
  });

  it.each([...OCR_FAST_UNSUPPORTED_LANGUAGES])(
    "gives Fast-unsupported language %s its own reason code, not the generic fallback",
    (language) => {
      const result = resolveOcrIngressSettings(
        "ocr",
        { quality: "fast", language },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      );

      expect(result).toMatchObject({ ok: false, code: "FEATURE_INCOMPATIBLE" });
      expect(result).not.toMatchObject({ reason: "fast-language-unsupported" });
    },
  );

  it.each(["ocr", "ocr-pdf"])(
    "rejects Arabic %s when the installed pack predates the Arabic recognizer",
    (toolId) => {
      const getCapability = vi.fn(() => readyCapability(["balanced", "best"], []));

      expect(
        resolveOcrIngressSettings(
          toolId,
          { quality: "balanced", language: "ar" },
          { readCapability: getCapability },
        ),
      ).toEqual({
        ok: false,
        code: "FEATURE_NOT_INSTALLED",
        reason: "language-not-installed",
        requestedQuality: "balanced",
        guidance:
          "This language is not in the installed OCR pack. Update the Accurate OCR pack in Settings > AI Features, then run it again.",
      });
    },
  );

  it("keeps other languages working on a pack that predates the Arabic recognizer", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "balanced", language: "en" },
        { readCapability: () => readyCapability(["balanced", "best"], []) },
      ),
    ).toEqual({ ok: true, settings: { language: "en", quality: "balanced" } });
  });

  it("accepts Arabic on the Accurate tiers when the pack includes the recognizer", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "best", language: "ar" },
        { readCapability: () => readyCapability(["balanced", "best"], ["ar"]) },
      ),
    ).toEqual({ ok: true, settings: { language: "ar", quality: "best" } });
  });

  it("rejects legacy Tesseract for Korean like explicit Fast", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { engine: "tesseract", language: "ko" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toMatchObject({
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "fast-korean-unsupported",
      requestedQuality: "fast",
    });
  });

  it("maps legacy PaddleOCR Korean requests to Balanced normally", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { engine: "paddleocr", language: "ko", pages: "all" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { language: "ko", pages: "all", quality: "balanced" },
    });
  });

  it("lets an explicit quality override the legacy engine and removes the legacy field", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "best", engine: "tesseract", language: "en" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { quality: "best", language: "en" },
    });
  });

  it("reports a missing accurate runtime as FEATURE_NOT_INSTALLED", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "balanced" },
        {
          readCapability: () => missingCapability,
        },
      ),
    ).toEqual({
      ok: false,
      code: "FEATURE_NOT_INSTALLED",
      reason: "descriptor-missing",
      requestedQuality: "balanced",
    });
  });

  it("reports an invalid runtime as FEATURE_INCOMPATIBLE with its reason", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { quality: "best" },
        {
          readCapability: () => incompatibleCapability,
        },
      ),
    ).toEqual({
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "descriptor-invalid",
      requestedQuality: "best",
    });
  });

  it("reports a healthy runtime missing the requested tier as incompatible", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr",
        { quality: "best" },
        {
          readCapability: () => readyCapability(["balanced"]),
        },
      ),
    ).toEqual({
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "quality-not-supported",
      requestedQuality: "best",
    });
  });

  it("gates an accurate searchable PDF on the pack's text-layer capability", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { quality: "best", outputFormat: "pdf" },
        { readCapability: () => readyCapability(["balanced", "best"], ["ar"], false) },
      ),
    ).toEqual({
      ok: false,
      code: "FEATURE_INCOMPATIBLE",
      reason: "ocr-pack-update-required",
      requestedQuality: "best",
      guidance: expect.stringContaining("Update the Accurate OCR pack"),
    });
  });

  it("admits an accurate searchable PDF when the pack declares the text layer", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { quality: "balanced", outputFormat: "pdf" },
        { readCapability: () => readyCapability(["balanced", "best"]) },
      ),
    ).toEqual({
      ok: true,
      settings: { quality: "balanced", outputFormat: "pdf" },
    });
  });

  it("leaves an accurate transcript request independent of the text-layer flag", () => {
    expect(
      resolveOcrIngressSettings(
        "ocr-pdf",
        { quality: "balanced" },
        { readCapability: () => readyCapability(["balanced"], [], false) },
      ),
    ).toEqual({
      ok: true,
      settings: { quality: "balanced" },
    });
  });
});

describe("ocrRuntimeUnavailable (#2214)", () => {
  const reasons = [
    ["descriptor-missing", "missing"],
    ["descriptor-invalid", "invalid"],
    ["artifact-incompatible", "incompatible"],
    ["insufficient-memory", "invalid"],
    ["memory-capacity-unknown", "invalid"],
    ["unsupported-host", "missing"],
  ] as const;

  const unavailable = (
    status: "missing" | "invalid" | "incompatible",
    reason: Extract<OcrRuntimeCapability, { available: false }>["reason"],
  ): OcrRuntimeCapability => ({ available: false, status, reason, qualities: [], providers: [] });

  it.each(reasons)("names the %s reason on a 503 with its own code", (reason, status) => {
    const err = ocrRuntimeUnavailable("best", unavailable(status, reason));

    expect(err).toMatchObject({ statusCode: 503, code: "OCR_RUNTIME_UNAVAILABLE" });
    expect(err.message).toContain(reason);
    expect(err.details).toBeTruthy();
  });

  it("gives each reason its own hint", () => {
    const hints = reasons.map(
      ([reason, status]) => ocrRuntimeUnavailable("best", unavailable(status, reason)).details,
    );
    expect(new Set(hints).size).toBe(reasons.length);
  });

  it("gives a remote worker without a runtime its own hint (#6425)", () => {
    const err = ocrRuntimeUnavailable("balanced", {
      available: false,
      status: "missing",
      reason: "remote-runtime-missing",
      qualities: [],
      providers: [],
    });

    expect(err).toMatchObject({
      statusCode: 503,
      code: "OCR_RUNTIME_UNAVAILABLE",
      message: "OCR balanced runtime is unavailable (remote-runtime-missing)",
    });
    expect(err.details).toContain("AI_REMOTE_FALLBACK=none");
    expect(err.details).not.toBe(ocrRuntimeUnavailable("balanced", missingCapability).details);
  });

  it("reports a remote worker outage under the dispatcher's code, not as a pack fault (#6425)", () => {
    const err = ocrRuntimeUnavailable("best", {
      available: false,
      status: "missing",
      reason: "remote-unreachable",
      qualities: [],
      providers: [],
    });

    expect(err).toMatchObject({
      statusCode: 503,
      code: "ai-remote-unreachable",
      message: "Remote AI worker is unreachable, and Accurate OCR is not installed locally.",
    });
    expect(err.details).toMatch(/AI_REMOTE_URL/);
  });

  it("distinguishes a missing pack from an artifact mismatch in the message", () => {
    const missing = ocrRuntimeUnavailable("best", missingCapability);
    const artifact = ocrRuntimeUnavailable("best", artifactIncompatibleCapability);

    expect(missing.message).toContain("descriptor-missing");
    expect(artifact.message).toContain("artifact-incompatible");
    expect(missing.details).not.toBe(artifact.details);
  });

  it("names the missing tier when the runtime is healthy without it", () => {
    const err = ocrRuntimeUnavailable("best", readyCapability(["balanced"]));

    expect(err).toMatchObject({ statusCode: 503, code: "OCR_RUNTIME_UNAVAILABLE" });
    expect(err.message).toContain("quality-not-supported");
    expect(err.details).toMatch(/tier/i);
  });
});
