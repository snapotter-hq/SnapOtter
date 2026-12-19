---
description: "画像内のテキストウォーターマークを自動で消去します。プリセットとして保存した固定領域、または OCR によるテキスト検出で範囲を決め、LaMa インペインティングで穴を埋めます。"
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: a46fa92e4fb9
i18n_hash_version: 2
---

# テキストウォーターマーク除去 {#remove-text-watermark}

消去マスクを自動で作成し、オブジェクト消去と同じ LaMa インペインティングで埋めます。手作業で塗る必要がないため、バッチ全体にも API 経由でも実行できます。

ウォーターマークの位置は 2 通りの方法で指定でき、組み合わせることもできます。

- **固定領域。** 右下隅など、画像に対する割合で指定する矩形です。同じ領域がどのサイズの写真にも合わせて拡縮されるため、ウォーターマークがいつも同じ位置にある仕入先なら、保存した 1 つのプリセットで対応できます。
- **検出。** OCR がテキストを見つけ、そのテキストだけを消去します。領域を指定した場合、検出は領域の内側に限られるため、フレーム内の別の場所にある商品ラベルには影響しません。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**処理方式:** 非同期 (202 を返し、ステータスは SSE 経由で `/api/v1/jobs/{jobId}/progress` をポーリング)

**モデルバンドル:** `object-eraser-colorize` (1-2 GB)、必須。`balanced` と `best` の検出器には `ocr` パックも必要です。`fast` 検出器は、イメージに同梱の Tesseract を使用します。

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| file | file | はい | - | 画像ファイル (multipart) |
| regions | array | いいえ | `[]` | 最大 8 個の矩形 `{x, y, width, height}`。それぞれ左上を起点とした画像に対する 0 から 1 の割合です。`detect` がオンでない限り必須です |
| detect | boolean | いいえ | `false` | `false` は指定どおりに領域を消去します。`true` は OCR でテキストを検出してそのテキストだけを消去し、領域が指定されていればその内側で行います |
| sensitivity | integer | いいえ | `50` | 0-100。値が高いほど、検出器の確信度が低いテキストも消去します。単語ごとに信頼度を返す `fast` 検出器に適用されます |
| padding | integer | いいえ | `20` | 0-100。消去前に各テキストボックスの高さに対する割合で四辺に加える余白です。柔らかい縁やアンチエイリアスも覆われます |
| detector | string | いいえ | `"fast"` | `fast`、`balanced`、`best` |
| language | string | いいえ | `"en"` | `auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`ar`。`fast` は `en`、`de`、`fr`、`es`、`zh`、`ja` に対応します |
| outputFormat | string | いいえ | `"png"` | `png`、`jpeg`、`webp`、`avif` |
| quality | integer | いいえ | `95` | `jpeg`、`webp`、`avif` の出力品質 (1-100)。PNG は常にロスレスです |

## リクエスト例 {#example-request}

すべての写真の右下隅にある固定ウォーターマーク:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

下端の帯に限定した検出:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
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
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## プリセットとバッチ {#presets-and-batches}

ツールページの **プリセット** で、領域とその他すべての設定に名前を付けて保存できます。領域は画像に対する割合なので、ある写真で作成したプリセットは他のどのサイズにも合います。複数のファイルを追加してバッチとして実行するか、n8n などのワークフローからファイルごとにエンドポイントを呼び出してください。

## 注意事項 {#notes}

- **object-eraser-colorize** 機能バンドルが必要です。未インストールの場合は、コード `FEATURE_NOT_INSTALLED` とともに `409` を返します。OCR パックがない場合、`balanced` と `best` は `503` を返します。
- 検出でテキストが見つからない場合、画像は変更されないまま返され、結果に `warning` が含まれます。
- 検出されたボックスは、面積の半分以上が領域の内側にあるときに領域内とみなされます。領域の境界をまたぐ単語は、大部分が内側にあれば対象になります。
- 検出は画像全体を 1 回読み取り、その後で領域によって絞り込みます。非常に薄いウォーターマークや強く装飾されたウォーターマークは OCR で見逃されることがあるため、その場合は感度のしきい値を下げる (`sensitivity` を上げる) か、固定領域を使用してください。
- アニメーション GIF、WebP、APNG、およびマルチページ TIFF は、`400` とコード `MULTI_FRAME_UNSUPPORTED` で拒否されます。先にファイルを個別の画像に分割してください。
- 高速な LaMa インペインティングを使用します。オブジェクト消去の高品質拡散モードはここでは提供されていません。
