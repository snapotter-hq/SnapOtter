---
description: "ドロップシャドウと背景ボックスを備えたスタイル付きテキストオーバーレイを追加します。"
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 2a9e26970b72
i18n_hash_version: 2
---

# Text Overlay {#text-overlay}

画像に、オプションのドロップシャドウと半透明の背景ボックスを備えたスタイル付きテキストを追加します。写真のタイトル、キャプション、注釈に適しています。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

画像ファイルとJSON形式の`settings`フィールドを含むmultipartフォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| text | string | Yes | - | オーバーレイするテキスト。固定の長さ上限はありません。設定ペイロードのサイズが上限です。 |
| fontSize | number | No | `48` | フォントサイズ（ピクセル、8〜200） |
| color | string | No | `"#FFFFFF"` | テキストの色（16進形式、`#RRGGBB`） |
| position | string | No | `"bottom"` | 配置: `top`、`center`、`bottom`、またはテキストを `x` と `y` に置く `custom` |
| x | number | No | `50` | テキストブロックの水平方向の中心。画像の幅に対する割合（0〜100）。`position` が `custom` の場合のみ使用されます |
| y | number | No | `50` | テキストブロックの垂直方向の中心。画像の高さに対する割合（0〜100）。`position` が `custom` の場合のみ使用されます |
| wrap | boolean | No | `true` | 長いテキストを複数行に折り返します |
| maxWidth | number | No | `90` | 折り返した行の最大幅。画像の幅に対する割合（10〜100） |
| backgroundBox | boolean | No | `false` | テキストの背後に半透明の背景矩形を表示します |
| backgroundColor | string | No | `"#000000"` | 背景ボックスの色（16進形式、`#RRGGBB`） |
| shadow | boolean | No | `true` | テキストの背後にドロップシャドウを適用します |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

カスタム位置に配置し、画像の幅の半分で折り返す例:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

背景ボックス付き:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notes {#notes}

- `top`、`center`、`bottom` では、テキストは水平方向に中央揃えされます。`top` と `bottom` では、端からフォントサイズと同じ余白が保たれます。
- `custom` では、ブロックは `x` と `y` を中心に配置され、収まる場合は画像の内側に保たれます。
- 折り返された行は中央揃えされます。`maxWidth` より幅の広い 1 つの単語は、文字の間で分割されます。
- ドロップシャドウは、2pxのオフセットと3pxのぼかしを、70%の黒の不透明度で使用します。
- 背景ボックスは画像の全幅にわたり不透明度70%で表示され、テキストブロックと、その上下にフォントサイズの0.4倍の余白を加えた範囲を覆います。
- テキストはサーバーのデフォルトのsans-serifフォントでレンダリングされます。
- アニメーションGIFとWebPの入力では、すべてのフレームにテキストが入ります。
- 一辺が32767ピクセルを超えてレンダリングされることになるテキストは、400で拒否されます。フォントサイズを小さくするか、テキストを短くしてください。
- 出力フォーマットは入力フォーマットに一致します。HEIC、RAW、PSD、SVGの入力は処理前に自動的にデコードされます。
