---
description: "パースペクティブ変形でデザインをスマートフォン、ノートパソコン、ポスター、マグカップ、Tシャツのテンプレート、または独自のテンプレート画像に配置します。"
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 4cca77e060ca
i18n_hash_version: 2
---

# Mockup Generator {#mockup-generator}

デザインを製品テンプレートに配置します。デザインはパースペクティブ変換でテンプレートの画面または印刷領域に合わせて変形され、オプションのシャドウと背景とともに合成されます。組み込みテンプレートには、スマートフォン、タブレット、ノートパソコン、モニター、ポスター、マグカップ、Tシャツがあります。custom モードでは、独自のテンプレート画像と印刷領域の 4 つの角を指定します。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

画像ファイル 1 つ (デザイン) と JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。custom モードでは、画像ファイルを 2 つ送信します。最初にデザイン、次にテンプレート画像です。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| template | string | No | `"iphone"` | 組み込みテンプレート id、または `"custom"` |
| customCorners | array | No | 10% インセットの長方形 | `{x, y}` の点 4 つ。各 0-1 で、テンプレート画像に対する比率。左上から時計回り。custom モードのみ |
| fit | string | No | `"cover"` | デザインが印刷領域を埋める方法: `cover`、`contain`、または`stretch` |
| backgroundType | string | No | `"transparent"` | `transparent`、`solid`、`linear-gradient`、または`radial-gradient` |
| backgroundColor | string | No | `"#f3f4f6"` | 単色背景の 16 進カラー |
| gradientStops | array | No | 紫のグラデーション | `{color, position}` ストップ (2 つ以上、位置 0-100) |
| gradientAngle | number | No | `135` | 線形グラデーションの角度 (0-360) |
| padding | integer | No | `0` | モックアップの周囲の余白 (ピクセル、0-256) |
| shadowPreset | string | No | `"none"` | `none`、`subtle`、`medium`、または`dramatic` |
| outputFormat | string | No | `"png"` | `png`、`jpeg`、または`webp` |

組み込みテンプレート id: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

カスタムテンプレート:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notes {#notes}

- `designCorners` は、パディングとシャドウを適用した後の、デザインの 4 つの角 (左上、右上、右下、左下) の出力ピクセル位置を示します。
- custom の 4 つの角は、この順序で凸形になる必要があります。蝶ネクタイ型や凹形は 400 で拒否されます。
- マグカップと Tシャツのテンプレートは、軽い陰影のある平らな印刷領域を使用します。デザインはマグカップの曲面に沿って巻き付きません。
- `contain` では、デバイス画面のうち覆われていない部分は黒のままになり、印刷領域のうち覆われていない部分には製品が表示されます。
- 出力サイズはテンプレート (または独自のテンプレート画像) にパディングとシャドウを加えたものに従い、Resize と同じ出力制限が適用されます。
