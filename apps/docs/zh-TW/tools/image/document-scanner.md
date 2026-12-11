---
description: "在相片中找出頁面邊緣、校正透視，並將頁面儲存為平整的掃描檔。"
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: c827a79d1b3a
i18n_hash_version: 2
---

# 掃描文件 {#document-scanner}

將以手機拍攝的頁面相片轉換為平整的掃描檔。此工具會找出頁面邊緣、消除透視變形，並將頁面以端正的矩形傳回。你也可以自行設定頁面的四個角。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

接受包含影像檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| corners | array | 否 | - | 頁面的四個角。每個角是一個物件 `{ "x": number, "y": number }`，數值範圍為 0 到 100，代表佔畫面的百分比。未設定 `corners` 時，工具會自動找出頁面邊緣 |
| mode | string | 否 | `"color"` | 輸出色彩：`color`、`grayscale` 或 `black-white` |
| maxDimension | integer | 否 | `2400` | 掃描檔最長邊的像素數（400-6000）。較小的頁面會維持原尺寸 |

### 模式 {#modes}

| 模式 | 結果 |
|------|--------|
| `color` | 保留相片的色彩 |
| `grayscale` | 將頁面轉換為灰階 |
| `black-white` | 將每個像素轉換為黑色或白色。工具會依據頁面計算分界點，因此在灰色或黃色背景上文字也能保持清晰 |

## 範例請求 {#example-request}

自動找出頁面邊緣：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

自行設定頁面的四個角，以佔畫面的百分比表示：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## 範例回應 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` 與 `height` 是掃描檔的尺寸，單位為像素。
- 工具找到頁面邊緣時，`detected` 為 `true`。工具未找到頁面邊緣時，以及你設定了 `corners` 時，此值為 `false`。
- `corners` 是工具實際使用的四個角，順序為左上、右上、右下、左下。這些值是 0 到 1 之間的畫面比例，而非百分比。若要再次將其作為 `corners` 設定使用，請將每個值乘以 100。

## 備註 {#notes}

- 當頁面位於亮度不同的素色背景前時，自動偵測效果最佳，例如放在深色桌面上的白紙。
- 工具未找到頁面邊緣時，會使用整個畫面。請求不會失敗，且 `detected` 為 `false`。若要獲得更好的結果，請自行設定 `corners`。
- 四個角可以任意順序提供。工具會將其依左上、右上、右下、左下的順序排列。
- 四個角必須是不同的點，且必須構成凸多邊形。每個邊至少須為畫面的 2%，且該形狀必須涵蓋至少 2% 的畫面。否則請求會失敗並傳回 `400` 錯誤。
- 輸出尺寸取決於相片中的頁面邊緣。工具會縮小掃描檔，直到其最長邊不超過 `maxDimension`。工具不會放大掃描檔。
- 若掃描檔的像素數超過 [`MAX_RESIZE_OUTPUT_PIXELS`](/zh-TW/guide/configuration#env-max-resize-output-pixels)，請求會失敗並傳回 `400` 錯誤。
- 偵測前會先套用 EXIF 方向資訊，因此角的座標值對應的是轉正後的相片。
- 透明區域會變成白色。輸出格式與輸入格式相同。
