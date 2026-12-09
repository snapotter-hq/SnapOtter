---
description: "將 CSV、TSV 或 Excel 資料轉換為 SQL 的 CREATE TABLE 與 INSERT 語句。"
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 61260e9cc2d0
i18n_hash_version: 2
---

# CSV / Excel 轉 SQL {#csv-to-sql}

將 CSV、TSV 或 Excel 工作表轉換為可直接執行的 SQL。輸出包含 CREATE TABLE 語句（選用）與分批的 INSERT 語句，並依 PostgreSQL、MySQL 或 SQLite 加上引號。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

接收包含一個試算表和選用 JSON settings 字串的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 預設值 | 說明 |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | 要建立並寫入的資料表 |
| `dialect` | string | `"postgres"` | postgres、mysql 或 sqlite |
| `createTable` | boolean | `true` | 輸出 CREATE TABLE 語句 |
| `rowsPerInsert` | integer | `100` | 每個 INSERT 的列數（1-1000） |
| `sheet` | integer | `1` | XLSX 輸入的工作表編號 |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## 範例輸出 {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## 備註 {#notes}

- 支援 .csv、.tsv 和 .xlsx。若是活頁簿，sheet 會選擇工作表。
- PostgreSQL 和 SQLite 使用 " 為識別字加引號，MySQL 使用反引號。名稱中的引號會加倍。
- 值中的單引號會加倍。MySQL 也會跳脫反斜線並將 NUL 位元組寫成 \0。PostgreSQL 和 SQLite 無法在文字中儲存 NUL，因此含 NUL 的檔案會被拒絕。
- 型別推斷保持保守：只有當所有值都是整數時使用 INTEGER 或 BIGINT，小數使用 NUMERIC，ISO 日期使用 DATE 或 TIMESTAMP，其他情況使用 TEXT。
- 空白儲存格會變成 NULL，Excel 日期會在推斷前轉為 ISO 8601 時間戳，重複的欄標題會被拒絕。
