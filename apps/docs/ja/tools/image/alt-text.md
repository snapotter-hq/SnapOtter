---
description: "ローカルの BLIP モデルで画像の alt テキストを 1 文で生成します。"
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 8b8d1cb1119d
i18n_hash_version: 2
---

# AI代替テキスト {#ai-alt-text}

`alt` 属性に貼り付けられる 1 文で画像を説明します。説明はローカルの Salesforce BLIP モデルでサーバー上で生成されるため、画像がネットワークの外に出ることはありません。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

画像 1 枚と任意の `settings` JSON 文字列を含む multipart フォームデータを受け付けます。

## パラメータ {#parameters}

| 設定 | 値 | 既定値 | 効果 |
|------|-----|--------|------|
| `length` | `short`、`medium`、`detailed` | `short` | 説明を約 80、140、220 文字に制限します。 |
| `style` | `neutral`、`descriptive` | `neutral` | ニュートラルは簡潔な説明、描写はより豊かな情景を求めます。 |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## 返されるもの {#what-you-get-back}

結果は説明文を格納したプレーンテキストの `.txt` ファイルです。ジョブ結果には `caption`、`length`、`style`、`truncated` フィールドも含まれます。

## 注意 {#notes}

- 説明はモデルが生成します。公開前に必ず確認し、必要なら編集してください。
- `blip-image-captioning` フィーチャーバンドルが必要です。ない場合、ルートは `409 FEATURE_NOT_INSTALLED` を返します。
- 最初のリクエストはモデルを読み込むため、時間がかかることがあります。
- アニメーション画像は最初のフレームから説明します。
