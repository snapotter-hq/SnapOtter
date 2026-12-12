---
description: "署名をインクの範囲に切り抜き、正確なピクセルサイズに調整し、KB の上限内に収めます。"
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: 1c7d5a731804
i18n_hash_version: 2
---

# フォーム用の署名 {#signature-for-forms}

署名の写真やスキャンを、オンラインフォーム向けにきれいで適切なサイズの画像に変換します。このツールはスキャンをしきい値処理でインクと紙に分け、余白を切り取り、インクを指定したボックスに収め、結果をサイズ上限以下に圧縮します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

画像ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメーター {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | 署名ボックスの幅（ピクセル） |
| height | integer | No | `60` | 署名ボックスの高さ（ピクセル） |
| background | string | No | `"white"` | `white` は不透明な白い背景を保ちます。`transparent` はインクだけを残し、出力を PNG に固定します |
| format | string | No | `"png"` | `png` または `jpeg`。透明な背景では常に PNG が返されます |
| maxSizeKb | number | No | `10` | ツールが返してよい最大ファイルサイズ（KB、1 KB = 1000 バイト、最大 10240） |
| threshold | integer | No | `180` | 1 から 254 までの切り分け値。これより暗いピクセルはインクとして扱われます |

### ツールの処理内容 {#what-the-tool-does}

- 透明部分を白で塗りつぶし、画像をグレースケールに変換して、`threshold` でしきい値処理します。
- インクの範囲を見つけ、周囲の紙を切り取ります。
- 切り取ったインクを、引き伸ばさずに `width` x `height` のボックスに収めるため、アスペクト比は保たれます。ボックスの残りは白または透明のままです。
- ボックスを縮小せずに、結果を `maxSizeKb` 以下に圧縮します。

## リクエスト例 {#example-request}

140 x 60 のボックスに収めた、10 KB 未満の透明 PNG:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## レスポンス例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` は、出力に収める前のインクの範囲を示します。
- `formatChanged` は、JPEG のリクエストが透明な背景のために PNG に上書きされた場合に `true` になります。

## 補足 {#notes}

- `threshold` で十分に暗いピクセルがない場合、リクエストは `NO_SIGNATURE_INK` で失敗します。しきい値を上げるか、より濃いスキャンをアップロードしてください。
- ボックスを縮小しないと `maxSizeKb` 以下に収まらない場合、リクエストは `TARGET_SIZE_UNREACHABLE` で失敗します。`maxSizeKb` を上げるか、より小さいボックスを使ってください。
- `jpeg` リクエストに `background: "transparent"` を指定すると、PNG が返され、`formatChanged` が `true` に設定されます。
