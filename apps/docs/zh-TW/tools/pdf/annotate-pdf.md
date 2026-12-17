---
description: "在 PDF 的任何位置新增文字方塊、矩形和線條。"
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: 546691712cf1
i18n_hash_version: 2
---

# 註解 PDF {#annotate-pdf}

在 PDF 的頁面上新增文字、矩形和線條。在應用程式中，點選 **新增文字和形狀**，選擇一項工具，然後在頁面上拖曳。選取某個項目即可修改其文字、字型、字級、顏色、填色或線寬。

此工具只會新增內容，不支援編輯 PDF 中既有的文字。若要移除既有文字，請使用 [塗黑 PDF](/zh-TW/tools/pdf/redact-pdf)。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

接受包含一個 PDF 檔案和一個 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| items | object[] | 是 | - | 要繪製的 1-200 個項目。每個項目的 `kind` 為 `text`、`rect` 或 `line`，另有下方的放置欄位 |

每個項目都帶有放置資訊，使用與 [簽署 PDF](/zh-TW/tools/pdf/sign-pdf) 相同的頁面比例：

| 欄位 | 類型 | 說明 |
|-------|------|-------------|
| page | integer | 從零開始的 PDF 頁面索引 |
| x, y | number | 左上角，依頁面顯示效果計算的比例（已套用頁面旋轉和裁切框） |
| w, h | number | 寬度和高度，依頁面的比例 |

文字項目（`kind: "text"`）：

| 欄位 | 類型 | 預設值 | 說明 |
|-------|------|---------|-------------|
| text | string | - | 最多 2000 個字元。僅限拉丁字母、數字和常見標點 |
| fontSize | number | `12` | 字級，單位為點，4-144。超出方塊的文字會縮小直到放得下 |
| font | string | `"helv"` | `helv`（無襯線）、`tiro`（襯線）或 `cour`（等寬） |
| bold | boolean | `false` | 使用粗體 |
| color | string | `"#000000"` | 十六進位顏色 |

矩形項目（`kind: "rect"`）：`color`（外框，預設 `#000000`）、`fill`（十六進位顏色或 `null`，預設 `null`）和 `strokeWidth`（單位為點，0-24，預設 `2`）。

線條項目（`kind: "line"`）：`color`、`strokeWidth`（單位為點，0.25-24，預設 `2`）和 `flip`。線條從其方塊的左上角延伸到右下角；`flip: true` 則使其從左下角延伸到右上角。

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## 備註 {#notes}

- 接受的輸入格式：`.pdf`。
- 這是快速（同步）工具，直接回傳結果。
- 項目會寫入頁面內容，因此之後無法在 PDF 檢視器中編輯。
- 文字使用標準 PDF 字型，因此不依賴伺服器上安裝的字型。拉丁範圍之外的字元會被拒絕並回傳 400。
- 支援旋轉的頁面和裁切框有位移的頁面：放置資訊是檢視器所顯示頁面的比例。
