---
description: "予測可能で制御しやすい順序で、画像にボーダー、パディング、角丸、ドロップシャドウを追加します。"
i18n_source_hash: 31062a6764c3
i18n_provenance: human
i18n_output_hash: 6c11a198034f
i18n_hash_version: 2
---

# ボーダーとフレーム {#border-frame}

画像にボーダー、パディング、角丸、ドロップシャドウを追加します。このツールは次の順序でエフェクトを適用します: パディング、ボーダー、角の丸み、シャドウ。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/border`

## パラメーター {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| borderWidth | number | いいえ | 10 | ボーダーの太さ (ピクセル) (0 ～ 16383)。出力は出力ピクセル上限によっても制限されます。 |
| borderColor | string | いいえ | `"#000000"` | ボーダーの色 (16 進) (例: `#FF0000`) |
| padding | number | いいえ | 0 | 画像とボーダーの間の内側パディング (ピクセル) (0 ～ 200) |
| paddingColor | string | いいえ | `"#FFFFFF"` | パディングの塗りつぶし色 (16 進) |
| cornerRadius | number | いいえ | 0 | 角の丸み (ピクセル) (0 ～ 2000) |
| shadow | boolean | いいえ | `false` | ドロップシャドウを追加するかどうか |
| shadowBlur | number | いいえ | 15 | シャドウのぼかし半径 (1 ～ 200) |
| shadowOffsetX | number | いいえ | 0 | シャドウの水平オフセット (-50 ～ 50) |
| shadowOffsetY | number | いいえ | 5 | シャドウの垂直オフセット (-50 ～ 50) |
| shadowColor | string | いいえ | `"#000000"` | シャドウの色 (16 進) |
| shadowOpacity | number | いいえ | 40 | シャドウの不透明度 (パーセント) (0 ～ 100) |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/border \
  -F "file=@photo.jpg" \
  -F 'settings={"borderWidth":20,"borderColor":"#333333","cornerRadius":16,"shadow":true,"shadowBlur":25,"shadowOpacity":50}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.png",
  "originalSize": 456789,
  "processedSize": 523456
}
```

## 注意事項 {#notes}

- 標準の `createToolRoute` ファクトリを使用します。マルチパートアップロードで 1 つの画像ファイルを受け付けます。
- HEIC、RAW、PSD、SVG の入力形式をサポートします (自動的にデコードされます)。
- 処理順序: まずパディングが追加され、次にボーダーが周囲を囲み、その後角の丸みが適用され、最後にシャドウが合成されます。
- フルアルファを持たない形式で `cornerRadius` または `shadow` を有効にすると、静止画は PNG に、アニメーション入力はアニメーション WebP に変換され、8 ビットアルファとアニメーションフレームの両方が保持されます。すでにアルファをサポートする形式（PNG、WebP、AVIF、複数ページ TIFF）は元の形式を維持します。
- シャドウは形状を認識します。長方形のシャドウを作成するのではなく、角丸に沿います。
- `borderWidth` を 0 に設定し、`cornerRadius` と `shadow` のみを使用すると、フレームなしの角丸シャドウ効果が作成されます。
