---
description: "Office ファイルからシートとブックの保護を解除するか、既知のパスワードでファイルを復号します。"
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 8302d8e1f8fc
i18n_hash_version: 2
---

# Office ファイルのロック解除 {#unlock-office}

Excel ファイルからシートとブックの保護を解除するか、パスワードがわかっている .xlsx、.docx、.pptx ファイルを復号します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Office ファイルと JSON フィールドを含む multipart フォームデータを受け付けます `settings`。

## パラメーター {#parameters}

| パラメーター | 型 | 必須 | 既定値 | 説明 |
|-----------|------|----------|---------|-------------|
| password | string | いいえ | - | 暗号化されたファイルを復号するパスワード（1〜256 文字） |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## 注意事項 {#notes}

- シートとブックの保護は暗号化ではありません。パスワードを空欄にすると、パスワードなしで解除できます。
- 開くためのパスワードで暗号化されたファイルは、そのパスワードを設定フィールドに入力します。
- 削除されるのは保護要素だけです。セルの値、数式、スタイル、リレーションシップはそのまま残ります。
- パスワードが間違っていると 400 エラーを返し、出力ファイルは作成されません。
- 旧形式の .xls、.doc、.ppt は別のバイナリ形式のため対応していません。
