---
description: "以原始解析度擷取 PDF 中內嵌的圖片。"
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: 659ac0984f88
i18n_hash_version: 2
---

# 從 PDF 擷取圖片 {#extract-pdf-images}

把 PDF 內部儲存的圖片物件匯出成獨立的圖片檔案，保持發行方內嵌時的解析度。這與[PDF 轉圖片](/zh-TW/tools/pdf/pdf-to-image)不同：那個工具依你選擇的 DPI 將整頁點陣化，而這個工具回傳原始圖片，不保留頁面版面。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

接受帶有 PDF 檔案與選用 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| pages | string | 否 | `"all"` | 要讀取的頁面：`all`，或像 `1-3, 5, 8-10` 這樣的清單 |
| minSize | integer | 否 | `0` | 略過比此像素數更窄或更矮的圖片（0-16383）。0 保留所有尺寸 |
| format | string | 否 | `"original"` | `original` 保留 PDF 中儲存的位元組。`png` 或 `jpg` 會重新編碼每張圖片 |

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## 說明 {#notes}

- 一張圖片在檔案中常常是多個圖片物件，因為柔軟遮罩（透明度）是第二個物件。遮罩會合併到圖片的 alpha 通道，所以每張可見圖片只輸出一次。
- 放在多個頁面上的同一張圖片只擷取一次。`duplicates` 計算被略過的重複次數。
- `original` 在位元組本身可用時保留發行方的資料。CMYK 串流、索引色、柔軟遮罩以及檢視器無法開啟的串流格式會解碼並寫成 PNG。
- 擷取到多張圖片時輸出為 ZIP。只有一張圖片時直接回傳該圖片檔案。
- 每張圖片上限為 1 億像素，一次執行在 1000 張圖片或 512 MB 圖片資料時停止。
- 此工具需要伺服器映像中的 PyMuPDF。官方映像已包含它；自訂建置缺少時 API 回傳 `503 ENGINE_UNAVAILABLE`。
