---
description: "設定或查看影像的列印解析度（DPI）。"
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: a0cb5c7c941a
i18n_hash_version: 2
---

# 設定影像 DPI {#image-dpi}

設定影像中儲存的列印解析度，或對像素重新取樣，讓影像在新的解析度下維持相同的實體尺寸。回應也會回報檔案在變更前所帶有的密度。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

接受包含影像檔案與 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| dpi | integer | No | `300` | 列印解析度，單位為每英寸點數（1-2400） |
| mode | string | No | `"metadataOnly"` | `metadataOnly` 只變更標籤；`resample` 會縮放像素，讓列印尺寸維持不變 |

### 模式 {#modes}

- `metadataOnly` 會寫入新的密度標籤，不更動任何像素。列印尺寸會改變，像素數量不變。
- `resample` 會縮放像素，讓實體尺寸在新的解析度下維持不變。如果輸入沒有密度資訊，就沒有可保留的實體尺寸，因此工具只寫入標籤，不重新取樣。

標記為 72 DPI 的 3000 x 2000 JPEG 列印出來是 41.7 x 27.8 英寸。將它重新取樣到 300 DPI 需要 12,500 x 8,333 像素，超過 67,108,864 像素的上限，所以實用的方向是調低解析度。將該檔案重新取樣到 36 DPI 會得到 1,500 x 1,000 像素，列印尺寸維持不變。

PNG、JPEG 和 TIFF 會儲存密度。WebP、GIF、AVIF 和 JXL 會默默捨棄該值，因此工具會以 `DPI_UNSUPPORTED_FORMAT` 拒絕它們。

多頁 TIFF 在 `metadataOnly` 模式下會保留每一頁。多頁檔案不支援 `resample`，因為密度標籤是全域的，請求會以 `INVALID_SETTINGS` 失敗。

動畫 APNG 會被拒絕，因為變更其密度會把動畫壓平成單一影格。請先將它轉換為靜態 PNG。

## 請求範例 {#example-request}

將標籤設為 300 DPI，不更動像素：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` 為 `null`，表示輸入沒有帶有密度。
- `resampled` 為 `true`，僅當 `mode` 為 `resample` 且像素已被縮放時才會如此。

## 注意事項 {#notes}

- `metadataOnly` 是安全的預設值：它不會改變像素，也不會重新壓縮影像。
- 重新取樣同樣遵守單邊 16,383 像素的限制與輸出像素上限，縮放後的影像只要超過其中任何一個，就會以 `RESULT_TOO_LARGE` 失敗。
- 最大密度為 2400 DPI。
- 輸出維持輸入的格式。
