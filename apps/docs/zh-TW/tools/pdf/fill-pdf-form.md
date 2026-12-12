---
description: "填寫 PDF 的表單欄位並扁平化結果。"
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: 08d13953adb6
i18n_hash_version: 2
---

# 填寫 PDF 表單 {#fill-pdf-form}

在 PDF 的 AcroForm 欄位中輸入值，並預設將值烘焙到頁面中，讓下載的檔案不再是可編輯表單。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

接受包含 PDF 檔案與 JSON `settings` 欄位的 multipart 表單資料。

## Parameters {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| fields | object | 否 | `{}` | 欄位名稱對應值。鍵是表單的 AcroForm 欄位名稱，每個最多 500 個字元，對應表最多包含 200 個項目。 |
| flatten | boolean | 否 | `true` | 將填寫後的控件烘焙到頁面內容中。設為 `false` 可保留可編輯表單。 |

### 欄位類型 {#field-values}

| 欄位類型 | 值 |
|------------|-------|
| 文字與多行文字 | 字串，最多 20,000 個字元 |
| 核取方塊 | 布林值（`true` 表示勾選） |
| 選項按鈕群組 | 表示所選選項名稱的字串，例如 `"Yes"` |
| 下拉式方塊 | 表示所選選項名稱的字串 |
| 清單方塊 | 字串，或多選清單的字串陣列（最多 100 個值，每個最多 2,000 個字元） |

名稱來自 PDF 本身。多個控件共用的名稱會處理整個群組：選項按鈕群組會採用你所命名其啟用狀態的選項，多個頁面上重複的欄位會在每一頁填寫。文件標示為唯讀的欄位會保持不變，並列在 `readOnly` 中。請求的名稱在文件中沒有對應控件時，會列在 `unmatched` 中。簽名欄位無法輸入，因此請求的簽名欄位名會被忽略並回報為不相符。

上傳 PDF 時，Web 應用程式讀取相同的名稱：它會顯示所有欄位、將唯讀欄位保持為停用狀態、略過簽名，並將可編輯的值以 `fields` 傳送。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- 接受的輸入格式：`.pdf`。
- 這是快速（同步）工具，會直接傳回結果。
- `flatten` 預設為 `true`。烘焙後的值仍以靜態文字顯示，輸出中沒有互動式欄位。使用 `flatten: false` 時，值在 PDF 檢視器中仍可編輯。
- `filled` 計算請求設定的欄位名稱數量。`unmatched` 與 `readOnly` 列出未寫入的請求名稱。
- XFA 表單是另一種格式，無法在此填寫；請求會以 `XFA_FORM_UNSUPPORTED` 失敗。
- 沒有可填寫欄位的 PDF，包括沒有文字層的掃描檔，會以 `NO_FORM_FIELDS` 失敗。
- 填寫需要 PyMuPDF。未安裝時，請求會以 `ENGINE_UNAVAILABLE` (503) 失敗。
