---
description: "将 CSV、TSV 或 Excel 数据转换为 SQL 的 CREATE TABLE 和 INSERT 语句。"
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 1eef2f9dbc63
i18n_hash_version: 2
---

# CSV / Excel 转 SQL {#csv-to-sql}

将 CSV、TSV 或 Excel 工作表转换为可直接运行的 SQL。输出包含 CREATE TABLE 语句（可选）和分批的 INSERT 语句，并按 PostgreSQL、MySQL 或 SQLite 加引号。

## API 端点 {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

接收包含一个电子表格和可选 JSON settings 字符串的 multipart 表单数据。

## 参数 {#parameters}

| 参数 | 类型 | 默认值 | 说明 |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | 要创建并写入的表 |
| `dialect` | string | `"postgres"` | postgres、mysql 或 sqlite |
| `createTable` | boolean | `true` | 输出 CREATE TABLE 语句 |
| `rowsPerInsert` | integer | `100` | 每条 INSERT 的行数（1-1000） |
| `sheet` | integer | `1` | XLSX 输入的工作表编号 |

## 示例请求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## 示例输出 {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## 说明 {#notes}

- 支持 .csv、.tsv 和 .xlsx。对于工作簿，sheet 选择工作表。
- PostgreSQL 和 SQLite 使用 " 为标识符加引号，MySQL 使用反引号。名称中的引号会加倍。
- 值中的单引号会加倍。MySQL 还会转义反斜杠并将 NUL 字节写为 \0。PostgreSQL 和 SQLite 无法在文本中存储 NUL，因此包含 NUL 的文件会被拒绝。
- 类型推断保持保守：仅当所有值都是整数时使用 INTEGER 或 BIGINT，小数使用 NUMERIC，ISO 日期使用 DATE 或 TIMESTAMP，其他情况使用 TEXT。
- 空单元格变为 NULL，Excel 日期在推断前转换为 ISO 8601 时间戳，重复的列标题会被拒绝。
