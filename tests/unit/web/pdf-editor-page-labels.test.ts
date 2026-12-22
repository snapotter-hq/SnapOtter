import { type DocumentOps, emptyEditDocument, type PageRef } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  addAttachment,
  attachmentRows,
  removeAttachment,
  uniqueAttachmentName,
} from "../../../apps/web/src/lib/pdf-editor/attachments.js";
import {
  currentLabelRules,
  formatPageNumber,
  normalizeRules,
  previewPageLabels,
  rulesToOps,
} from "../../../apps/web/src/lib/pdf-editor/page-labels.js";

function pages(n: number): PageRef[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    kind: "source" as const,
    source: "base",
    index: i,
    rotate: 0 as const,
    cropBox: null,
  }));
}

describe("formatPageNumber", () => {
  it("formats roman numerals", () => {
    expect([1, 4, 9, 14, 40, 90, 400, 1994].map((n) => formatPageNumber("r", n))).toEqual([
      "i",
      "iv",
      "ix",
      "xiv",
      "xl",
      "xc",
      "cd",
      "mcmxciv",
    ]);
    expect(formatPageNumber("R", 3)).toBe("III");
  });

  it("uses the PDF letter scheme: a..z, aa..zz, aaa", () => {
    expect([1, 26, 27, 52, 53].map((n) => formatPageNumber("a", n))).toEqual([
      "a",
      "z",
      "aa",
      "zz",
      "aaa",
    ]);
    expect(formatPageNumber("A", 28)).toBe("BB");
  });

  it("gives no number for a prefix-only range", () => {
    expect(formatPageNumber("", 5)).toBe("");
  });
});

describe("previewPageLabels", () => {
  it("numbers roman front matter then decimal", () => {
    const labels = previewPageLabels(
      [
        { startIndex: 2, style: "D", prefix: "", firstNumber: 1 },
        { startIndex: 0, style: "r", prefix: "", firstNumber: 1 },
      ],
      4,
    );
    expect(labels).toEqual(["i", "ii", "1", "2"]);
  });

  it("applies prefix and a first number, and prefix-only ranges", () => {
    expect(
      previewPageLabels(
        [
          { startIndex: 0, style: "D", prefix: "A-", firstNumber: 5 },
          { startIndex: 2, style: "", prefix: "Cover", firstNumber: 1 },
        ],
        3,
      ),
    ).toEqual(["A-5", "A-6", "Cover"]);
  });

  it("shows plain positions before any range, and keeps the last of two ranges on one page", () => {
    expect(previewPageLabels([], 2)).toEqual(["1", "2"]);
    expect(
      normalizeRules([
        { startIndex: 1, style: "r", prefix: "", firstNumber: 1 },
        { startIndex: 1, style: "D", prefix: "", firstNumber: 1 },
      ]),
    ).toHaveLength(1);
  });
});

describe("label rules and ops", () => {
  it("maps ranges to page ids and back", () => {
    const list = pages(4);
    const ops = rulesToOps(
      [
        { startIndex: 2, style: "D", prefix: "", firstNumber: 1 },
        { startIndex: 0, style: "r", prefix: "", firstNumber: 1 },
        { startIndex: 9, style: "D", prefix: "", firstNumber: 1 },
      ],
      list,
    );
    expect(ops.map((o) => o.startPageId)).toEqual(["p0", "p2"]);
    const doc = emptyEditDocument(list);
    doc.document.pageLabels = ops;
    expect(currentLabelRules(doc.document, list, undefined).map((r) => r.startIndex)).toEqual([
      0, 2,
    ]);
  });

  it("reads the PDF's own ranges through the base page index, after a reorder", () => {
    const list = [pages(3)[2], pages(3)[0], pages(3)[1]];
    const rules = currentLabelRules(emptyEditDocument(list).document, list, [
      { startPage: 0, style: "r", prefix: "", firstNumber: 1 },
      { startPage: 7, style: "D", prefix: "", firstNumber: 1 },
      { startPage: 1, style: "weird", prefix: "x", firstNumber: 0 },
    ]);
    expect(rules).toEqual([
      { startIndex: 1, style: "r", prefix: "", firstNumber: 1 },
      { startIndex: 2, style: "D", prefix: "x", firstNumber: 1 },
    ]);
  });
});

describe("attachments", () => {
  const original = [
    { name: "a.txt", filename: "a.txt", size: 3, description: "" },
    { name: "b.txt", filename: "b.txt", size: 4, description: "" },
  ];
  const none: DocumentOps["attachments"] = { add: [], remove: [] };

  it("lists the originals minus removed ones, then additions", () => {
    const rows = attachmentRows(
      original,
      { add: [{ assetId: "x", name: "c.txt", description: "" }], remove: ["a.txt"] },
      () => 9,
    );
    expect(rows.map((r) => `${r.origin}:${r.name}:${r.size}`)).toEqual([
      "original:b.txt:4",
      "added:c.txt:9",
    ]);
  });

  it("an addition with an existing name replaces it in the list", () => {
    const rows = attachmentRows(
      original,
      { add: [{ assetId: "x", name: "a.txt", description: "" }], remove: [] },
      () => 1,
    );
    expect(rows.filter((r) => r.name === "a.txt")).toHaveLength(1);
    expect(rows.find((r) => r.name === "a.txt")?.origin).toBe("added");
  });

  it("removes an original by name and an addition by dropping it", () => {
    const withAdd = addAttachment(none, { assetId: "x", name: "c.txt", description: "" });
    expect(withAdd?.add).toHaveLength(1);
    expect(
      removeAttachment(withAdd as DocumentOps["attachments"], { name: "c.txt" }, original),
    ).toEqual(none);
    expect(removeAttachment(none, { name: "a.txt" }, original)).toEqual({
      add: [],
      remove: ["a.txt"],
    });
  });

  it("picks a free name", () => {
    expect(uniqueAttachmentName("a.txt", new Set(["a.txt"]))).toBe("a (2).txt");
    expect(uniqueAttachmentName("a.txt", new Set())).toBe("a.txt");
  });
});
