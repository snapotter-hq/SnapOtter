---
description: "PDFに埋め込まれた画像を元の解像度で抽出します。"
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: b0d41813150e
i18n_hash_version: 2
---

# PDFから画像を抽出 {#extract-pdf-images}

PDFの内部に保存された画像オブジェクトを、発行者が埋め込んだ解像度のまま個別の画像ファイルとして取り出します。[PDFから画像へ](/ja/tools/pdf/pdf-to-image)とは異なります。あちらは指定したDPIでページ全体をラスタライズし、こちらは元の画像を返してページのレイアウトは残しません。

## APIエンドポイント {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

PDFファイルと任意のJSON `settings` フィールドを含むmultipartフォームデータを受け付けます。

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | 既定値 | 説明 |
|-----------|------|----------|---------|-------------|
| pages | string | いいえ | `"all"` | 読み取るページ: `all`、または `1-3, 5, 8-10` のようなリスト |
| minSize | integer | いいえ | `0` | このピクセル数より幅または高さが小さい画像を除外します（0-16383）。0 はすべてのサイズを保持します |
| format | string | いいえ | `"original"` | `original` はPDFに保存されたバイト列を保持します。`png` または `jpg` はすべての画像を再エンコードします |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## 注意 {#notes}

- 1枚の画像がファイル内では複数の画像オブジェクトになっていることがよくあります。ソフトマスク（透過）が2つ目のオブジェクトだからです。マスクは画像のアルファチャンネルに統合されるため、見えている画像は1枚ずつ出力されます。
- 複数のページに配置された画像は1回だけ抽出されます。`duplicates` はスキップした重複を数えます。
- `original` は、そのままで使える場合は発行者のバイト列を保持します。CMYKストリーム、インデックスカラー、ソフトマスク、ビューアで開けないストリーム形式はデコードしてPNGとして書き出します。
- 複数の画像を抽出した場合、出力はZIPになります。画像が1枚だけならその画像ファイルとして返ります。
- 各画像は100メガピクセルまでで、1回の実行は1000枚または512 MBの画像データで停止します。
- このツールはサーバーイメージにPyMuPDFを必要とします。公式イメージには含まれており、独自ビルドで省かれている場合APIは `503 ENGINE_UNAVAILABLE` を返します。
