---
description: "内蔵の Tesseract またはオプションの高精度 RapidOCR ランタイムを使用して、スキャンされた PDF からテキストをローカルに抽出します。"
i18n_source_hash: 9eaea1789626
i18n_provenance: human
i18n_output_hash: f2a5cdfce640
i18n_hash_version: 2
---

# PDF OCR {#pdf-ocr}

PDF を外部サービスに送信せずに、スキャンした PDF ドキュメントからページごとにテキストを抽出します。組み込みの `fast` 層は、Tesseract を使用します。オプションの `balanced` 層と `best` 層は、固定された PP-OCR ONNX モデルで RapidOCR を使用します。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/ocr-pdf`

PDF ファイルと、任意の JSON `settings` フィールドを含む multipart フォームデータを受け付けます。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| file | file | はい | - | PDF ファイル (マルチパート)、最大 512 の MiB エンコード。オペレータのアップロード制限の下限は引き続き適用されます |
| quality | string | いいえ | 動的 | OCR 品質レベル: `fast`、`balanced`、または `best` |
| language | string | No | `"auto"` | ドキュメントの言語: `auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko`、`ar`. Fast は `ko` と `ar` に対応していません。 |
| pages | string | No | `"all"` | ページ選択。例: `"all"`、`"1-3"`、`"1,3,5"` |
| enhance | boolean | いいえ | ティアに依存 | 認識前に局所的なコントラストを改善します。高速ではそれを直接適用します。 Balanced および Best は、調整されたスコアによって結果が改善された場合にのみバリアントを保持します。デフォルトは、`best` の場合は `true`、`fast`/`balanced` の場合は `false` です。 |
| outputFormat | string | いいえ | `"text"` | 出力形式: `text` はプレーンテキストの文字起こしを返します (`.txt`)。`pdf` は選択したページを、透明なテキストレイヤー付きの検索可能な PDF として返します (`.pdf`)。`pdf` はすべてのティアで動作します。`balanced` と `best` にはテキストレイヤーをサポートする精度重視の OCR パックが必要です |
| engine | string | いいえ | - | 非推奨の互換性エイリアス。代わりに `quality` を使用してください。 `tesseract` は `fast` にマップされます。従来の `paddleocr` 値は `balanced` にマップされますが、PaddlePaddle はロードされません |

`quality` と `engine` を省略すると、SnapOtter は `best`、`balanced`、`fast` の順で利用可能な最上位の層を選びます。韓国語とアラビア語では `fast` を選択せず、`best`、次に `balanced` を使用し、どちらもなければ高精度ランタイムのインストールまたは互換性エラーを返します。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/ocr-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@scanned.pdf" \
  -F 'settings={"quality": "best", "language": "en", "pages": "1-5", "enhance": true}'
```

テキストの代わりに検索可能な PDF を取得するには、`outputFormat` を `pdf` に設定します。この例では組み込みの `fast` ティアを使用します:

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/ocr-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@scanned.pdf" \
  -F 'settings={"quality": "fast", "language": "en", "outputFormat": "pdf"}'
```

## Example Response {#example-response}

`202 Accepted` を返します。進捗は `/api/v1/jobs/{jobId}/progress` の SSE で追跡できます。

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- 受け付ける入力形式: `.pdf`。
- `fast` が組み込まれており、公式イメージに約 25 個の MiB を追加します。 `balanced` および `best` には、オプションの正確な OCR パックが必要です (ターゲットに応じて、約 208 ～ 234 の MiB をダウンロードし、409 ～ 488 の MiB をインストールします)。
- 高速 OCR は `auto`、`en`、`de`、`es`、`fr`、`zh`、`ja` に対応しますが、韓国語 (`ko`) とアラビア語 (`ar`) には対応しません。 韓国語とアラビア語には高精度 OCR パックと `balanced` または `best` が必要です。
- アキュレート パックは、Linux amd64 および arm64 をサポートし、NVIDIA ホストを含​​む CPU 上で ONNX Runtime を使用します。 非対応システムでは明示的な互換性エラーを返し、暗黙に fast へ切り替えません。
- 明示的に要求された層がサイレントにダウングレードされることはありません。 `balanced` または `best` が使用できない場合、API は、`409` (`FEATURE_NOT_INSTALLED`) / `501` (`FEATURE_INCOMPATIBLE`) を返します。 韓国語またはアラビア語で fast または旧 `tesseract` エイリアスを指定すると、キュー投入前に `FEATURE_INCOMPATIBLE` と `fast-korean-unsupported`/`fast-arabic-unsupported` で拒否されます。
- `outputFormat: "pdf"` はすべてのティアで動作します。`balanced` と `best` にはテキストレイヤーをサポートする精度重視の OCR パックが必要です。対応前にビルドされたパックの場合、API はジョブをキューに入れる前に `501`（`FEATURE_INCOMPATIBLE`、互換性理由 `ocr-pack-update-required`）を返し、Settings > AI Features でパックを更新すれば解決します。検索可能な PDF には選択したページのみが含まれ、合計サイズの上限は 64 MiB です。
- PDF ページは、OCR の前に高解像度でラスタライズされます。 `best` は、より高精度の中型 PP-OCRv6 モデルを実行し、方向と拡張のバリアントをスコア付けして、速度を犠牲にして認識を向上させます。
- `auto` 言語設定により、サポートされているスクリプト セット全体での認識が可能になります。明示的なヒントにより、既知のドキュメント言語の結果を向上させることができます。
- 範囲指定（`"1-3"`）、カンマ区切りのリスト（`"1,3,5"`）、または全ページを対象とする `"all"` を使って特定のページを対象にできます。
- リクエストは最大 `MAX_OCR_PDF_PAGES` ページを処理できます (デフォルトは 50、ページ制限をなくすにはサーバー変数を 0 に設定します)。ラスター化されたスクラッチ データは 512 MiB に制限され、集計 UTF-8 OCR 応答は 1,000,000 バイトに制限されます。制限を超えるジョブは部分的なテキストを返さずに失敗します。
- すでに選択可能なテキストを含む PDF については、代わりに高速な [PDF to Text](./pdf-to-text) ツールの使用を検討してください。
