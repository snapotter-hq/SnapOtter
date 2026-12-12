---
description: "透過品質控制或依目標檔案大小縮小影片檔案大小。"
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: 1a18475943e4
i18n_hash_version: 2
---

# Compress Video {#compress-video}

使用可設定的壓縮強度與可選的降低解析度來縮小影片檔案大小，或壓縮至目標檔案大小，讓結果符合上傳限制。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

接受包含一個影片檔案和一個 JSON `settings` 欄位的 multipart form data。這是一個非同步端點，它會立即回傳 `202 Accepted`，進度則透過 SSE 於 `GET /api/v1/jobs/{jobId}/progress` 串流傳送。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| mode | string | No | `"quality"` | 壓縮模式：`quality` 或 `targetSize` |
| quality | string | No | `"balanced"` | 壓縮強度：`light`、`balanced`、`strong`。模式為 `quality` 時使用 |
| resolution | string | No | `"original"` | 輸出解析度：`original`、`1080p`、`720p`、`480p` |
| targetSizeKb | number | No | - | 目標檔案大小（KB）（1 KB = 1000 位元組）。模式為 `targetSize` 時必填 |

## Example Request {#example-request}

依品質等級與解析度壓縮：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

壓縮至 10 MB 目標：

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notes {#notes}

- `light` 預設會保留接近原始的品質。`strong` 預設則會積極縮小檔案大小，代價是視覺保真度。
- 縮小解析度（例如從 4K 降到 720p）會與壓縮相互疊加，達到顯著的體積縮減。
- 在工作完成之前，可透過 SSE 於 `GET /api/v1/jobs/{jobId}/progress` 取得進度更新。
- 在 `targetSize` 模式下，工具會依目標與偵測到的影片長度計算影片位元率，扣除音軌所佔部分，並編碼為 H.264 MP4。工具會測量結果，若檔案仍超過目標，則以較低位元率重試一次；此時工作結果會附加 `targetKb` 與 `targetMet: true`。
- 目標模式一律寫入 H.264 MP4。`quality` 會被忽略，`resolution` 仍然生效。
- 網頁介面提供 Discord（10 MB）、WhatsApp（16 MB）與電子郵件（25 MB）預設，分別傳送 10000、16000 與 25000 的 `targetSizeKb`。
- 小到無法容納可觀看畫面的目標會以 `TARGET_SIZE_EXCEEDED` 拒絕，而不是回傳投影片。無法偵測長度的影片會以 `MEDIA_UNDECODABLE` 失敗。
