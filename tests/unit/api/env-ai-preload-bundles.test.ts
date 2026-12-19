import { afterEach, describe, expect, it } from "vitest";
import { loadEnv, parsePreloadBundleIds } from "../../../apps/api/src/lib/env.js";
import { FEATURE_BUNDLES } from "../../../packages/shared/src/features.js";

const originalEnv = { ...process.env };

function restoreEnv(): void {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, originalEnv);
}

/** loadEnv with AI_PRELOAD_BUNDLES explicitly removed unless overridden. */
function envWith(overrides: Record<string, string>): Record<string, string | undefined> {
  const raw: Record<string, string | undefined> = { ...originalEnv };
  delete raw.AI_PRELOAD_BUNDLES;
  return { ...raw, ...overrides };
}

afterEach(restoreEnv);

describe("parsePreloadBundleIds", () => {
  it("treats an empty or blank value as disabled", () => {
    expect(parsePreloadBundleIds("")).toEqual([]);
    expect(parsePreloadBundleIds("   ")).toEqual([]);
  });

  it('expands "all" to every bundle, in registry order', () => {
    expect(parsePreloadBundleIds("all")).toEqual(Object.keys(FEATURE_BUNDLES));
    expect(parsePreloadBundleIds("ALL")).toEqual(Object.keys(FEATURE_BUNDLES));
    expect(parsePreloadBundleIds(" all ")).toEqual(Object.keys(FEATURE_BUNDLES));
  });

  it("trims a comma-separated list and drops duplicates", () => {
    expect(parsePreloadBundleIds(" ocr , transcription ")).toEqual(["ocr", "transcription"]);
    expect(parsePreloadBundleIds("ocr,ocr,transcription,ocr")).toEqual(["ocr", "transcription"]);
  });

  it("rejects an unknown id instead of installing nothing", () => {
    expect(() => parsePreloadBundleIds("ocrl")).toThrow(/unknown bundle id/);
    expect(() => parsePreloadBundleIds("ocrl")).toThrow(/ocrl/);
    // The message lists the valid ids so a typo is fixable from the log alone.
    expect(() => parsePreloadBundleIds("ocrl")).toThrow(/background-removal/);
  });

  it("rejects an empty entry in the list", () => {
    expect(() => parsePreloadBundleIds("ocr,")).toThrow(/unknown bundle id/);
    expect(() => parsePreloadBundleIds(",")).toThrow(/unknown bundle id/);
  });
});

describe("AI_PRELOAD_BUNDLES env parsing", () => {
  it("defaults to disabled", () => {
    expect(loadEnv(envWith({})).AI_PRELOAD_BUNDLES).toEqual([]);
  });

  it("parses a bundle list", () => {
    const env = loadEnv(envWith({ AI_PRELOAD_BUNDLES: "ocr,transcription" }));
    expect(env.AI_PRELOAD_BUNDLES).toEqual(["ocr", "transcription"]);
  });

  it("parses all", () => {
    const env = loadEnv(envWith({ AI_PRELOAD_BUNDLES: "all" }));
    expect(env.AI_PRELOAD_BUNDLES).toEqual(Object.keys(FEATURE_BUNDLES));
  });

  it("fails the parse on a typo and names the variable", () => {
    expect(() => loadEnv(envWith({ AI_PRELOAD_BUNDLES: "background-removl" }))).toThrow(
      /AI_PRELOAD_BUNDLES/,
    );
  });
});
