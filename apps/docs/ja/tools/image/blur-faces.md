---
description: "AI 顔検出で画像内の顔を自動検出してぼかし、プライバシー保護と GDPR に準拠した匿名化を行います。"
i18n_source_hash: b20c3adb62e6
i18n_provenance: machine
i18n_output_hash: 225da64aafdc
i18n_hash_version: 2
---

# 顔と個人情報のぼかし {#face-pii-blur}

AI 対応の顔検出 (MediaPipe) を使用して、画像内の顔を自動検出してぼかします。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/image/blur-faces`

**処理:** 非同期 (202 を返し、SSE でステータスを `/api/v1/jobs/{jobId}/progress` からポーリング)

**モデルバンドル:** `face-detection` (30 ～ 60 MB)

## パラメーター {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| file | file | はい | - | 画像ファイル (マルチパート) |
| blurRadius | number | いいえ | `30` | 検出された顔に適用するぼかし半径 (1 ～ 100) |
| sensitivity | number | いいえ | `0.5` | 顔検出の感度 (0 ～ 1)。値が低いほど、より高い信頼度で検出する顔が少なくなります |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/blur-faces \
  -F "file=@group-photo.jpg" \
  -F 'settings={"blurRadius":40,"sensitivity":0.3}'
```

## レスポンス {#response}

### 初期レスポンス（202 Accepted） {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 進捗（`/api/v1/jobs/{jobId}/progress` の SSE） {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Detecting faces...","percent":40}
```

### 最終結果（SSE 経由） {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/group-photo_blurred.jpg",
    "originalSize": 450000,
    "processedSize": 420000,
    "facesDetected": 3,
    "faces": [
      {"x": 100, "y": 50, "w": 80, "h": 80},
      {"x": 300, "y": 60, "w": 75, "h": 75},
      {"x": 500, "y": 55, "w": 85, "h": 85}
    ]
  }
}
```

### 顔が検出されない場合 {#no-faces-detected}

顔が見つからない場合、結果に警告が含まれます:

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "facesDetected": 0,
    "warning": "No faces detected in this image. Try increasing detection sensitivity."
  }
}
```

## 注意事項 {#notes}

- `face-detection` モデルバンドルのインストールが必要です (30 ～ 60 MB)。
- 出力形式は入力形式に自動的に一致します。
- `faces` 配列には、検出された各顔のバウンディングボックス座標 (x、y、width、height) が含まれます。
- 部分的に隠れている顔を含め、より多くの顔を検出するには `sensitivity` を上げてください (1.0 に近づける)。
- HEIC/HEIF、RAW、TGA、PSD、EXR、HDR の入力形式を自動デコードでサポートします。
