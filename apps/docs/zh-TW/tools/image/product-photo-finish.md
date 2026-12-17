---
description: "圍繞主體裁切攝影棚拍攝的產品照片並逐張提升曝光,裁切使用 AI 背景移除。"
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: f806c848e2b0
i18n_hash_version: 2
---

# Product Photo Finish {#product-photo-finish}

在攝影棚拍攝的產品照片中找出主體,依邊距圍繞主體裁切,並逐張提升曝光。它適用於在純色攝影棚背景上拍攝的一切照片:裁切會跟隨主體而不是背景,因此漸層背景、柔和陰影以及碰到畫面邊緣的道具都不會像 Smart Crop 的 Auto Trim 那樣造成干擾。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**處理方式:** 非同步(回傳 202,透過 SSE 輪詢 `/api/v1/jobs/{jobId}/progress` 取得狀態)

**模型套件:** `background-removal` (4-5 GB), 每張影像都需要

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| file | file | 是 | - | 影像檔案(multipart) |
| margin | integer | 否 | `6` | 主體周圍保留的空白,以主體尺寸的百分比計算,分攤到兩側(0-50)。預設每側保留 3%。意義與 Smart Crop 裁切模式中的邊距相同 |
| liftStrength | number | 否 | `1` | 曝光提升的倍數(0-2)。`0` 表示不改變曝光,`1` 為校準後的規則 |
| backdrop | string | 否 | `"keep"` | `keep` 在裁切結果中保留原背景。`color` 將主體合成到 `backgroundColor` 上 |
| backgroundColor | string | 否 | `"#ffffff"` | `backdrop` 為 `color` 時使用的六位十六進位色彩 |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg`、`webp` 或 `avif` |
| quality | integer | 否 | `95` | `jpeg`、`webp` 和 `avif` 的輸出品質(1-100)。PNG 一律為無損 |

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## 回應 {#response}

### 初始回應(202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 最終結果(透過 SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## 運作方式 {#how-it-works}

1. 背景移除會產生全解析度遮罩。包圍所有 alpha 不低於 40 的像素的方框即為主體。較柔和的像素(例如陰影)留在方框之外。
2. 方框依 `margin` 擴展並從原始照片中裁出,因此邊距是真實的背景,而不是填補出來的畫布。
3. 在縮小後的影像上量測邊緣中位數和中心平均亮度。
4. 在全解析度下套用伽瑪提亮:`g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`。暗色主體獲得最強的提亮,明亮的瓷器幾乎不變。`liftStrength` 用於縮放伽瑪偏離 1 的幅度。
5. 邊緣中位數低於 60 的背景會視為黑色,絕不提亮。會做一次小幅黑點拉動,幅度為到背景亮度的四分之一且不超過 20,讓黑色更深,同時保留少許灰階。
6. 當 `backdrop` 設為 `color` 時,主體會被合成到所選色彩上。

## 注意事項 {#notes}

- 需要 **background-removal** 功能套件。若未安裝,則回傳 `409`,代碼為 `FEATURE_NOT_INSTALLED`。
- 影像中找不到主體時,工作會因輸入錯誤而失敗。
- 動畫 GIF、WebP、APNG 以及多頁 TIFF 會被拒絕,回傳 `400` 和代碼 `MULTI_FRAME_UNSUPPORTED`,因為此工具一次只處理一張影像。請先把檔案拆成單獨的影像。
- 當輸出格式為 PNG 且 `backdrop` 為 `keep` 時,16 位元 PNG 或 TIFF 會維持 16 位元。使用純色背景,或輸出 JPEG、WebP、AVIF 時,結果為 8 位元。
- 除邊距、提升強度、背景和輸出格式之外,其他參數都依每張影像推導。預設值是依據一組手工修圖的攝影棚照片校準的,因此請透過 `liftStrength` 視需要調整。
