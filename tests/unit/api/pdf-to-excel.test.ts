/**
 * PDF to Excel (#1067). Table detection needs PyMuPDF and runs on the fleet,
 * but everything that turns the finder's rows into sheets is pure: naming,
 * CSV quoting, and clipping to Excel's cell limit.
 */

import { describe, expect, it } from "vitest";
import {
  nameSheets,
  rowsToCsv,
  settingsSchema,
} from "../../../apps/api/src/routes/tools/pdf-to-excel.js";

describe("pdf-to-excel settings", () => {
  it("defaults to detected tables, xlsx, and every page", () => {
    expect(settingsSchema.parse({})).toEqual({ mode: "tables", output: "xlsx", pages: "" });
  });

  it("accepts the text mode and csv output", () => {
    expect(settingsSchema.parse({ mode: "text", output: "csv", pages: "1-3, 5" })).toEqual({
      mode: "text",
      output: "csv",
      pages: "1-3, 5",
    });
  });

  it("rejects an unknown mode or output", () => {
    expect(settingsSchema.safeParse({ mode: "images" }).success).toBe(false);
    expect(settingsSchema.safeParse({ output: "ods" }).success).toBe(false);
  });

  it("rejects a page spec with anything but digits, r, z, commas and dashes", () => {
    expect(settingsSchema.safeParse({ pages: "1-3;5" }).success).toBe(false);
    expect(settingsSchema.safeParse({ pages: "1-z" }).success).toBe(true);
  });
});

describe("nameSheets", () => {
  it("numbers tables within their page and names text sheets after the page", () => {
    const rows = [["a"]];
    const tables = nameSheets(
      [
        { page: 1, rows },
        { page: 1, rows },
        { page: 4, rows },
      ],
      "tables",
    );
    expect(tables.map((sheet) => sheet.name)).toEqual([
      "Page 1 Table 1",
      "Page 1 Table 2",
      "Page 4 Table 1",
    ]);
    expect(tables.map((sheet) => sheet.file)).toEqual([
      "page-1-table-1.csv",
      "page-1-table-2.csv",
      "page-4-table-1.csv",
    ]);

    const text = nameSheets(
      [
        { page: 2, rows },
        { page: 3, rows },
      ],
      "text",
    );
    expect(text.map((sheet) => sheet.name)).toEqual(["Page 2", "Page 3"]);
    expect(text.map((sheet) => sheet.file)).toEqual(["page-2.csv", "page-3.csv"]);
  });

  it("strips the characters Excel forbids in a sheet name", () => {
    const [sheet] = nameSheets([{ page: 1, rows: [["a"]] }], "tables");
    expect(sheet.name).not.toMatch(/[[\]:*?/\\]/);
  });

  it("clips a cell at Excel's 32,767 character limit", () => {
    const long = "x".repeat(40_000);
    const [sheet] = nameSheets([{ page: 1, rows: [[long, "short"]] }], "tables");
    expect(sheet.rows[0][0]).toHaveLength(32_767);
    expect(sheet.rows[0][1]).toBe("short");
  });

  it("turns a null cell into an empty one", () => {
    const [sheet] = nameSheets(
      [{ page: 1, rows: [[null as unknown as string, "kept"]] }],
      "tables",
    );
    expect(sheet.rows[0]).toEqual(["", "kept"]);
  });
});

describe("rowsToCsv", () => {
  it("quotes commas, quotes and newlines so columns cannot shift", () => {
    const csv = rowsToCsv([
      ["account", "amount"],
      ["Wilson, Ada", "1,250.00"],
      ['He said "no"', "2"],
    ]);
    expect(csv.split("\n")).toEqual([
      "account,amount",
      '"Wilson, Ada","1,250.00"',
      '"He said ""no""",2',
    ]);
  });

  it("keeps a formula-looking cell as text and leaves negative numbers usable (#5914)", () => {
    const csv = rowsToCsv([
      ["note", "amount"],
      ['=HYPERLINK("http://evil.test","x")', "-3"],
    ]);
    expect(csv.split("\n")).toEqual([
      "note,amount",
      `"'=HYPERLINK(""http://evil.test"",""x"")",-3`,
    ]);
  });
});
