---
description: "Word、OpenDocument、RTF、プレーンテキストの各形式間で変換します。"
i18n_source_hash: 89771292569d
i18n_provenance: human
i18n_output_hash: 2826c28b6daa
---

# 文書変換 {#convert-document}

LibreOffice を使用して、ドキュメントを Word（DOCX）、OpenDocument（ODT）、RTF、プレーンテキストの各形式間で変換します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/files/convert-document`

Word／ODT／RTF／TXT ファイルと JSON `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメーター {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| format | string | はい | - | 出力形式: `docx`、`odt`、`rtf`、`txt` |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/convert-document \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx" \
  -F 'settings={"format": "odt"}'
```

## レスポンス例 {#example-response}

`202 Accepted` を返します。`/api/v1/jobs/{jobId}/progress` の SSE で進捗を追跡します。

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## 注意事項 {#notes}

- 受け付ける入力形式: `.docx`、`.doc`、`.odt`、`.rtf`、`.txt`。
- 変換はサーバー上でヘッドレスで動作する LibreOffice によって処理されます。
- 複雑な書式（マクロ、埋め込みオブジェクト）は形式間の変換で保持されないことがあります。
- 出力形式は入力形式と異なる必要があります。
