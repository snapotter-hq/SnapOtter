---
description: "Convert CSV, TSV, or Excel data into SQL CREATE TABLE and INSERT statements."
---

# CSV / Excel to SQL {#csv-to-sql}

Convert a CSV, TSV, or Excel worksheet into SQL you can run directly. The output contains a `CREATE TABLE` statement (optional) and batched `INSERT` statements, quoted for PostgreSQL, MySQL, or SQLite.

## API endpoint {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

Takes multipart form data with one spreadsheet and an optional JSON `settings` string.

## Parameters {#parameters}

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | Table to create and insert into |
| `dialect` | string | `"postgres"` | `postgres`, `mysql`, or `sqlite` |
| `createTable` | boolean | `true` | Emit the `CREATE TABLE` statement |
| `rowsPerInsert` | integer | `100` | Rows in each `INSERT` (1-1000) |
| `sheet` | integer | `1` | Worksheet number for XLSX input |

## Example request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## Example output {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## Notes {#notes}

- Accepts `.csv`, `.tsv`, and `.xlsx`. For a workbook, `sheet` selects the worksheet.
- Identifiers are quoted with `"` for PostgreSQL and SQLite, or with backticks for MySQL. A quote inside a name is doubled.
- Single quotes in values are doubled. MySQL also escapes backslashes and writes a NUL byte as `\0`. PostgreSQL and SQLite cannot store NUL in text, so a file containing one is refused.
- Type inference stays conservative: `INTEGER` or `BIGINT` only when every value is an integer, `NUMERIC` for decimals, `DATE` or `TIMESTAMP` for ISO dates, and `TEXT` otherwise.
- Empty cells become `NULL`.
- Excel dates become ISO 8601 timestamps before inference.
- Duplicate column headers are rejected; rename them and try again.
