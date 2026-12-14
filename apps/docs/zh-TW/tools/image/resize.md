---
description: "依像素、百分比、選定 DPI 下的實體尺寸或使用符合模式調整圖片大小。"
i18n_source_hash: e46d9f139a0b
i18n_provenance: human
i18n_output_hash: ef91746d4c35
i18n_hash_version: 2
---

# 調整影像大小 {#resize}

透過指定確切的像素尺寸、選定 DPI 下以公分、公釐或英吋為單位的實體尺寸、百分比縮放係數，或控制圖片如何符合目標尺寸的符合模式來調整圖片大小。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/resize`

接受 multipart 表單資料，包含一個圖片檔案與一個 JSON `settings` 欄位。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| width | number | 否 | - | 當 `unit` 為 `px` 時的目標寬度（像素，最大 16383），否則為所選單位下的實體尺寸 |
| height | number | 否 | - | 當 `unit` 為 `px` 時的目標高度（像素，最大 16383），否則為所選單位下的實體尺寸 |
| unit | string | 否 | `"px"` | `width` 和 `height` 的單位：`px`、`cm`、`mm` 或 `in`。實體單位會依 `dpi` 轉換為像素，且不能與 `percentage` 或 `preset` 組合使用 |
| dpi | integer | 否 | `300` | 用於轉換實體單位並寫入輸出的列印解析度，範圍 1 到 2400 |
| fit | string | 否 | `"contain"` | 圖片如何符合尺寸：`contain`、`cover`、`fill`、`inside`、`outside` |
| withoutEnlargement | boolean | 否 | `false` | 若圖片小於目標則避免放大 |
| percentage | number | 否 | - | 依百分比縮放（例如 50 表示縮至一半大小） |
| preset | string | 否 | - | 下方清單中的社群媒體畫布 ID。會設定寬度與高度，並把 `fit` 預設為 `cover`。 |
| background | string | 否 | - | `fit: "contain"` 時用於填充的六位數十六進位顏色（例如 `"#ffffff"`）。未設定時，支援 alpha 的格式保持透明，JPEG 以黑色填充。 |

必須至少提供 `width`、`height`、`percentage` 或 `preset` 其中之一。預設集已決定尺寸，因此不能與 `width`、`height` 或 `percentage` 一起傳送。

### 符合模式 {#fit-modes}

- **contain** - 調整大小以符合尺寸範圍內，並保留長寬比（可能留下空白區域）
- **cover** - 調整大小以覆蓋尺寸，並保留長寬比（可能裁切）
- **fill** - 拉伸至完全符合尺寸（忽略長寬比）
- **inside** - 類似 `contain`，但只縮小，絕不放大
- **outside** - 類似 `cover`，但只縮小，絕不放大

### 社群媒體預設 {#social-media-presets}

`preset` 指定一個平台畫布，並提供其精確的寬度與高度，因此你不必自己計算像素。只給預設時，會透過裁切來填滿畫布（`fit: "cover"`）。設定 `fit: "contain"` 則改為留邊（letterbox），並用 `background` 選擇填充顏色。API 會拒絕未知的預設 ID。

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

### 實體尺寸 {#physical-sizes}

將 `unit` 設為 `cm`、`mm` 或 `in`，即可將 `width` 和 `height` 作為列印尺寸而不是像素格線來指定。每一邊都會依 `dpi` 使用 `Math.round` 轉換為像素，因此 300 DPI 下的 3.5 公分為 413 px。只需指定一個維度，另一個維度會像像素模式一樣依來源圖片長寬比推導。

實體模式會將 16383 像素的邊長限制和總像素上限套用於轉換後的尺寸，而不是你送出的數值。它會把 DPI 寫入輸出的密度標籤，讓檔案以所需尺寸列印。`dpi` 預設為 300，接受 1 到 2400 的整數。

實體尺寸不能與 `percentage` 或 `preset` 組合使用。它也不適用於動畫 APNG、多頁 TIFF，以及無法儲存密度標籤的輸出格式（WebP、GIF、AVIF、JXL）。請先將檔案轉換為 PNG、JPEG 或 TIFF，或依像素調整大小。

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

依百分比調整大小：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

調整為列印尺寸：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 3.5, "unit": "cm", "dpi": 300}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## 注意事項 {#notes}

- 任一軸的最大尺寸為 16383 像素（Sharp/libvips 限制）。
- 輸出格式與輸入格式相符。HEIC、RAW、PSD 與 SVG 輸入會在處理前自動解碼。
- 調整大小前會自動套用 EXIF 方向。
- `withoutEnlargement` 旗標適用於批次處理，其中某些圖片可能已小於目標尺寸。
