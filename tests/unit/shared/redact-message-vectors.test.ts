import { readFileSync } from "node:fs";
import path from "node:path";
import { redactMessage } from "@snapotter/shared";
import { describe, expect, it } from "vitest";

// The shared vectors also run in packages/ai/python/test_sidecar_errors.py.
// Node is the reference, so this test pins its output; the Python port is
// checked against the same expectations.
const root = path.resolve(import.meta.dirname, "../../..");
const vectors = JSON.parse(
  readFileSync(path.join(root, "tests/fixtures/redact/redact-message-vectors.json"), "utf8"),
) as Array<{ input: string; expected: string }>;

describe("redactMessage shared vectors", () => {
  it("has enough cases to mean something", () => {
    expect(vectors.length).toBeGreaterThanOrEqual(60);
  });

  it.each(vectors.map((v) => [v.input, v.expected] as const))("redacts %j", (input, expected) => {
    expect(redactMessage(input)).toBe(expected);
  });
});
