---
description: "動画クリップをアニメーション AVIF 画像に変換します。"
i18n_source_hash: 824c23e5d184
i18n_provenance: machine
i18n_output_hash: 2d9f8d495da6
i18n_hash_version: 2
---

# 動画を AVIF に変換 {#video-to-avif}

動画クリップを、フレームレート、幅、品質、クリップ範囲を設定できるアニメーション AVIF 画像に変換します。

## API エンドポイント {#api-endpoint}

`POST /api/v1/tools/video/video-to-avif`

動画ファイルと JSON の `settings` フィールドを含む multipart フォームデータを受け付けます。

## パラメーター {#parameters}

| パラメータ | 型 | 必須 | デフォルト | 説明 |
|-----------|------|----------|---------|-------------|
| fps | integer | いいえ | `12` | 出力フレームレート（1-30） |
| width | integer | いいえ | `480` | 出力の幅（ピクセル単位、64-1280）。高さは比例してスケーリングされます |
| startS | number | いいえ | `0` | クリップの開始位置（秒単位） |
| durationS | number | いいえ | `5` | クリップの長さ（秒単位、最大 60） |
| quality | integer | いいえ | `50` | AVIF の品質（1-100） |
| loop | boolean | いいえ | `true` | アニメーションをループします |

## リクエスト例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-to-avif \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"fps": 15, "width": 640, "durationS": 4}'
```

## レスポンス例 {#example-response}

AV1 のエンコードは GIF や WebP より時間がかかるため、このツールは通常 `202` とジョブを返し、その進捗は SSE で `/api/v1/jobs/{jobId}/progress` から追跡します。短いクリップは同期待機時間内に完了し、結果を直接返すことがあります：

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.avif",
  "originalSize": 12500000,
  "processedSize": 900000
}
```

## 注意事項 {#notes}

- アニメーション AVIF はロイヤリティフリーで、同じ画質ならアニメーション WebP や GIF より通常小さくなります。
- 現行のブラウザはアニメーション AVIF を再生できます。デスクトップの画像ビューアの中には最初のフレームしか表示しないものもあります。
- 音声トラックは削除されます。
