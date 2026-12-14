import { describe, expect, it } from "vitest";
import { parseCsvWithHeader } from "../../../apps/api/src/lib/csv-parse.js";
import { unparseCsv } from "../../../apps/api/src/lib/csv-write.js";

function roundTrip(cells: string[]): string[] {
  const parsed = parseCsvWithHeader(unparseCsv([["h"], ...cells.map((c) => [c])]));
  return parsed.data.map((row) => String(row.h));
}

describe("unparseCsv", () => {
  it.each([
    "=1+1",
    '=HYPERLINK("http://evil.test","x")',
    "+cmd|' /C calc'!A0",
    "-2+3",
    "@SUM(A1:A2)",
    "\t=1+1",
    "\r=1+1",
    "=cmd|' /C calc'!A0",
  ])("prefixes a quote to %j so the viewer keeps it as text", (cell) => {
    expect(roundTrip([cell])[0]).toBe(`'${cell}`);
  });

  it.each(["-3", "+5", "-1.5e3", "-.5", "12", "-5%", "3.", "hello", "a=b", " =1"])(
    "leaves %j untouched",
    (cell) => {
      expect(roundTrip([cell])[0]).toBe(cell);
    },
  );

  it("does not re-escape a cell it already escaped", () => {
    expect(roundTrip(["'=1+1"])[0]).toBe("'=1+1");
  });

  it("neutralises header cells and honours other unparse options", () => {
    const csv = unparseCsv([{ "=a": "x", b: "-7" }], { columns: ["=a", "b"], newline: "\n" });
    expect(csv).toBe(`"'=a",b\nx,-7`);
  });

  it("leaves typed numbers alone", () => {
    expect(unparseCsv([[-3, 4]])).toBe("-3,4");
  });
});
