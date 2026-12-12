---
description: "將 Word 文件轉換為 Markdown，圖片保留在 media 資料夾中。"
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: bb4508bc6cff
i18n_hash_version: 2
---

# Word 轉 Markdown {#word-to-markdown}

把 Word 文件（DOCX）轉換成可以放進 wiki、文件站或 Git 儲存庫的 Markdown。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

接受帶 `.docx` 文件的 multipart 表單資料。

## Parameters {#parameters}

此工具沒有可設定的參數。上傳 Word 文件即可取得 Markdown。

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## 你會得到什麼 {#what-you-get-back}

不含圖片的文件會以單一 `.md` 檔案回傳。含圖片的文件會以 `.zip` 回傳，內含 `<name>.md` 和 `media/` 資料夾。Markdown 中的圖片連結是相對路徑，請把資料夾放在檔案旁邊。

標題、清單、粗體、斜體、連結、程式碼區塊和表格都會轉換為 Markdown。轉換在伺服器上由 Pandoc 完成。

## Notes {#notes}

- 支援的輸入格式：`.docx`。
- 損毀或無法讀取的 DOCX 會以 `400` 和錯誤碼 `DOCUMENT_UNREADABLE` 拒絕，而不是回傳空檔案。
- 反方向可以用 [Markdown 轉 Word](./markdown-to-docx) 讀取 `.md` 檔案。
- [PDF 轉 Markdown](../pdf/pdf-to-markdown) 對 PDF 做同樣的工作。
