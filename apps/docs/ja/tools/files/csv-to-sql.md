---
description: "CSV、TSV、Excel のデータを SQL の CREATE TABLE と INSERT 文に変換します。"
i18n_source_hash: 805ee81aab83
i18n_provenance: human
i18n_output_hash: 3b6f9b9ae338
i18n_hash_version: 2
---

# CSV / Excel → SQL {#csv-to-sql}

CSV、TSV、Excel のワークシートをそのまま実行できる SQL に変換します。出力には CREATE TABLE 文（任意）とバッチ化された INSERT 文が含まれ、PostgreSQL、MySQL、SQLite 向けに引用されます。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/files/csv-to-sql`

1 つのスプレッドシートと任意の JSON settings 文字列を含む multipart フォームデータを受け取ります。

## パラメーター {#parameters}

| パラメーター | 種類 | 既定値 | 説明 |
|-----------|------|---------|-------------|
| `tableName` | string | `"data"` | 作成してデータを挿入するテーブル |
| `dialect` | string | `"postgres"` | postgres、mysql、sqlite |
| `createTable` | boolean | `true` | CREATE TABLE 文を出力する |
| `rowsPerInsert` | integer | `100` | INSERT あたりの行数（1-1000） |
| `sheet` | integer | `1` | XLSX 入力のワークシート番号 |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/csv-to-sql \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@people.csv" \
  -F 'settings={"tableName":"people","dialect":"postgres"}'
```

## 出力例 {#example-output}

```sql
CREATE TABLE "people" (
  "id" INTEGER,
  "name" TEXT
);

INSERT INTO "people" ("id", "name") VALUES
  (1, 'Ada'),
  (2, 'O''Brien');
```

## 注意事項 {#notes}

- .csv、.tsv、.xlsx に対応します。ブックの場合は sheet でワークシートを選びます。
- 識別子は PostgreSQL と SQLite では " で、MySQL ではバッククォートで引用します。名前に含まれる引用符は二重にします。
- 値のシングルクォートは二重にします。MySQL はバックスラッシュもエスケープし、NUL バイトを \0 として書き出します。PostgreSQL と SQLite はテキストに NUL を保存できないため、含むファイルは拒否されます。
- 型推論は保守的です。すべての値が整数なら INTEGER または BIGINT、小数なら NUMERIC、ISO 日付なら DATE または TIMESTAMP、それ以外は TEXT になります。
- 空のセルは NULL になり、Excel の日付は推論前に ISO 8601 タイムスタンプへ変換され、重複した列見出しは拒否されます。
