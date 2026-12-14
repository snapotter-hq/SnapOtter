---
description: "PDF の表を Excel ブックまたは CSV ファイルに抽出します。"
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: 58644b624643
i18n_hash_version: 2
---

# PDF から Excel {#pdf-to-excel}

PDF の表をスプレッドシートに取り出します。既定では、検出した表がそれぞれ `.xlsx` ブック内の独立したシートになり、元のページ名が付きます (例: `Page 3 Table 1`)。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

PDF ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメーター {#parameters}

| パラメーター | 型 | 既定値 | 説明 |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` は検出した表のみを抽出します。`text` はページごとに 1 シート、テキスト行ごとに 1 行を書き出します。 |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` は表またはページごとに 1 シートを持つ 1 つのブックを返します。`csv` はシートが 1 つなら 1 つの `.csv` を、それ以外はシートごとに 1 ファイルを含む `.zip` を返します。 |
| `pages` | string | すべてのページ | 読み込むページ。他のページ系ツールと同じ書式です: `1-3, 5, 8-10`。`z` は最後のページです。 |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## 注意 {#notes}

- 受け付ける入力形式: `.pdf`。
- 長時間実行されるツールです。1 ファイルで `202` と `jobId` を返し、進捗は `/api/v1/jobs/{jobId}/progress` から流れます。
- 表の検出は、PDF がセルの周囲に描く線を読み取ります。空白だけで区切られた表は、セルが結合されたり分割されたりして返るか、まったく返らないことがあります。そうしたページでは `text` モードが正直な代替手段です。OCR はこのツールの対象外なので、スキャンしたページは先に [PDF OCR](./ocr-pdf) を通してください。
- セルはテキストとして書き出されるため、先頭のゼロや長い口座番号も残ります。ファイルを開いた後、Excel が数値に見えるセルの変換を提案することがあります。
- `csv` 出力では、`=`、`+`、`-`、`@` で始まるセルの先頭にアポストロフィが付きます。ExcelやLibreOfficeは、これを数式として実行せず、テキストとして表示します。`-3` のような通常の数値はそのままです。`xlsx` 出力は、すべてのセルをもともとテキストとして保存します。
- シートになるのは、テキストレイヤーと検出した表があるページだけです。すべてのページがスキャンの場合、リクエストは OCR を促す `NO_TEXT_LAYER` の 422 で失敗します。ページにテキストはあるが罫線付きの表がない場合は、`text` モードを示す 422 で失敗します。混在した文書でスキップされたページは `scannedPages` フィールドで数えられます。
- レスポンスの `sheets`、`tables`、`pages` フィールドは、抽出できた量を示します。
