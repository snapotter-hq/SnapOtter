/**
 * #4382: yaml-json and xml-to-csv each compared the input to a local 10 MiB
 * constant with a hard-coded message. The cap is MAX_CONVERSION_INPUT_SIZE_MB
 * now, 0 means unlimited, and the refusal names the configured limit.
 */

import { afterEach, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { assertConversionInputSize } from "../../../apps/api/src/lib/conversion-input.js";

const MB = 1024 * 1024;
const originalLimit = env.MAX_CONVERSION_INPUT_SIZE_MB;

afterEach(() => {
  env.MAX_CONVERSION_INPUT_SIZE_MB = originalLimit;
});

describe("MAX_CONVERSION_INPUT_SIZE_MB (#4382)", () => {
  it("defaults to 10 MB", () => {
    expect(originalLimit).toBe(10);
  });

  it("accepts input at the cap and refuses one byte over it, naming the limit", () => {
    expect(() => assertConversionInputSize(Buffer.alloc(10 * MB))).not.toThrow();
    expect(() => assertConversionInputSize(Buffer.alloc(10 * MB + 1))).toThrow(
      "File too large for conversion (10 MB limit; set MAX_CONVERSION_INPUT_SIZE_MB, 0 for unlimited)",
    );
  });

  it("honors a raised limit and reports the configured value", () => {
    env.MAX_CONVERSION_INPUT_SIZE_MB = 20;
    expect(() => assertConversionInputSize(Buffer.alloc(15 * MB))).not.toThrow();
    expect(() => assertConversionInputSize(Buffer.alloc(20 * MB + 1))).toThrow(
      /File too large for conversion \(20 MB limit/,
    );
  });

  it("treats 0 as unlimited", () => {
    env.MAX_CONVERSION_INPUT_SIZE_MB = 0;
    expect(() => assertConversionInputSize(Buffer.alloc(50 * MB))).not.toThrow();
  });
});
