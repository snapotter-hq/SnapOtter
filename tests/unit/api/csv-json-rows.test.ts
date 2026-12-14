/**
 * JSON-to-CSV accepts the shapes APIs actually return (#1159).
 *
 * A top-level array of objects always worked. A single-key wrapper such as
 * {"data": [...]} unwraps to its array, and a flat object of scalars becomes a
 * two-column key/value table. Anything else is still refused, and the message
 * names the shapes that are accepted.
 */
import { describe, expect, it } from "vitest";
import {
  csvToJsonText,
  inferCsvValue,
  jsonToRows,
  rowsToCsv,
} from "../../../apps/api/src/routes/tools/csv-json.js";

describe("inferCsvValue", () => {
  it("infers integers, floats, booleans, and null", () => {
    expect(inferCsvValue("36")).toBe(36);
    expect(inferCsvValue("-7")).toBe(-7);
    expect(inferCsvValue("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
    expect(inferCsvValue("3.14")).toBe(3.14);
    expect(inferCsvValue("-0.5")).toBe(-0.5);
    expect(inferCsvValue("true")).toBe(true);
    expect(inferCsvValue("false")).toBe(false);
    expect(inferCsvValue("")).toBeNull();
  });

  it("keeps leading-zero strings and unsafe integers as strings", () => {
    expect(inferCsvValue("007")).toBe("007");
    expect(inferCsvValue("00")).toBe("00");
    expect(inferCsvValue("01.5")).toBe("01.5");
    expect(inferCsvValue("9007199254740992")).toBe("9007199254740992");
    expect(inferCsvValue("9007199254740993")).toBe("9007199254740993");
  });

  it("leaves identifiers, partial numbers, and non-strings alone", () => {
    expect(inferCsvValue("v1")).toBe("v1");
    expect(inferCsvValue("36px")).toBe("36px");
    expect(inferCsvValue("1,000")).toBe("1,000");
    expect(inferCsvValue("1e3")).toBe("1e3");
    expect(inferCsvValue("1.5e3")).toBe("1.5e3");
    expect(inferCsvValue("TRUE")).toBe("TRUE");
    expect(inferCsvValue("null")).toBe("null");
    expect(inferCsvValue("NaN")).toBe("NaN");
    expect(inferCsvValue(undefined)).toBeUndefined();
  });
});

describe("csvToJsonText", () => {
  const csv = "name,age,active,code,big,note\nAda,36,true,007,9007199254740993,\n";

  it("leaves every cell a string unless typed is on", () => {
    expect(JSON.parse(csvToJsonText(csv, { pretty: false, typed: false }))).toEqual([
      {
        name: "Ada",
        age: "36",
        active: "true",
        code: "007",
        big: "9007199254740993",
        note: "",
      },
    ]);
  });

  it("infers types when typed is on, keeping codes and unsafe integers as text", () => {
    expect(JSON.parse(csvToJsonText(csv, { pretty: false, typed: true }))).toEqual([
      {
        name: "Ada",
        age: 36,
        active: true,
        code: "007",
        big: "9007199254740993",
        note: null,
      },
    ]);
  });

  it("applies the same inference to TSV input", () => {
    expect(
      JSON.parse(csvToJsonText("id\tcount\tok\n1\t42\ttrue\n", { pretty: false, typed: true })),
    ).toEqual([{ id: 1, count: 42, ok: true }]);
  });
});

describe("jsonToRows", () => {
  it("passes a top-level array of objects through", () => {
    expect(jsonToRows([{ id: 1 }, { id: 2 }])).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it("unwraps a single-key object holding an array of objects", () => {
    expect(jsonToRows({ users: [{ id: 1, name: "a" }] })).toEqual([{ id: 1, name: "a" }]);
    expect(jsonToRows({ data: [{ id: 1 }] })).toEqual([{ id: 1 }]);
  });

  it("turns a flat object of scalars into key/value rows", () => {
    expect(jsonToRows({ a: 1, b: "x", c: null, d: true })).toEqual([
      { key: "a", value: 1 },
      { key: "b", value: "x" },
      { key: "c", value: null },
      { key: "d", value: true },
    ]);
  });

  it("does not unwrap when there are several top-level keys", () => {
    expect(() => jsonToRows({ users: [{ id: 1 }], meta: { total: 1 } })).toThrow(
      /array of objects/,
    );
    expect(() => jsonToRows({ users: [{ id: 1 }], total: 1 })).toThrow(/array of objects/);
  });

  it("rejects arrays with non-object elements", () => {
    expect(() => jsonToRows([{ id: 1 }, "note"])).toThrow(/must be objects/);
    expect(() => jsonToRows({ data: [{ id: 1 }, "note"] })).toThrow(/must be objects/);
  });

  it("rejects primitives and a single-key array of scalars", () => {
    expect(() => jsonToRows(5)).toThrow(/array of objects/);
    expect(() => jsonToRows(null)).toThrow(/array of objects/);
    expect(() => jsonToRows({ ids: [1, 2] })).toThrow(/must be objects/);
  });

  it("rejects empty row sets with a clear message instead of crashing in Papa", () => {
    expect(() => jsonToRows([])).toThrow(/no rows/);
    expect(() => jsonToRows({ data: [] })).toThrow(/no rows/);
  });

  it("rejects nested objects that are not a single array wrapper", () => {
    expect(() => jsonToRows({ a: { b: 1 } })).toThrow(/array of objects/);
  });
});

describe("rowsToCsv", () => {
  it("neutralises string cells that start a formula and keeps real numbers (#5914)", () => {
    const csv = rowsToCsv([{ a: "=1+1", b: -3, c: "@SUM(A1)" }]);
    expect(csv).toBe(`a,b,c\r\n"'=1+1",-3,"'@SUM(A1)"`);
  });

  it("writes the union of columns and stringifies nested values", () => {
    const csv = rowsToCsv([
      { a: 1, n: { x: 1 } },
      { a: 2, b: "late" },
    ]);
    expect(csv).toBe('a,n,b\r\n1,"{""x"":1}",\r\n2,,late');
  });

  it("keeps a __proto__ column instead of dropping it (#2062)", () => {
    // JSON.parse makes __proto__ an own property; a plain {} would swallow the assignment.
    const rows = jsonToRows(JSON.parse('[{"__proto__": {"a": 1}, "x": 1}]'));
    expect(rowsToCsv(rows)).toBe('__proto__,x\r\n"{""a"":1}",1');
  });

  it("keeps a primitive __proto__ value too", () => {
    const rows = jsonToRows(JSON.parse('[{"__proto__": 5, "x": 1}]'));
    expect(rowsToCsv(rows)).toBe("__proto__,x\r\n5,1");
  });

  it("leaves cells empty for prototype-named keys that a row lacks", () => {
    // Rows must not inherit from Object.prototype: a row missing `constructor`
    // would otherwise write the inherited function's source into the cell.
    const rows = jsonToRows(JSON.parse('[{"__proto__": 5}, {"x": 1}]'));
    expect(rowsToCsv(rows)).toBe("__proto__,x\r\n5,\r\n,1");
    expect(rowsToCsv([{ constructor: 1 }, { x: 2 }])).toBe("constructor,x\r\n1,\r\n,2");
  });

  it("refuses rows with no fields", () => {
    expect(() => rowsToCsv([{}])).toThrow(/no fields/);
  });
});
