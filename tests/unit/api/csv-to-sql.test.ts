/**
 * CSV-to-SQL quote escaping and type inference. The SQL is meant to be run by
 * whoever downloads it, so a value that slips out of its literal is an
 * injection bug, not a formatting one.
 */
import { describe, expect, it } from "vitest";
import { type CsvToSqlOptions, csvToSql } from "../../../apps/api/src/lib/csv-to-sql.js";

const POSTGRES: CsvToSqlOptions = {
  tableName: "people",
  dialect: "postgres",
  createTable: true,
  rowsPerInsert: 100,
};

function convert(csv: string, overrides: Partial<CsvToSqlOptions> = {}): string {
  return csvToSql(csv, { ...POSTGRES, ...overrides });
}

describe("csvToSql", () => {
  it("emits CREATE TABLE plus INSERT with conservative types and NULL for empty cells", () => {
    const csv =
      "id,name,score,joined,active\n1,Ada,9.5,2024-01-02,true\n2,O'Brien,10,2024-02-03,false\n3,,,,\n";
    expect(convert(csv)).toBe(
      [
        'CREATE TABLE "people" (',
        '  "id" INTEGER,',
        '  "name" TEXT,',
        '  "score" NUMERIC,',
        '  "joined" DATE,',
        '  "active" TEXT',
        ");",
        "",
        'INSERT INTO "people" ("id", "name", "score", "joined", "active") VALUES',
        "  (1, 'Ada', 9.5, '2024-01-02', 'true'),",
        "  (2, 'O''Brien', 10, '2024-02-03', 'false'),",
        "  (3, NULL, NULL, NULL, NULL);",
        "",
      ].join("\n"),
    );
  });

  it("keeps leading zeros as text instead of turning a ZIP code into a number", () => {
    const sql = convert("zip,total\n007,10\n012,20\n");
    expect(sql).toContain('"zip" TEXT');
    expect(sql).toContain("'007'");
    expect(sql).toContain("'012'");
  });

  it("falls back to TEXT when any cell breaks the inferred shape", () => {
    const sql = convert("mixed,when\n1,2024-01-02\nn/a,2024-02-30\n");
    expect(sql).toContain('"mixed" TEXT');
    expect(sql).toContain('"when" TEXT');
    expect(sql).toContain("'1'");
    expect(sql).toContain("'n/a'");
  });

  it("uses BIGINT for integers past 32 bits and NUMERIC for integers past 64 bits", () => {
    const sql = convert("big,huge\n2147483648,123456789012345678901234567890\n");
    expect(sql).toContain('"big" BIGINT');
    expect(sql).toContain('"huge" NUMERIC');
    expect(sql).toContain("2147483648");
    expect(convert("huge\n123456789012345678901234567890\n", { dialect: "mysql" })).toContain(
      "`huge` DECIMAL(65,0)",
    );
  });

  it("infers ISO timestamps and leaves SQLite date columns as TEXT", () => {
    const sql = convert("seen\n2024-01-02T03:04:05.000Z\n");
    expect(sql).toContain('"seen" TIMESTAMP');
    expect(sql).toContain("'2024-01-02T03:04:05.000Z'");
    expect(convert("seen\n2024-01-02T03:04:05.000Z\n", { dialect: "sqlite" })).toContain(
      '"seen" TEXT',
    );
  });

  it("quotes identifiers for MySQL with backticks and escapes an embedded backtick", () => {
    const sql = convert("we`ird\n1\n", { dialect: "mysql", tableName: "tab`le" });
    expect(sql).toContain("CREATE TABLE `tab``le` (");
    expect(sql).toContain("`we``ird` INTEGER");
    expect(sql).toContain("INSERT INTO `tab``le` (`we``ird`) VALUES");
  });

  it("escapes backslashes and NUL bytes for MySQL string literals", () => {
    const sql = convert("note\nC:\\temp\nline\u0000end\n", { dialect: "mysql" });
    expect(sql).toContain(String.raw`'C:\\temp'`);
    expect(sql).toContain(String.raw`'line\0end'`);
  });

  it("refuses a NUL byte for PostgreSQL and SQLite, which cannot store it", () => {
    for (const dialect of ["postgres", "sqlite"] as const) {
      expect(() => convert("note\na\u0000b\n", { dialect })).toThrow(/NUL byte/);
    }
  });

  it("splits rows into batches and omits CREATE TABLE when asked", () => {
    const sql = convert("n\n1\n2\n3\n", { createTable: false, rowsPerInsert: 2 });
    expect(sql).not.toContain("CREATE TABLE");
    expect(sql.match(/INSERT INTO/g)).toHaveLength(2);
    expect(sql).toContain("  (1),\n  (2);");
    expect(sql).toContain("  (3);");
  });

  it("escapes a double quote in a PostgreSQL identifier", () => {
    expect(convert('a"b\n1\n', { tableName: 'peo"ple' })).toContain('"peo""ple"');
  });

  it("emits only CREATE TABLE for a header-only file", () => {
    expect(convert("name,age\n")).toBe(
      'CREATE TABLE "people" (\n  "name" TEXT,\n  "age" TEXT\n);\n',
    );
    expect(() => convert("name,age\n", { createTable: false })).toThrow(/no data rows/);
  });

  it("rejects a row with more cells than the header", () => {
    expect(() => convert("a,b\n1,2,3\n")).toThrow(/Too many fields/);
  });

  it("rejects duplicate headers and an empty table name", () => {
    expect(() => convert("a,a\n1,2\n")).toThrow(/duplicate column headers: a/);
    expect(() => convert("a\n1\n", { tableName: "  " })).toThrow(/table name/);
    expect(() => convert("a,\n1,2\n")).toThrow(/empty column header/);
  });
});
