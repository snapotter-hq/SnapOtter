import { describe, expect, it } from "vitest";
import { normalizeAnalyticsErrorCode } from "../../../apps/api/src/lib/analytics-error-code.js";

describe("normalizeAnalyticsErrorCode", () => {
  it("lowercases engine and storage codes so tool_used and pipeline_executed agree", () => {
    expect(normalizeAnalyticsErrorCode("ENGINE_UNAVAILABLE")).toBe("engine_unavailable");
    expect(normalizeAnalyticsErrorCode("NO_TEXT_LAYER")).toBe("no_text_layer");
    expect(normalizeAnalyticsErrorCode("FILE_TOO_LARGE")).toBe("file_too_large");
    expect(normalizeAnalyticsErrorCode("28P01")).toBe("28p01");
    expect(normalizeAnalyticsErrorCode("workspace-cap")).toBe("workspace-cap");
  });

  it("keeps already-normalized codes and falls back to other for free text", () => {
    expect(normalizeAnalyticsErrorCode("processing")).toBe("processing");
    expect(normalizeAnalyticsErrorCode("INPUT_MISSING")).toBe("input_missing");
    expect(normalizeAnalyticsErrorCode(null)).toBe("other");
    expect(normalizeAnalyticsErrorCode("")).toBe("other");
    expect(normalizeAnalyticsErrorCode("/Users/alice/secret")).toBe("other");
    expect(normalizeAnalyticsErrorCode("two words")).toBe("other");
    expect(normalizeAnalyticsErrorCode("a".repeat(65))).toBe("other");
  });
});
