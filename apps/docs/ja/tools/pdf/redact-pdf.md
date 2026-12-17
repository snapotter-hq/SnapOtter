---
description: "PDF からテキストや、自分で描いた任意の領域を完全に削除します（検証済みの真の墨消し）。"
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: ac0228bcc4f1
i18n_hash_version: 2
---

# Redact PDF {#redact-pdf}

検証済みの真の墨消しを使って、指定したテキスト、またはページ上でマークした任意の領域を PDF から完全に削除します。墨消しされた内容は黒い四角で覆われるだけでなく、ファイルから完全に削除されます。

アプリで **Draw areas** をクリックしてページを開き、削除したいもの（テキスト、画像、スキャンした内容、署名）の上にボックスをドラッグします。ボックスをドラッグすると移動でき、角をドラッグするとサイズを変更できます。マークした領域は一度に 1 つのファイルに適用されます。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

PDF ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | `terms` または `areas` のいずれか | `[]` | 墨消しするテキスト文字列（最大 50 個、各最大 200 文字） |
| areas | object[] | `terms` または `areas` のいずれか | `[]` | 墨消しする領域（最大 200 個）。各領域は `{page, x, y, w, h}` です。`page` は 0 始まりで、`x`、`y`、`w`、`h` は表示されたページに対する割合です（左上が原点で、ページの回転とクロップボックスを適用） |
| fill | string | No | `"black"` | 残るボックスの色: `black` または `white` |
| caseSensitive | boolean | No | `false` | マッチングで大文字・小文字を区別するかどうか |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

位置を指定して領域を黒塗りします（ここではページ 1 の上部付近のボックス）。

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- 受け付ける入力形式: `.pdf`。
- これは結果を直接返す高速（同期）ツールです。
- これは真の墨消しを実行します。マッチしたテキストは視覚的に隠されるだけでなく、PDF コンテンツストリームから削除されます。
- レスポンスの `found` フィールドは墨消しされた語句の出現箇所の数を示し、`areas` は適用された領域の数を示します。
- 領域の下にあるテキストと画像の内容は削除されます。領域内のテキストはページから削除され、そこにある画像のピクセルは消去されます。結果は再度開いて検査され、領域内に抽出可能なテキストが残っている場合はリクエストが失敗します。
- 1 回のリクエストで最大 50 個の語句と 200 個の領域を墨消しできます。リクエストにはどちらか一方が少なくとも必要です。
