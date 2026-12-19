---
description: "將簽名裁切到墨跡範圍，設定精確的像素框大小，並把檔案控制在 KB 上限以內。"
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: ae5fb1a4eecb
i18n_hash_version: 2
---

# 表單簽名 {#signature-for-forms}

將簽名的照片或掃描檔變成適合線上表單的、乾淨且尺寸正確的影像。此工具會以閾值把掃描檔分成墨跡與紙張，裁掉空白邊距，把墨跡放進你選定的框內，並將結果壓縮到大小上限以內。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

接受包含影像檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | 簽名框的寬度，單位為像素 |
| height | integer | No | `60` | 簽名框的高度，單位為像素 |
| background | string | No | `"white"` | `white` 保留不透明的白色背景；`transparent` 只保留墨跡並強制輸出 PNG |
| format | string | No | `"png"` | `png` 或 `jpeg`。透明背景一律回傳 PNG |
| maxSizeKb | number | No | `10` | 工具可回傳的最大檔案大小，單位為 KB（1 KB = 1000 位元組），最大 10240 |
| threshold | integer | No | `180` | 1 到 254 之間的分界值。比它更暗的像素會視為墨跡 |

### 工具的處理過程 {#what-the-tool-does}

- 將透明部分鋪到白色上，把影像轉換為灰階，並以 `threshold` 為閾值進行二值化。
- 找出墨跡範圍，並裁掉周圍的紙張。
- 在不拉伸的前提下，把裁切後的墨跡放進 `width` x `height` 的框內，因此長寬比維持不變。框內其餘部分保持白色或透明。
- 在不縮小框的情況下，把結果壓縮到 `maxSizeKb` 以內。

## 請求範例 {#example-request}

140 x 60 框中的透明 PNG，小於 10 KB：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` 回報墨跡放入輸出之前的範圍。
- 當 JPEG 請求因透明背景被改為 PNG 時，`formatChanged` 為 `true`。

## 注意事項 {#notes}

- 如果在 `threshold` 下沒有任何像素夠暗，請求會以 `NO_SIGNATURE_INK` 失敗。請調高閾值，或上傳更深的掃描檔。
- 如果不縮小框就無法壓到 `maxSizeKb` 以內，請求會以 `TARGET_SIZE_UNREACHABLE` 失敗。請調高 `maxSizeKb`，或使用更小的框。
- `jpeg` 請求如果帶有 `background: "transparent"`，會回傳 PNG，並把 `formatChanged` 設為 `true`。
