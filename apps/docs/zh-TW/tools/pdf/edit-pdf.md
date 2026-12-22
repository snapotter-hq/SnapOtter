---
description: "在瀏覽器或透過 API 編輯 PDF：修改文字、加註解、填寫表單、簽署、塗黑與重新排列頁面。"
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: b2f2abcca7db
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

完整的 PDF 編輯器。在網頁應用程式中，它位於 `/pdf-editor`，涵蓋編輯既有文字、新增文字與圖片、註解與留言、填寫與建立表單、視覺簽章與憑證簽章、塗黑、頁面管理、書籤、中繼資料、頁首、頁尾、Bates 編號、浮水印、匯出選項，以及比較兩份 PDF。所有功能、鍵盤快速鍵與限制，請見 [PDF Editor 指南](/zh-TW/guide/pdf-editor)。

每次儲存都由伺服器根據編輯文件建立，因此下載的 PDF 絕不會來自瀏覽器。

## API 端點 {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

接受 multipart 表單資料。這是自訂路由：編輯內容放在 `ops` JSON 欄位中，而非標準的 `settings` 欄位。

## 參數 {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|------|------|------|--------|------|
| ops | JSON 字串或檔案部分 | 是 | - | 編輯文件（版本 1）。超過 1 MB 時，請以檔案部分傳送 |
| sessionId | string | `sessionId` 或 `file` 擇一 | - | 以 `POST /api/v1/tools/pdf/edit-pdf/session` 建立的編輯器工作階段 |
| file | file | `sessionId` 或 `file` 擇一 | - | 用於一次性編輯的 PDF，不需工作階段。需要加入圖片、PDF 或憑證的編輯，必須使用工作階段 |
| password | string | 否 | - | 加密的 `file` 的開啟密碼 |
| clientJobId | string | 否 | - | 用於透過 SSE 追蹤進度的選用 ID |
| fileId | string | 否 | - | 用於儲存編輯結果的選用檔案庫 ID |
| saveMode | string | 否 | - | `new` 或 `overwrite`，搭配 `fileId` 使用 |

工作階段路由、完整的編輯文件結構描述與範例，請見 [REST API 參考](/zh-TW/api/rest#pdf-editor)。

## 請求範例 {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## 回應範例 {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

若儲存無法在同步等待時間內完成，會回傳 `202`，並附帶 `jobId` 與 `progressUrl`。請連線到 `/api/v1/jobs/<jobId>/progress`，並從完成結果中讀取相同的欄位。

## 注意事項 {#notes}

- 接受的輸入格式：`.pdf`。
- `warnings` 列出儲存時無法完全做到的事項，例如字型退回，或被編輯作廢的既有數位簽章。每一項都有 `code`、與其相關的 `objectId` 以及一則訊息。
- 限制（頁數、物件、編輯文件大小、新增檔案、開啟的工作階段）來自 [設定](/zh-TW/guide/configuration#processing-limits) 中的 `PDF_EDITOR_*` 變數。
