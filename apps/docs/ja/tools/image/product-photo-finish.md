---
description: "スタジオ撮影の商品写真を被写体の周囲でトリミングし、画像ごとに露出を補正します。トリミングには AI の背景除去を使用します。"
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 562e26439023
i18n_hash_version: 2
---

# 商品写真の仕上げ {#product-photo-finish}

スタジオ撮影の商品写真から被写体を検出し、マージンを付けてトリミングし、画像ごとに露出を補正します。無地のスタジオ背景で撮影したものを想定しています。トリミングは背景ではなく被写体に沿うため、グラデーション背景、柔らかい影、フレーム端に触れる小道具があっても、Smart Crop の Auto Trim のように乱されることがありません。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**処理方式:** 非同期 (202 を返し、ステータスは SSE 経由で `/api/v1/jobs/{jobId}/progress` をポーリング)

**モデルバンドル:** `background-removal` (4-5 GB)、すべての画像で必須

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| file | file | はい | - | 画像ファイル (multipart) |
| margin | integer | いいえ | `6` | 被写体の周囲に残す余白。被写体サイズに対する割合で、両側に分けられます (0-50)。デフォルトでは片側 3% が残ります。Smart Crop のトリムモードのマージンと同じ意味です |
| liftStrength | number | いいえ | `1` | 露出補正にかける倍率 (0-2)。`0` は露出を変えず、`1` が調整済みの基準です |
| backdrop | string | いいえ | `"keep"` | `keep` は元の背景をトリミング結果に残します。`color` は被写体を `backgroundColor` に合成して平坦化します |
| backgroundColor | string | いいえ | `"#ffffff"` | `backdrop` が `color` のときに使う 6 桁の 16 進カラー |
| outputFormat | string | いいえ | `"png"` | `png`、`jpeg`、`webp`、`avif` |
| quality | integer | いいえ | `95` | `jpeg`、`webp`、`avif` の出力品質 (1-100)。PNG は常にロスレスです |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## レスポンス {#response}

### 初期レスポンス (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 最終結果 (SSE 経由) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## 仕組み {#how-it-works}

1. 背景除去によりフル解像度のマスクが得られます。アルファ値が 40 以上のすべてのピクセルを囲むボックスが被写体です。影のようにアルファ値の低いピクセルはその外側に残ります。
2. ボックスを `margin` だけ広げて元の写真から切り出すため、マージンは余白を足したキャンバスではなく実際の背景になります。
3. 縮小画像で、外縁の中央値と中心部の平均輝度を測定します。
4. フル解像度でガンマ補正を適用します: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`。暗い被写体ほど強く補正され、明るい磁器はほとんど変わりません。`liftStrength` は、ガンマが 1 からどれだけ動くかを調整します。
5. 外縁の中央値が 60 未満の背景は黒とみなし、明るくしません。ブラックポイントを背景レベルへ 4 分の 1 だけ、ただし 20 を超えない範囲で引き寄せ、わずかな灰色を残したまま黒を締めます。
6. `backdrop` を `color` にすると、被写体は選んだ色の上に平坦化されます。

## 注意事項 {#notes}

- **background-removal** 機能バンドルが必要です。インストールされていない場合は、コード `FEATURE_NOT_INSTALLED` とともに `409` を返します。
- 画像内に被写体が見つからない場合、ジョブは入力エラーで失敗します。
- アニメーション GIF・WebP・APNG と複数ページの TIFF は、このツールが 1 枚ずつ仕上げるため、`400` とコード `MULTI_FRAME_UNSUPPORTED` で拒否されます。先にファイルを個別の画像に分割してください。
- 16 ビットの PNG または TIFF は、出力形式が PNG で `backdrop` が `keep` のとき 16 ビットのまま保たれます。背景色を指定した場合や、JPEG・WebP・AVIF で出力する場合は 8 ビットになります。
- マージン、補正強度、背景、出力形式以外は画像ごとに自動で決まります。デフォルト値は手作業で編集した 1 組のスタジオ写真に合わせて調整したものなので、`liftStrength` はお好みで調整してください。
