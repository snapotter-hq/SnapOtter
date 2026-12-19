---
description: "写真からページの端を検出し、遠近感を補正して、ページを平らなスキャンとして保存します。"
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: 913323018c64
i18n_hash_version: 2
---

# 書類をスキャン {#document-scanner}

スマートフォンで撮影したページの写真を、平らなスキャンに変換します。このツールはページの端を検出し、遠近によるゆがみを取り除いて、ページをまっすぐな長方形として返します。ページの四隅を自分で指定することもできます。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

画像ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| corners | array | いいえ | - | ページの四隅。各隅はオブジェクト `{ "x": number, "y": number }` で、値は 0 から 100 までのフレームに対するパーセンテージです。`corners` を指定しない場合、ツールがページの端を検出します |
| mode | string | いいえ | `"color"` | 出力の色: `color`、`grayscale`、または `black-white` |
| maxDimension | integer | いいえ | `2400` | スキャンの長辺のピクセル数（400-6000）。これより小さいページはサイズを維持します |

### モード {#modes}

| モード | 結果 |
|------|--------|
| `color` | 写真の色をそのまま保持します |
| `grayscale` | ページをグレースケールに変換します |
| `black-white` | 各ピクセルを黒または白に変換します。しきい値はページから計算されるため、灰色や黄色の背景でも文字がはっきり残ります |

## リクエスト例 {#example-request}

ページの端を自動で検出する場合:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

ページの四隅をフレームに対するパーセンテージで自分で指定する場合:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` と `height` は、スキャンのピクセル単位の寸法です。
- ツールがページの端を検出した場合、`detected` は `true` になります。ページの端を検出できなかった場合や、`corners` を指定した場合は `false` になります。
- `corners` はツールが使用した四隅で、左上、右上、右下、左下の順に並びます。値はパーセンテージではなく、0 から 1 までのフレームに対する比率です。これを `corners` の設定として再利用するには、各値に 100 を掛けてください。

## 補足 {#notes}

- 自動検出は、ページが明るさの異なる無地の背景の上にあるときに最もうまく機能します。たとえば、暗い色のテーブルに置いた白いページなどです。
- ページの端を検出できなかった場合、ツールはフレーム全体を使用します。リクエストは失敗せず、`detected` は `false` になります。より良い結果を得るには、`corners` を自分で指定してください。
- 四隅はどの順序で指定してもかまいません。ツールが左上、右上、右下、左下の順に並べ替えます。
- 四隅はそれぞれ異なる点で、凸形状を構成する必要があります。各辺はフレームの 2% 以上、形状の面積はフレームの 2% 以上である必要があります。条件を満たさない場合、リクエストは `400` エラーで失敗します。
- 出力サイズは写真内のページの端から決まります。ツールは長辺が `maxDimension` 以下になるまでスキャンを縮小します。スキャンを拡大することはありません。
- スキャンのピクセル数が [`MAX_RESIZE_OUTPUT_PIXELS`](/ja/guide/configuration#env-max-resize-output-pixels) を超える場合、リクエストは `400` エラーで失敗します。
- EXIF の向き情報は検出の前に適用されるため、隅の値は正しい向きに直した写真を基準にします。
- 透明な領域は白になります。出力形式は入力形式と同じです。
