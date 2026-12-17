---
description: "透過透視變形將設計圖放置到手機、筆記型電腦、海報、馬克杯或 T 恤範本上，或放置到您自己的範本圖片上。"
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: e6711b8d2f37
i18n_hash_version: 2
---

# Mockup Generator {#mockup-generator}

將設計圖放置到產品範本上。設計圖透過透視變形被扭曲到範本的螢幕或列印區域，然後與可選的陰影和背景合成。內建範本涵蓋手機、平板、筆記型電腦、顯示器、海報、馬克杯和 T 恤。自訂模式接受您自己的範本圖片以及列印區域的四個角。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

接受 multipart 表單資料，包含一個圖片檔案（設計圖）和一個 JSON `settings` 欄位。在自訂模式下，請傳送兩個圖片檔案：先是設計圖，再是您的範本圖片。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| template | string | 否 | `"iphone"` | 內建範本 id，或 `"custom"` |
| customCorners | array | 否 | 內縮 10% 的矩形 | 四個 `{x, y}` 點，每個值為 0-1，以範本圖片的比例表示，從左上角起依順時針排列。僅限自訂模式 |
| fit | string | 否 | `"cover"` | 設計圖如何填滿列印區域：`cover`、`contain` 或 `stretch` |
| backgroundType | string | 否 | `"transparent"` | `transparent`、`solid`、`linear-gradient` 或 `radial-gradient` |
| backgroundColor | string | 否 | `"#f3f4f6"` | 純色背景的十六進位顏色 |
| gradientStops | array | 否 | 紫色漸層 | 兩個或更多 `{color, position}` 色標（位置 0-100） |
| gradientAngle | number | 否 | `135` | 線性漸層角度（0-360） |
| padding | integer | 否 | `0` | 樣機四周的間距，單位為像素（0-256） |
| shadowPreset | string | 否 | `"none"` | `none`、`subtle`、`medium` 或 `dramatic` |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg` 或 `webp` |

內建範本 id： `iphone`、`iphone-dark`、`ipad`、`ipad-dark`、`macbook`、`macbook-dark`、`phone-tilted`、`monitor`、`poster-frame`、`poster-angled`、`mug`、`tshirt`。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

自訂範本：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notes {#notes}

- `designCorners` 給出設計圖四個角在輸出中的像素位置（左上、右上、右下、左下），已計入間距和陰影。
- 四個自訂角點必須依該順序構成凸形。蝴蝶結形（bow-tie）或凹形會被拒絕並傳回 400。
- 馬克杯和 T 恤範本使用帶有輕微明暗的平面列印區域。設計圖不會沿馬克杯的弧度包覆。
- 使用 `contain` 時，裝置螢幕上未被覆蓋的部分保持黑色，列印區域上未被覆蓋的部分則顯示產品。
- 輸出尺寸取決於範本（或您的範本圖片）加上間距和陰影，並受與 Resize 相同的輸出限制約束。
