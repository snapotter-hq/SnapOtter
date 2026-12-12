---
description: "將 PDF 中的表格擷取到 Excel 活頁簿或 CSV 檔案。"
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: a9b02e69e243
i18n_hash_version: 2
---

# PDF 轉 Excel {#pdf-to-excel}

把 PDF 中的表格取到試算表裡。預設情況下，每個偵測到的表格都會成為 `.xlsx` 活頁簿中獨立的工作表，並以來源頁面命名（例如 `Page 3 Table 1`）。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

接受包含 PDF 檔案和 JSON `settings` 欄位的 multipart 表單資料。

## 參數 {#parameters}

| 參數 | 類型 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` 只擷取偵測到的表格。`text` 每頁一個工作表，每行文字一列。 |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` 傳回一個活頁簿，每個表格或頁面一個工作表。`csv` 在只有一個工作表時傳回單一 `.csv`，否則傳回每個工作表一個檔案的 `.zip`。 |
| `pages` | string | 所有頁面 | 要讀取的頁面，語法與其他頁面工具相同：`1-3, 5, 8-10`。`z` 表示最後一頁。 |

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## 說明 {#notes}

- 可接受的輸入格式：`.pdf`。
- 這是長時間執行的工具：單一檔案傳回 `202` 和 `jobId`，進度從 `/api/v1/jobs/{jobId}/progress` 推送。
- 表格偵測會讀取 PDF 在儲存格周圍繪製的線條。僅靠間距分隔的表格可能傳回合併或分割的儲存格，也可能完全找不到；`text` 模式是這類頁面的誠實退路。OCR 不屬於此工具，掃描頁面需要先經過 [PDF OCR](./ocr-pdf)。
- 儲存格以文字寫入，因此前導零和較長的帳號不會遺失。開啟檔案後，Excel 可能會提示轉換看似數值的儲存格。
- 使用 `csv` 輸出時，以 `=`、`+`、`-` 或 `@` 開頭的儲存格會在前面加上撇號，讓 Excel 和 LibreOffice 把它顯示為文字，而不是當作公式執行。`-3` 這類一般數字保持原樣。`xlsx` 輸出本來就把每個儲存格存為文字。
- 只有帶文字層且偵測到表格的頁面才會成為工作表。當每一頁都是掃描件時，請求會失敗並傳回提供 OCR 的 `NO_TEXT_LAYER` 422；當頁面有文字但沒有帶線條的表格時，會失敗並傳回指出 `text` 模式的 422。混合文件中被略過的頁面會計入 `scannedPages` 欄位。
- 回應中的 `sheets`、`tables` 和 `pages` 欄位說明擷取了多少內容。
