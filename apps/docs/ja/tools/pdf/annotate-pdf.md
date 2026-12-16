---
description: "PDF 上の任意の場所にテキストボックス、長方形、線を追加します。"
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 0f51ab5ebfb2
i18n_hash_version: 2
---

# Annotate PDF {#annotate-pdf}

PDF のページに新しいテキスト、長方形、線を追加します。アプリで **Add text and shapes** をクリックし、ツールを選んでページ上をドラッグします。項目を選択すると、テキスト、フォント、サイズ、色、塗りつぶし、線の太さを変更できます。

このツールは新しい内容の追加のみを行います。PDF にすでにあるテキストの編集には対応していません。既存のテキストを削除するには [Redact PDF](/ja/tools/pdf/redact-pdf) を使用してください。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

PDF ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Yes | - | 描画する 1〜200 件の項目。各項目は `kind` に `text`、`rect`、`line` のいずれかを持ち、さらに以下の配置フィールドを持ちます |

すべての項目は配置情報を持ち、[Sign PDF](/ja/tools/pdf/sign-pdf) と同じページに対する割合を使用します:

| Field | Type | Description |
|-------|------|-------------|
| page | integer | 0 始まりの PDF ページインデックス |
| x, y | number | 表示されたページ（ページの回転とクロップボックスを適用済み）に対する割合で表した左上隅 |
| w, h | number | ページに対する割合で表した幅と高さ |

テキスト項目 (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | 最大 2000 文字。ラテン文字、数字、一般的な句読点のみ |
| fontSize | number | `12` | ポイント単位のサイズ、4-144。ボックスからあふれるテキストは収まるまで縮小されます |
| font | string | `"helv"` | `helv` (サンセリフ)、`tiro` (セリフ)、または `cour` (等幅) |
| bold | boolean | `false` | 太字を使用します |
| color | string | `"#000000"` | 16 進数の色 |

長方形項目 (`kind: "rect"`): `color` (枠線、デフォルトは `#000000`)、`fill` (16 進数の色または `null`、デフォルトは `null`)、`strokeWidth` (ポイント、0-24、デフォルトは `2`)。

線項目 (`kind: "line"`): `color`、`strokeWidth` (ポイント、0.25-24、デフォルトは `2`)、`flip`。線はボックスの左上隅から右下隅へ引かれます。`flip: true` を指定すると左下から右上へ引かれます。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- 受け付ける入力形式: `.pdf`。
- これは結果を直接返す高速（同期）ツールです。
- 項目はページの内容に書き込まれるため、後から PDF ビューアで編集することはできません。
- テキストには標準の PDF フォントを使用するため、サーバーにインストールされているフォントには依存しません。ラテン文字の範囲外の文字は 400 で拒否されます。
- 回転したページやオフセットされたクロップボックスを持つページにも対応しています。配置はビューアが表示するページに対する割合です。
