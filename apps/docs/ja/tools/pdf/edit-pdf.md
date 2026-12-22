---
description: "ブラウザーまたは API で PDF を編集します。テキストの変更、注釈、フォーム入力、署名、墨消し、ページの並べ替えができます。"
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 5bc1dd37f75d
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

フル機能の PDF エディターです。Web アプリでは `/pdf-editor` で開き、既存テキストの編集、テキストや画像の追加、注釈とコメント、フォームの入力と作成、視覚的署名と証明書署名、墨消し、ページ管理、しおり、メタデータ、ヘッダー、フッター、ベイツ番号、透かし、書き出しオプション、2 つの PDF の比較に対応しています。すべての機能、キーボードショートカット、制限については [PDF Editor ガイド](/ja/guide/pdf-editor) を参照してください。

保存のたびに、サーバーが編集ドキュメントから PDF を組み立てるため、ダウンロードされる PDF がブラウザーで作られることはありません。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

マルチパートのフォームデータを受け付けます。これはカスタムルートで、編集内容は標準の `settings` フィールドではなく、`ops` JSON フィールドで送信します。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| ops | JSON string or file part | Yes | - | 編集ドキュメント（バージョン 1）。1 MB を超える場合はファイルパートとして送信します |
| sessionId | string | `sessionId` または `file` のいずれか | - | `POST /api/v1/tools/pdf/edit-pdf/session` で作成したエディターセッション |
| file | file | `sessionId` または `file` のいずれか | - | セッションを使わない 1 回限りの編集用の PDF。画像、PDF、証明書の追加が必要な編集にはセッションが必要です |
| password | string | No | - | 暗号化された `file` のオープンパスワード |
| clientJobId | string | No | - | SSE による進捗追跡用の任意の ID |
| fileId | string | No | - | 編集結果の保存先となる、任意のファイルライブラリ ID |
| saveMode | string | No | - | `new` または `overwrite`。`fileId` と併用します |

セッションルート、編集ドキュメントのスキーマ全体、例は [REST API リファレンス](/ja/api/rest#pdf-editor) にあります。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

同期の待機時間内に完了できない保存は、`202` と `jobId`、`progressUrl` を返します。`/api/v1/jobs/<jobId>/progress` に接続し、完了時の結果から同じフィールドを読み取ってください。

## Notes {#notes}

- 受け付ける入力形式: `.pdf`。
- `warnings` には、フォントの代替や、編集によって無効になる既存のデジタル署名など、保存で正確には実行できなかった内容が一覧されます。各項目には `code`、対象の `objectId`、メッセージがあります。
- 上限（ページ数、オブジェクト数、編集ドキュメントのサイズ、追加ファイル、開いているセッション）は、[設定](/ja/guide/configuration#processing-limits) の `PDF_EDITOR_*` 変数で決まります。
