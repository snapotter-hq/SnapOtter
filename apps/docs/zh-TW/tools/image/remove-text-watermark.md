---
description: "自動從圖片中擦除文字浮水印，可使用儲存為預設集的固定區域，或以 OCR 偵測文字，再以 LaMa 修補填補空缺。"
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: 8066e9959b21
i18n_hash_version: 2
---

# 移除文字浮水印 {#remove-text-watermark}

自動建立擦除遮罩，並以物件擦除所用的同一套 LaMa 修補填補。無須手動塗抹，因此可整批處理，也能透過 API 呼叫。

指定浮水印位置的方式有兩種，且可以合併使用：

- **固定區域。** 以圖片比例表示的矩形，例如右下角。同一個區域會隨各種相片尺寸縮放，因此一個儲存的預設集即可涵蓋浮水印位置固定的供應商。
- **偵測。** 由 OCR 找出文字，只擦除該文字。設定區域時，偵測會限制在區域內，避免誤傷畫面其他位置的產品標籤。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**處理方式：** 非同步（回傳 202，透過 SSE 輪詢 `/api/v1/jobs/{jobId}/progress` 取得狀態）

**模型套件：** `object-eraser-colorize`（1-2 GB），必要。`balanced` 與 `best` 偵測器另需 `ocr` 套件。`fast` 偵測器使用映像檔內建的 Tesseract。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| file | file | 是 | - | 圖片檔案（multipart） |
| regions | array | 否 | `[]` | 最多 8 個矩形 `{x, y, width, height}`，每個值為 0 到 1 之間的圖片比例，從左上角起算。除非開啟 `detect`，否則必須提供 |
| detect | boolean | 否 | `false` | `false` 依所繪製的區域擦除。`true` 以 OCR 找出文字並只擦除該文字，若有提供區域則限於區域內 |
| sensitivity | integer | 否 | `50` | 0-100。數值越高，也會擦除偵測器較不確定的文字。適用於會回報每個字詞信賴度的 `fast` 偵測器 |
| padding | integer | 否 | `20` | 0-100。擦除前，在每個文字框四邊加上其高度的百分比，以涵蓋柔化邊緣與反鋸齒 |
| detector | string | 否 | `"fast"` | `fast`、`balanced` 或 `best` |
| language | string | 否 | `"en"` | `auto`、`en`、`de`、`fr`、`es`、`zh`、`ja`、`ko` 或 `ar`。`fast` 支援 `en`、`de`、`fr`、`es`、`zh` 與 `ja` |
| outputFormat | string | 否 | `"png"` | `png`、`jpeg`、`webp` 或 `avif` |
| quality | integer | 否 | `95` | `jpeg`、`webp` 與 `avif` 的輸出品質（1-100）。PNG 一律為無損 |

## 範例請求 {#example-request}

每張相片右下角都有固定浮水印：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

偵測僅限於底部條帶：

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
```

## 回應 {#response}

### 初始回應（202 Accepted） {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### 最終結果（透過 SSE） {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## 預設集與批次 {#presets-and-batches}

在工具頁面上，**預設集**會以名稱儲存區域與其他所有設定。由於區域是圖片的比例，在一張相片上建立的預設集適用於任何其他尺寸。可加入多個檔案以批次執行，或從 n8n 等工作流程中逐檔呼叫此端點。

## 注意事項 {#notes}

- 需要 **object-eraser-colorize** 功能套件。若未安裝，會回傳 `409` 與代碼 `FEATURE_NOT_INSTALLED`。缺少 OCR 套件時，`balanced` 與 `best` 會回傳 `503`。
- 偵測不到任何文字時，圖片會原樣回傳，並在結果中附上 `warning`。
- 偵測到的文字方塊只要至少有一半面積位於區域內，就算在該區域內。跨越區域邊緣的字詞，大部分落在區域內時會被保留。
- 偵測會先讀取整張圖片一次，之後再依區域篩選。非常淡或高度風格化的浮水印可能被 OCR 漏掉，這類情況請降低敏感度門檻（調高 `sensitivity`）或改用固定區域。
- 動態 GIF、WebP、APNG 檔案與多頁 TIFF 會被拒絕，並回傳 `400` 與代碼 `MULTI_FRAME_UNSUPPORTED`。請先將檔案拆成個別圖片。
- 使用快速 LaMa 修補。物件擦除中的高品質擴散模式在此不提供。
