import { InputValidationError } from "../modality/contract.js";
import { csvParseFailure, parseCsvWithHeader } from "./csv-parse.js";

export type SqlDialect = "postgres" | "mysql" | "sqlite";

export interface CsvToSqlOptions {
  tableName: string;
  dialect: SqlDialect;
  createTable: boolean;
  rowsPerInsert: number;
}

type ColumnType = "INTEGER" | "BIGINT" | "BIGNUM" | "NUMERIC" | "DATE" | "TIMESTAMP" | "TEXT";

const INTEGER_PATTERN = /^-?(?:0|[1-9]\d*)$/;
const NUMBER_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;

const INT32_MIN = -2_147_483_648n;
const INT32_MAX = 2_147_483_647n;
const INT64_MIN = -9_223_372_036_854_775_808n;
const INT64_MAX = 9_223_372_036_854_775_807n;

function isDateOnly(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isTimestamp(value: string): boolean {
  return DATETIME_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

function columnType(values: string[]): ColumnType {
  if (values.length === 0) return "TEXT";

  if (values.every((value) => INTEGER_PATTERN.test(value))) {
    const numbers = values.map((value) => BigInt(value));
    if (numbers.every((n) => n >= INT32_MIN && n <= INT32_MAX)) return "INTEGER";
    if (numbers.every((n) => n >= INT64_MIN && n <= INT64_MAX)) return "BIGINT";
    return "BIGNUM";
  }
  if (values.every((value) => NUMBER_PATTERN.test(value))) return "NUMERIC";
  if (values.every(isDateOnly)) return "DATE";
  if (values.every(isTimestamp)) return "TIMESTAMP";
  return "TEXT";
}

function sqlType(type: ColumnType, dialect: SqlDialect): string {
  switch (type) {
    case "INTEGER":
      return "INTEGER";
    case "BIGINT":
      return dialect === "sqlite" ? "INTEGER" : "BIGINT";
    case "BIGNUM":
      return dialect === "mysql" ? "DECIMAL(65,0)" : "NUMERIC";
    case "NUMERIC":
      return dialect === "mysql" ? "DECIMAL(65,30)" : "NUMERIC";
    case "DATE":
      return dialect === "sqlite" ? "TEXT" : "DATE";
    case "TIMESTAMP":
      return dialect === "sqlite" ? "TEXT" : dialect === "mysql" ? "DATETIME" : "TIMESTAMP";
    default:
      return "TEXT";
  }
}

function quoteIdentifier(name: string, dialect: SqlDialect): string {
  if (name.includes("\0")) {
    throw new InputValidationError("Column and table names cannot contain NUL bytes");
  }
  return dialect === "mysql"
    ? `\`${name.replaceAll("`", "``")}\``
    : `"${name.replaceAll('"', '""')}"`;
}

/**
 * MySQL treats a backslash as an escape character inside a string literal, so a
 * literal backslash has to be doubled and a NUL byte written as \0. PostgreSQL
 * and SQLite take the bytes literally, but neither can store a NUL in text, so
 * the caller rejects one before it reaches this function.
 */
function quoteString(value: string, dialect: SqlDialect): string {
  let escaped = value;
  if (dialect === "mysql") {
    escaped = escaped.replaceAll("\\", "\\\\").replaceAll("\0", "\\0");
  }
  return `'${escaped.replaceAll("'", "''")}'`;
}

function renderValue(value: string | null, type: ColumnType, dialect: SqlDialect): string {
  if (value === null) return "NULL";
  if (type === "INTEGER" || type === "BIGINT" || type === "BIGNUM" || type === "NUMERIC") {
    return value;
  }
  return quoteString(value, dialect);
}

/**
 * Turn a parsed CSV table into CREATE TABLE and batched INSERT statements.
 *
 * Type inference stays conservative: a column is numeric or a date only when
 * every non-empty cell matches that shape, so one stray value keeps it TEXT
 * instead of producing a statement the database rejects. Empty cells become
 * NULL. Values are emitted verbatim for numeric columns and quoted otherwise.
 */
export function csvTableToSql(
  columns: string[],
  rows: Array<Record<string, unknown>>,
  options: CsvToSqlOptions,
): string {
  if (columns.length === 0) {
    throw new InputValidationError("The file has no columns to convert");
  }
  if (columns.some((column) => column.trim() === "")) {
    throw new InputValidationError("The file has an empty column header; name every column");
  }
  const table = options.tableName.trim();
  if (table === "") {
    throw new InputValidationError("Enter a table name for the generated SQL");
  }

  if (options.dialect !== "mysql") {
    for (const row of rows) {
      for (const column of columns) {
        const value = row[column];
        if (typeof value === "string" && value.includes("\0")) {
          throw new InputValidationError(
            "The file contains a NUL byte, which PostgreSQL and SQLite text columns cannot store",
          );
        }
      }
    }
  }

  const cells = rows.map((row, rowIndex) =>
    columns.map((column) => {
      const value = row[column];
      if (Array.isArray(value)) {
        throw new InputValidationError(`Row ${rowIndex + 2} has more cells than the header row`);
      }
      return typeof value === "string" && value !== "" ? value : null;
    }),
  );

  const types = columns.map((_column, columnIndex) =>
    columnType(
      cells.map((row) => row[columnIndex]).filter((value): value is string => value !== null),
    ),
  );

  const tableName = quoteIdentifier(table, options.dialect);
  const columnList = columns.map((column) => quoteIdentifier(column, options.dialect)).join(", ");
  const statements: string[] = [];

  if (options.createTable) {
    const definitions = columns.map(
      (column, index) =>
        `  ${quoteIdentifier(column, options.dialect)} ${sqlType(types[index], options.dialect)}`,
    );
    statements.push(`CREATE TABLE ${tableName} (\n${definitions.join(",\n")}\n);`);
  }

  for (let start = 0; start < cells.length; start += options.rowsPerInsert) {
    const batch = cells.slice(start, start + options.rowsPerInsert);
    const values = batch
      .map(
        (row) =>
          `  (${row.map((value, index) => renderValue(value, types[index], options.dialect)).join(", ")})`,
      )
      .join(",\n");
    statements.push(`INSERT INTO ${tableName} (${columnList}) VALUES\n${values};`);
  }

  if (statements.length === 0) {
    throw new InputValidationError("The file has no data rows to convert to INSERT statements");
  }

  return `${statements.join("\n\n")}\n`;
}

/** Parse CSV/TSV text with a header row and convert it to SQL. */
export function csvToSql(text: string, options: CsvToSqlOptions): string {
  const parsed = parseCsvWithHeader(text);
  const parseFailure = csvParseFailure(parsed);
  if (parseFailure) {
    throw new InputValidationError(`CSV parse failed: ${parseFailure}`);
  }
  return csvTableToSql(parsed.meta.fields ?? [], parsed.data, options);
}
