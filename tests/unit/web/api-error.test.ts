/**
 * A non-2xx answer rejects with an ApiError carrying the status, code and
 * body, so a screen can pick translated copy from them (#1445). `message`
 * stays the server's text for callers that haven't moved over.
 */

import { en } from "@snapotter/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiErrorMessage,
  apiPost,
  failedAnswerMessage,
  parseApiError,
  translatedCodeMessage,
} from "@/lib/api";
import { format } from "@/lib/format";

afterEach(() => {
  vi.unstubAllGlobals();
});

function answer(status: number, body: string, contentType = "application/json") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status, headers: { "content-type": contentType } })),
  );
}

describe("ApiError (#1445)", () => {
  it("carries the status, code and body of a JSON error", async () => {
    answer(409, JSON.stringify({ error: "Team name already exists", code: "CONFLICT" }));

    const err = await apiPost("/v1/teams", { name: "x" }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({
      message: en.errors.generic,
      status: 409,
      code: "CONFLICT",
      body: { error: "Team name already exists", code: "CONFLICT" },
    });
  });

  it("still rejects with the status when the body isn't JSON", async () => {
    answer(502, "<html>Bad Gateway</html>", "text/html");

    const err = await apiPost("/v1/teams").catch((e: unknown) => e);

    expect(err).toMatchObject({
      message: en.errors.generic,
      status: 502,
      code: undefined,
      body: {},
    });
  });
});

describe("apiErrorMessage (#1445)", () => {
  const err = (status: number, code?: string) => new ApiError("English", status, code, {});

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("picks the screen's message for the code", () => {
    expect(apiErrorMessage(en, err(409, "CONFLICT"), { CONFLICT: "taken" }, "fallback")).toBe(
      "taken",
    );
  });

  it("answers the refusals any request can meet", () => {
    expect(apiErrorMessage(en, err(401, "AUTH_REQUIRED"), {}, "fallback")).toBe(
      en.errors.sessionEnded,
    );
    expect(apiErrorMessage(en, err(403, "FORBIDDEN"), {}, "fallback")).toBe(en.errors.forbidden);
    expect(apiErrorMessage(en, err(403, "IP_NOT_ALLOWED"), {}, "fallback")).toBe(
      en.auth.ipNotAllowed,
    );
    expect(apiErrorMessage(en, err(429), {}, "fallback")).toBe(en.errors.tooManyRequests);
  });

  it("lets a screen word those refusals its own way", () => {
    expect(apiErrorMessage(en, err(403, "FORBIDDEN"), { FORBIDDEN: "mine" }, "fallback")).toBe(
      "mine",
    );
  });

  it.each([
    ["an unmapped code", err(409, "NOT_MAPPED_ANYWHERE")],
    ["no code", err(500)],
    ["a plain Error", new Error("plain")],
  ])("falls back for %s and logs the reason", (_case, error) => {
    expect(apiErrorMessage(en, error, {}, "fallback")).toBe("fallback");
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), error);
  });

  it("logs nothing when it has a message", () => {
    apiErrorMessage(en, err(409, "CONFLICT"), { CONFLICT: "taken" }, "fallback");
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe("remote AI worker failures (#6441)", () => {
  const NOT_INSTALLED = {
    error: "Feature not installed",
    code: "FEATURE_NOT_INSTALLED",
    feature: "ocr",
    featureName: "OCR",
    estimatedSize: "215-241 MiB",
    compatibilityReason: "remote-unreachable",
    guidance:
      "The remote AI worker is unreachable and Accurate OCR is not installed on this server. Check the worker and AI_REMOTE_URL, then run it again.",
  };

  it("keeps compatibilityReason on a FEATURE_NOT_INSTALLED answer", () => {
    expect(parseApiError(NOT_INSTALLED, 409)).toEqual({
      type: "feature_not_installed",
      feature: "ocr",
      featureName: "OCR",
      estimatedSize: "215-241 MiB",
      compatibilityReason: "remote-unreachable",
    });
    expect(parseApiError({ ...NOT_INSTALLED, compatibilityReason: 42 }, 409)).toMatchObject({
      compatibilityReason: "",
    });
    expect(parseApiError({ ...NOT_INSTALLED, compatibilityReason: undefined }, 409)).toMatchObject({
      compatibilityReason: "",
    });
  });

  it("names the worker outage instead of the install prompt for remote-unreachable", () => {
    const message = failedAnswerMessage(en, NOT_INSTALLED, 409, "fallback", "OCR");
    expect(message).toBe(en.errors.codes["ai-remote-unreachable"]);
    expect(message).not.toContain("Install");
  });

  it("names the worker's missing runtime for remote-runtime-missing", () => {
    const message = failedAnswerMessage(
      en,
      { ...NOT_INSTALLED, compatibilityReason: "remote-runtime-missing" },
      409,
      "fallback",
    );
    expect(message).toBe(
      format(en.errors.aiWorkerRuntimeMissing, { feature: en.featureBundles.ocr.name }),
    );
  });

  it("names the worker's missing runtime for remote-bundle-missing (#6482)", () => {
    const message = failedAnswerMessage(
      en,
      { ...NOT_INSTALLED, compatibilityReason: "remote-bundle-missing" },
      409,
      "fallback",
    );
    expect(message).toBe(
      format(en.errors.remoteWorkerBundleMissing, {
        feature: en.settings.aiFeatures.importOcr,
      }),
    );
  });

  it("keeps the install prompt when no remote reason is present", () => {
    const { compatibilityReason: _gone, ...plain } = NOT_INSTALLED;
    expect(failedAnswerMessage(en, plain, 409, "fallback")).toBe(
      format(en.errors.featureNotInstalled, { feature: en.featureBundles.ocr.name }),
    );
  });

  it("maps ai-remote-unreachable for every AI tool and points OCR_RUNTIME_UNAVAILABLE at the worker too", () => {
    const unreachable = translatedCodeMessage(en, "ai-remote-unreachable", 503);
    expect(unreachable).toBe(en.errors.codes["ai-remote-unreachable"]);
    expect(unreachable).not.toMatch(/OCR/);
    expect(translatedCodeMessage(en, "OCR_RUNTIME_UNAVAILABLE", 503)).toBe(
      en.errors.codes.OCR_RUNTIME_UNAVAILABLE,
    );
    expect(en.errors.codes.OCR_RUNTIME_UNAVAILABLE).toMatch(/AI worker/);
  });
});
