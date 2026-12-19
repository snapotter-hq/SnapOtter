---
description: "消去したい領域のマスクに従い、AIインペインティング（LaMa）で画像から不要なオブジェクトを削除します。"
i18n_source_hash: b286a8a48659
i18n_provenance: human
i18n_output_hash: 6eaf75d6f45a
i18n_hash_version: 2
---

# オブジェクト消去 {#object-eraser}

AIインペインティング（LaMaモデル）を使って画像から不要なオブジェクトを削除します。画像と、消去する領域を示すマスクを受け付けます。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/erase-object`

**処理:** 非同期（202を返し、SSE経由でステータスを取得するには `/api/v1/jobs/{jobId}/progress` をポーリング）

**モデルバンドル:** `object-eraser-colorize`（1〜2 GB）

## パラメータ {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| file | file | はい | - | ソース画像ファイル（multipart） |
| mask | file | はい | - | マスク画像（白 = 消去する領域、黒 = 保持）。フィールド名 `mask` でアップロードする必要があります |
| format | string | いいえ | `"auto"` | 出力形式: `auto`、`png`、`jpg`、`jpeg`、`webp`、`tiff`、`gif`、`avif`、`heic`、`heif`、`jxl` |
| quality | integer | いいえ | `95` | 出力品質（1〜100） |
| qualityMode | string | いいえ | `"fast"` | `fast` は LaMa を使用します。`hq` は Stable Diffusion 1.5 のインペインティングを使用し、`inpaint-hq` バンドル（5〜7 GB）が必要です |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/erase-object \
  -F "file=@photo.jpg" \
  -F "mask=@mask.png" \
  -F "format=png" \
  -F "quality=95"
```

## レスポンス {#response}

### 初回レスポンス（202 Accepted） {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 進捗（`/api/v1/jobs/{jobId}/progress` でのSSE） {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Inpainting...","percent":70}
```

### 最終結果（SSE経由） {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_erased.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 245000,
    "processedSize": 230000
  }
}
```

## 補足 {#notes}

- `object-eraser-colorize` モデルバンドル（1〜2 GB）のインストールが必要です。
- マスクはソース画像と同じ寸法でなければなりません。白いピクセルは消去する領域を示し、AIがそれらをもっともらしい内容で埋めます。
- デフォルトでは LaMa（Large Mask Inpainting）を使用します。
- `qualityMode=hq` は、まずマスクされた領域を周囲から埋め、次に Stable Diffusion 1.5 のインペインティングで仕上げます。`inpaint-hq` バンドルがない場合は、`code: "FEATURE_NOT_INSTALLED"` とともに `409` を返します。メモリ上限がモデルに足りない CPU ホストでは、実行前に `422` を返します。モデルの設定は [`SD15_INPAINT_*`](/ja/guide/configuration#env-sd15-inpaint-dir) 変数です。
- ブラウザでプレビューできない出力形式の場合、メイン出力と併せてWebPプレビューが生成されます。
- HEIC/HEIF、RAW、TGA、PSD、EXR、HDR の入力形式に自動デコードで対応します。
