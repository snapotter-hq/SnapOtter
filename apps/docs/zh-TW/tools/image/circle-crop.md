---
description: "將影像裁切為置中的圓形，並讓四角透明。"
i18n_source_hash: 790a646f9af2
i18n_provenance: human
i18n_output_hash: 1d9d65e7dfea
i18n_hash_version: 2
---

# 圓形裁切 {#circle-crop}

將影像裁切為置中的圓形，並讓四角透明。支援可調整的縮放、偏移、邊框及輸出尺寸。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/circle-crop`

接受包含影像檔案及 JSON `settings` 欄位的 multipart form data。

## 參數 {#parameters}

| 參數 | 型別 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| zoom | number | 否 | `1` | 縮放係數（1-5）；數值越高裁切越緊 |
| offsetX | number | 否 | `0.5` | 水平中心位置（0-1） |
| offsetY | number | 否 | `0.5` | 垂直中心位置（0-1） |
| borderWidth | integer | 否 | `0` | 邊框寬度，以像素為單位（0-200） |
| borderColor | string | 否 | `"#ffffff"` | 邊框十六進位色碼 |
| background | string | 否 | `"transparent"` | 四角填充：`"transparent"` 或十六進位色碼 |
| outputSize | integer | 否 | - | 最終方形尺寸，以像素為單位（16-16383）。輸出也受輸出像素上限限制。 |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/circle-crop \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"zoom": 1.2, "borderWidth": 4, "borderColor": "#333333"}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo_circle.png",
  "originalSize": 2450000,
  "processedSize": 185000
}
```

## 注意事項 {#notes}

- 靜態影像輸出為 PNG（`_circle.png`），多影格輸入則輸出為動態 WebP（`_circle.webp`）：兩者皆會保留透明四角的 8 位元 alpha 通道，而 WebP 同時保留所有動畫影格（副檔名依輸入的影格數而定）。
- 圓形會內接於影像較短的一邊。使用 `zoom` 裁切得更緊，並使用 `offsetX`/`offsetY` 移動可見區域。
- 當提供 `outputSize` 時，結果會在裁切後調整為該方形尺寸。
- HEIC、RAW、PSD 及 SVG 輸入會在處理前自動解碼。
