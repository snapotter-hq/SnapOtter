import { describe, expect, it } from "vitest";
import {
  SKIPS_SHARP_METADATA,
  SUPPORTED_INPUT_FORMATS,
} from "../../../apps/api/src/lib/file-validation.js";
import { CLI_DECODED_FORMATS, needsCliDecode } from "../../../apps/api/src/lib/format-decoders.js";

/**
 * Two format lists that once shared the name CLI_DECODED_FORMATS: the formats
 * that need an external CLI decoder, and the formats whose metadata the upload
 * validator must not read with Sharp. They are meant to differ by exactly
 * `heif` (#1169). HEIC/HEIF goes through decodeHeic() before needsCliDecode()
 * is ever consulted, so it stays out of the decoder set; the prebuilt Sharp
 * cannot read HEVC bitstreams, so the validator's metadata probe skips it.
 *
 * If this fails, one list gained or lost a format and the other did not.
 * Decide whether that gap is intended, then update the silent one and this
 * pin together.
 */
describe("CLI-decoded and Sharp-metadata-skip format sets", () => {
  it("differ by exactly heif", () => {
    const decoderOnly = [...CLI_DECODED_FORMATS]
      .filter((format) => !SKIPS_SHARP_METADATA.has(format))
      .sort();
    const validationOnly = [...SKIPS_SHARP_METADATA]
      .filter((format) => !CLI_DECODED_FORMATS.has(format))
      .sort();

    expect(decoderOnly).toEqual([]);
    expect(validationOnly).toEqual(["heif"]);
  });

  it("keeps heif out of the CLI decoder set and in the metadata-skip set", () => {
    expect(needsCliDecode("heif")).toBe(false);
    expect(SKIPS_SHARP_METADATA.has("heif")).toBe(true);
  });

  it("only lists formats the validator accepts", () => {
    for (const format of [...CLI_DECODED_FORMATS, ...SKIPS_SHARP_METADATA]) {
      expect(SUPPORTED_INPUT_FORMATS.has(format)).toBe(true);
    }
  });
});
