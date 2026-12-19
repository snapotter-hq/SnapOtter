/**
 * Text-box detection (#779): the OCR paths surface where text sits, not just
 * what it says. These cover the two parsers; the engines run in integration.
 */

import { describe, expect, it } from "vitest";
import {
  parseRuntimeLineBoxes,
  parseTesseractWordBoxes,
} from "../../../packages/ai/src/text-boxes";

const HEADER =
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";

describe("parseTesseractWordBoxes", () => {
  it("returns one box per word with its confidence", () => {
    const tsv = [
      HEADER,
      "1\t1\t0\t0\t0\t0\t0\t0\t400\t200\t-1\t",
      "4\t1\t1\t1\t1\t0\t10\t20\t100\t30\t-1\t",
      "5\t1\t1\t1\t1\t1\t10\t20\t60\t30\t91.5\tSAMPLE",
      "5\t1\t1\t1\t1\t2\t80\t22\t30\t28\t42\tshop",
    ].join("\n");
    expect(parseTesseractWordBoxes(tsv)).toEqual([
      { left: 10, top: 20, width: 60, height: 30, confidence: 91.5 },
      { left: 80, top: 22, width: 30, height: 28, confidence: 42 },
    ]);
  });

  it("drops empty words, negative confidence and zero-area boxes", () => {
    const tsv = [
      HEADER,
      "5\t1\t1\t1\t1\t1\t10\t20\t60\t30\t90\t   ",
      "5\t1\t1\t1\t1\t2\t10\t20\t60\t30\t-1\tghost",
      "5\t1\t1\t1\t1\t3\t10\t20\t0\t30\t90\tflat",
    ].join("\n");
    expect(parseTesseractWordBoxes(tsv)).toEqual([]);
  });

  it("keeps words whose text contains tabs", () => {
    const tsv = [HEADER, "5\t1\t1\t1\t1\t1\t1\t2\t3\t4\t77\ta\tb"].join("\n");
    expect(parseTesseractWordBoxes(tsv)).toHaveLength(1);
  });

  it("rejects output that is not Tesseract TSV", () => {
    expect(() => parseTesseractWordBoxes("hello")).toThrow(/malformed/);
  });
});

describe("parseRuntimeLineBoxes", () => {
  it("turns each polygon into its bounding box", () => {
    const lines = [
      {
        text: "WATERMARK",
        polygon: [
          [10.4, 20],
          [110.6, 22],
          [110, 52.2],
          [10, 50],
        ],
      },
    ];
    expect(parseRuntimeLineBoxes(lines)).toEqual([
      { left: 10, top: 20, width: 101, height: 33, confidence: 100 },
    ]);
  });

  it("skips malformed lines instead of throwing", () => {
    expect(parseRuntimeLineBoxes([{ text: "x", polygon: "nope" }, null, { text: "y" }])).toEqual(
      [],
    );
    expect(parseRuntimeLineBoxes(undefined)).toEqual([]);
  });
});

describe("parseRuntimeLineBoxes coordinate frame", () => {
  // ocr_runtime.py reports polygons in the pixels of the image it was handed
  // (tile offsets and rotation already undone), so no scaling is applied. A
  // change that starts scaling here must change the runtime's contract first.
  it("passes polygons through unscaled", () => {
    const lines = [
      {
        text: "SAMPLE",
        polygon: [
          [100, 40],
          [300, 40],
          [300, 90],
          [100, 90],
        ],
      },
    ];
    expect(parseRuntimeLineBoxes(lines)).toEqual([
      { left: 100, top: 40, width: 200, height: 50, confidence: 100 },
    ]);
  });

  it("keeps a polygon from a tile past the first at its full-image position", () => {
    // A 3000 px wide image is tiled; the runtime has already added the tile's
    // 1500 px offset, so the box sits at 1700, not 200.
    const lines = [
      {
        text: "SAMPLE",
        polygon: [
          [1700.4, 10],
          [1900.2, 10],
          [1900.2, 60],
          [1700.4, 60],
        ],
      },
    ];
    expect(parseRuntimeLineBoxes(lines)).toEqual([
      { left: 1700, top: 10, width: 201, height: 50, confidence: 100 },
    ]);
  });
});
