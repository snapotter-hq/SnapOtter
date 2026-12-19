---
description: "画像に矢印、図形、テキストの吹き出し、ハイライト、ぼかし領域を描き込みます。"
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: 1b5cfaeb0714
i18n_hash_version: 2
---

# 画像に注釈を追加 {#annotate}

画像に矢印、四角形、円、直線、テキスト、フリーハンドの線、ハイライト、ぼかし領域で書き込みができます。起動するとすぐに描画キャンバスが開き、初期ツールは赤い矢印なので、スクリーンショットへの書き込みが数秒で終わります。

## キャンバスの使い方 {#using-the-canvas}

画像をアップロードし、ツールを選んで、画像上をドラッグして描画します。キャンバスは画像エディターの描画ステージを再利用しているため、適用するまでオブジェクトを編集できます。

| ツール | ショートカット | 描画内容 |
|------|----------|---------------|
| 矢印 | `A` | 押した位置から離した位置までの矢印 |
| 四角形 | `R` | 四角形 |
| 円 | `O` または `E` | 楕円。Shift を押したままにすると正円になります |
| 直線 | `L` | 直線。Shift を押したままにすると水平・垂直などにスナップします |
| テキスト | `T` | クリックして入力します |
| ペン | `D` | フリーハンドの線 |
| ハイライト | `H` | 半透明のマーカー線 |
| ぼかし | `B` | ぼかし領域。機密情報を隠すときに使います |
| 選択 | `V` | 配置済みのオブジェクトを選択、移動、サイズ変更します |

元に戻すは `Ctrl+Z`（macOS では `Cmd+Z`）、やり直しは `Ctrl+Shift+Z` または `Ctrl+Y` です。`Delete` または `Backspace` で選択中のオブジェクトを削除できます。テキスト欄に入力している間は、ショートカットは無視されます。

### パネルのコントロール {#panel-controls}

- **色:** スウォッチの列とカスタムカラーピッカー。初期値は赤（`#EF4444`）です。
- **塗りつぶし:** `Outline`、`Tint`、`Solid`。四角形と円で使えます。
- **線の太さ:** 線の太さ。初期値は 4 px です。
- **文字サイズ:** テキストツール用です。
- **ぼかしサイズ**と**ぼかし強さ:** ぼかしツール用です。
- **元に戻す**、**やり直す**、**選択を削除**、**すべてクリア**、**表示に合わせる**。
- **出力形式:** `Same as original`、PNG、JPEG、WebP、AVIF、TIFF。非可逆形式では**品質**スライダーを使えます。

**注釈を適用**は、注釈を 1 つ以上描画するまで無効のままです。

### 適用後 {#after-you-apply}

サーバーが元画像のフル解像度で注釈を描画し、結果は適用前後の比較表示で開きます。**設定を調整**をクリックすると、オブジェクトを残したままキャンバスに戻り、変更してもう一度適用できます。ツールを離れるとキャンバスはクリアされます。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/annotate`

画像の `file` と JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。さらにもう 1 つ `file` パートを送れます。画像の上に合成される透明な PNG です（[オーバーレイモード](#overlay-mode)を参照）。

## パラメーター {#parameters}

| パラメーター | 型 | 必須 | 既定値 | 説明 |
|-----------|------|----------|---------|-------------|
| annotations | array | いいえ | `[]` | 最大 200 件の注釈項目。順番に描画されます（下記参照） |
| format | string | いいえ | `"auto"` | `auto` は入力形式を維持します。それ以外は `png`、`jpeg`、`jpg`、`webp`、`avif`、`tiff` |
| quality | number | いいえ | `95` | 非可逆形式の出力品質（1〜100） |

### 注釈項目 {#annotation-items}

座標とサイズは元画像のピクセル単位です。

| フィールド | 型 | 既定値 | 説明 |
|-------|------|---------|-------------|
| type | string | - | 必須。`arrow`、`rect`、`ellipse`、`line`、`text`、`blur` |
| x, y | number | `0` | 左上の角（`arrow` と `line` では始点、`text` ではテキストの原点）。0〜50000 |
| width, height | number | `100` | 図形またはぼかし領域のサイズ。1〜50000 |
| x2, y2 | number | - | `arrow` と `line` の終点。省略した場合、終点は `x + width`、`y` になります |
| points | number[] | - | 座標のフラットなリスト。`arrow` と `line` では、先頭の 4 つの値（`x1, y1, x2, y2`）が他の位置フィールドより優先されます。最大 2000 個 |
| text | string | - | `text` 項目のテキスト。最大 1000 文字 |
| color | string | `"#EF4444"` | 線、矢印、テキストの色（16 進形式、`#RRGGBB`） |
| fill | string | - | `rect` と `ellipse` の塗りつぶし色。省略すると図形は枠線のみになります。矢印では矢じりだけに色が付きます |
| strokeWidth | number | `4` | 線の太さ（1〜100） |
| fontSize | number | `28` | テキストのサイズ（ピクセル、8〜300） |
| opacity | number | `1` | `0.05` から `1` |
| blurSigma | number | `12` | `blur` 項目のぼかし強さ（1〜100） |

## リクエスト例 {#example-request}

矢印、囲んだ領域、キャプションの例です。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

メールアドレスなどの領域をぼかす例です。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### オーバーレイモード {#overlay-mode}

2 つ目の `file` パートとして透明な PNG を送ると、独自の描画レイヤーを画像の上に合成できます。オーバーレイは画像サイズに引き伸ばされるため、画像と同じアスペクト比にしてください。Web キャンバスは、この方法で描画を送信しています。`annotations` と組み合わせることもできます。

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## 注意事項 {#notes}

- 項目は指定した順に描画されます。まずぼかし領域が元のピクセルに適用され、その上にほかの項目が描画されます。ぼかしが、その上に置いた矢印やテキストをぼかすことはありません。
- アニメーション GIF、WebP、APNG の入力はすべてのフレームが維持され、各フレームに同じ注釈が適用されます。
- テキストはサーバーの既定のサンセリフフォントを使い、画像の右端で折り返されます。大きくなりすぎるテキストは 400 で拒否されます。フォントサイズを小さくするか、テキストを短くしてください。
- ぼかしは出力ファイルでは不可逆です。覆われたピクセルは結果から復元できません。
- `format` を `auto` にすると、出力は入力形式と同じになります。HEIC、RAW、PSD、SVG の入力は処理前にデコードされます。
