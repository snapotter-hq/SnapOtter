---
description: "PDF のフォームフィールドに入力し、結果をフラット化します。"
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: ca3997b358cd
i18n_hash_version: 2
---

# PDF フォームに入力 {#fill-pdf-form}

PDF の AcroForm フィールドに値を入力し、既定ではページに焼き込むため、ダウンロードしたファイルは編集可能なフォームではなくなります。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

PDF ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| パラメーター | 型 | 必須 | 既定値 | 説明 |
|-----------|------|----------|---------|-------------|
| fields | object | いいえ | `{}` | フィールド名から値へのマップ。キーはフォームの AcroForm フィールド名で、それぞれ最大 500 文字、マップには最大 200 件のエントリを含められます。 |
| flatten | boolean | いいえ | `true` | 入力済みのウィジェットをページ内容に焼き込みます。フォームを編集可能なまま残すには `false` に設定します。 |

### フィールドの種類 {#field-values}

| フィールドの種類 | 値 |
|------------|-------|
| テキストと複数行テキスト | 文字列、最大 20,000 文字 |
| チェックボックス | ブール値（`true` でチェック） |
| ラジオグループ | 選択したオプション名を示す文字列（例: `"Yes"`） |
| コンボボックス | 選択したオプション名を示す文字列 |
| リストボックス | 文字列、または複数選択リスト用の文字列配列（最大 100 個、各最大 2,000 文字） |

名前は PDF 自体から取得します。複数のウィジェットで共有される名前はグループ全体を扱います。ラジオグループは、有効状態を指定したオプションを採用し、複数ページに繰り返されるフィールドは各ページで入力されます。文書が読み取り専用としてマークしたフィールドは変更されず、`readOnly` に一覧表示されます。文書に対応するウィジェットがない要求名は `unmatched` に一覧表示されます。署名フィールドには入力できないため、要求された署名名は無視され、不一致として報告されます。

Web アプリは PDF をアップロードすると同じ名前を読み取ります。すべてのフィールドを表示し、読み取り専用フィールドは無効のままにし、署名をスキップして、編集可能な値を `fields` として送信します。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- 受け付ける入力形式: `.pdf`。
- これは高速（同期）ツールで、結果を直接返します。
- `flatten` の既定値は `true` です。焼き込まれた値は静的テキストとして表示され、出力にインタラクティブなフィールドはありません。`flatten: false` の場合、値は PDF ビューアーで編集可能なままです。
- `filled` は要求で設定されたフィールド名の数を示します。`unmatched` と `readOnly` は書き込まれなかった要求名を一覧表示します。
- XFA フォームは別の形式であり、ここでは入力できません。要求は `XFA_FORM_UNSUPPORTED` で失敗します。
- 入力可能なフィールドがない PDF（テキストレイヤーのないスキャンを含む）は `NO_FORM_FIELDS` で失敗します。
- 入力には PyMuPDF が必要です。インストールされていない場合、要求は `ENGINE_UNAVAILABLE` (503) で失敗します。
