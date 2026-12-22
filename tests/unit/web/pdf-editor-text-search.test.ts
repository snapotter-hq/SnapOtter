import { describe, expect, it } from "vitest";
import { isWordChar, matchRanges, replaceMatches } from "@/lib/pdf-editor/text-search";

const any = { caseSensitive: false, wholeWord: false };
const word = { caseSensitive: false, wholeWord: true };

describe("matchRanges", () => {
  it("finds every literal match ignoring case", () => {
    expect(matchRanges("Invoice and invoice", "INVOICE", any)).toEqual([
      [0, 7],
      [12, 19],
    ]);
  });

  it("respects case when asked", () => {
    expect(matchRanges("Invoice and invoice", "Invoice", { ...any, caseSensitive: true })).toEqual([
      [0, 7],
    ]);
  });

  it("skips matches inside longer words for whole words", () => {
    expect(matchRanges("Invoices for Invoice", "Invoice", word)).toEqual([[13, 20]]);
    expect(matchRanges("Invoices for Invoice", "Invoice", any)).toHaveLength(2);
    expect(matchRanges("Invoice_2", "Invoice", word)).toEqual([]);
    expect(matchRanges("(Invoice).", "Invoice", word)).toEqual([[1, 8]]);
  });

  it("treats CJK characters as word boundaries, like the server", () => {
    expect(isWordChar("中")).toBe(false);
    expect(isWordChar("가")).toBe(false);
    expect(isWordChar("a")).toBe(true);
    expect(isWordChar("́")).toBe(true);
    expect(matchRanges("合计金额", "金额", word)).toEqual([[2, 4]]);
    expect(matchRanges("中abc文", "abc", word)).toEqual([[1, 4]]);
    expect(matchRanges("xabc文", "abc", word)).toEqual([]);
  });

  it("matches whitespace runs as one space and maps back to the original text", () => {
    expect(matchRanges("Total:   100", "total: 100", any)).toEqual([[0, 12]]);
  });

  it("folds sharp s and Turkish i the way the server does", () => {
    expect(matchRanges("STRASSE", "straße", any)).toEqual([[0, 7]]);
    expect(matchRanges("İstanbul", "istanbul", any)).toEqual([[0, 8]]);
  });

  it("returns nothing for an empty query", () => {
    expect(matchRanges("abc", "   ", any)).toEqual([]);
  });
});

describe("replaceMatches", () => {
  it("replaces each match and counts them", () => {
    expect(replaceMatches("Invoice, Invoices", "Invoice", "Receipt", word)).toEqual({
      text: "Receipt, Invoices",
      count: 1,
    });
  });
});
