---
description: "加入帶有陰影與背景框的樣式化文字覆蓋。"
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: 8e090e4f6e70
i18n_hash_version: 2
---

# 文字覆蓋 {#text-overlay}

在影像上加入樣式化文字，並可選用陰影與半透明背景框。適用於照片上的標題、字幕或註解。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

接受包含影像檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 型別 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| text | string | 是 | - | 要覆蓋的文字。沒有固定長度上限；設定承載的大小是上限。 |
| fontSize | number | 否 | `48` | 字型大小（像素）（8 至 200） |
| color | string | 否 | `"#FFFFFF"` | 文字顏色，以十六進位格式表示（`#RRGGBB`） |
| position | string | 否 | `"bottom"` | 位置：`top`、`center`、`bottom`，或 `custom`（將文字放在 `x` 與 `y` 處） |
| x | number | 否 | `50` | 文字區塊的水平中心，以影像寬度的百分比表示（0 到 100）。僅在 `position` 為 `custom` 時使用 |
| y | number | 否 | `50` | 文字區塊的垂直中心，以影像高度的百分比表示（0 到 100）。僅在 `position` 為 `custom` 時使用 |
| wrap | boolean | 否 | `true` | 將長文字換行為多行 |
| maxWidth | number | 否 | `90` | 換行後每行的最大寬度，以影像寬度的百分比表示（10 到 100） |
| backgroundBox | boolean | 否 | `false` | 在文字後方顯示半透明背景矩形 |
| backgroundColor | string | 否 | `"#000000"` | 背景框顏色，以十六進位格式表示（`#RRGGBB`） |
| shadow | boolean | 否 | `true` | 在文字後方套用陰影 |

## 範例請求 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

放置在自訂位置，並換行至影像寬度的一半：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

搭配背景框：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## 注意事項 {#notes}

- 使用 `top`、`center` 或 `bottom` 時，文字會水平置中。`top` 與 `bottom` 與邊緣保持等於字型大小的邊距。
- 使用 `custom` 時，文字區塊以 `x` 與 `y` 為中心，並在容納得下時保持在影像內。
- 換行後的各行置中。單一個寬於 `maxWidth` 的詞會在字元之間斷開。
- 陰影使用 2px 偏移、3px 模糊，並以 70% 黑色不透明度呈現。
- 背景框以 70% 不透明度橫跨整個影像寬度，涵蓋文字區塊，並在上下各加上 0.4 倍字型大小的內距。
- 文字以伺服器的預設無襯線字型算繪。
- 動畫 GIF 與 WebP 輸入的每個影格都會加上文字。
- 算繪後任一邊超過 32767 像素的文字會被拒絕並回應 400。請使用較小的字型大小或較短的文字。
- 輸出格式與輸入格式相同。HEIC、RAW、PSD 與 SVG 輸入會在處理前自動解碼。
