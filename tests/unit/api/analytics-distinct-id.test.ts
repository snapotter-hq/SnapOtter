import { describe, expect, it } from "vitest";
import { analyticsDistinctId } from "../../../apps/api/src/lib/analytics-distinct-id.js";

function req(headers: Record<string, string | string[] | undefined>) {
  return { headers } as Parameters<typeof analyticsDistinctId>[0];
}

describe("analyticsDistinctId", () => {
  it("accepts UUIDs and short identifier-shaped values", () => {
    expect(
      analyticsDistinctId(req({ "x-posthog-distinct-id": "3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41" })),
    ).toBe("3f1c7a52-9a4e-4b8e-8f1d-2c6b9e0a7d41");
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "browser-abc" }))).toBe(
      "browser-abc",
    );
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "user:1.2_name" }))).toBe(
      "user:1.2_name",
    );
  });

  it("drops missing, repeated, oversized, and unsafe header values", () => {
    expect(analyticsDistinctId(req({}))).toBeUndefined();
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": ["a", "b"] }))).toBeUndefined();
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "" }))).toBeUndefined();
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "   " }))).toBeUndefined();
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "a".repeat(129) }))).toBeUndefined();
    expect(
      analyticsDistinctId(req({ "x-posthog-distinct-id": "user@example.com /path" })),
    ).toBeUndefined();
    expect(analyticsDistinctId(req({ "x-posthog-distinct-id": "line\nbreak" }))).toBeUndefined();
  });
});
