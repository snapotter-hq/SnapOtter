---
description: "Word 文書を Markdown に変換します。画像は media フォルダーに残ります。"
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 82b672aebaaf
i18n_hash_version: 2
---

# Word を Markdown に変換 {#word-to-markdown}

Word 文書（DOCX）を、Wiki、ドキュメントサイト、Git リポジトリに置ける Markdown に変換します。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

`.docx` ファイルを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

このツールに設定できるパラメーターはありません。Word 文書をアップロードすると Markdown が返ります。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## 返ってくるもの {#what-you-get-back}

画像のない文書は `.md` ファイル 1 つで返ります。画像のある文書は `<name>.md` と `media/` フォルダーを含む `.zip` で返ります。Markdown 内の画像リンクは相対パスなので、フォルダーをファイルの隣に置いてください。

見出し、リスト、太字、斜体、リンク、コードブロック、表は Markdown として出力されます。変換はサーバー上の Pandoc で実行されます。

## Notes {#notes}

- 受け付ける入力形式: `.docx`。
- 壊れた、または読めない DOCX は、空のファイルを返す代わりに `400` とコード `DOCUMENT_UNREADABLE` で拒否されます。
- 逆方向は [Markdown を Word に変換](./markdown-to-docx) が `.md` ファイルを読み込みます。
- [PDF を Markdown に変換](../pdf/pdf-to-markdown) は PDF に対して同じ処理を行います。
