---
description: "使用 Real-ESRGAN 將影片放大 2 倍或 4 倍，逐幀處理並保留原始音訊。"
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: b5c12a4ebfb5
i18n_hash_version: 2
---

# 影片放大 {#upscale-video}

將影片放大到原尺寸的 2 倍或 4 倍。每一幀都會經過與[影像放大](/zh-TW/tools/image/upscale)工具相同的 Real-ESRGAN 模型，影片依原始影格率重新合成，並原樣複製原始音訊。需要 GPU。

## 需求 {#requirements}

- 透過 設定 > AI 功能 安裝的 Upscale & Enhance AI 功能。
- AI 邊車可使用的 NVIDIA GPU。在僅有 CPU 的伺服器上，此工具會拒絕啟動（HTTP 400），而不是開始一個每個片段要花數小時的工作。網頁會在上傳前說明這一點。影像放大工具在 CPU 上仍可使用。
- 影片放大一律在伺服器自己的邊車上執行，從不使用[遠端 AI 工作節點](/zh-TW/guide/configuration)。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

接受包含影片檔案和 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 型別 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| scale | number | 否 | `2` | 放大倍率，`2` 或 `4` |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## 限制 {#limits}

每項限制都是一個環境變數，設為 `0` 即可關閉該限制。

| 變數 | 預設值 | 限制對象 |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | 片段時長（秒） |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | 解碼後的總影格數 |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | 每個輸出影格的寬乘高（約 4K） |

超出限制的片段會在工作開始前回傳 400。工作執行期間，影格會以 PNG 檔案的形式存放在磁碟上，因此調高這些限制時請考量暫存目錄的可用磁碟空間。`MAX_VIDEO_DURATION_S` 與工作逾時仍然有效。

## 說明 {#notes}

- 輸出保留來源的容器和影格率。所有音訊串流都不經重新編碼直接複製，因此同步不會偏移。字幕串流和資料串流不會保留。
- 輸出為 8 位元 H.264（或容器的原生編碼）。HDR 和 10 位元來源會輸出為 8 位元 SDR。
- 進度按影格回報。模型每個片段載入一次，已預熱的邊車會保持載入狀態供下一個片段使用。
- 無法讀取影格率的來源會回傳 400。
