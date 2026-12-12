---
description: "從 Office 檔案中移除工作表和活頁簿保護，或用已知密碼解密檔案。"
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 8d82c646d6da
i18n_hash_version: 2
---

# 解鎖 Office 檔案 {#unlock-office}

從 Excel 檔案中移除工作表和活頁簿保護，或在知道密碼時解密 .xlsx、.docx 或 .pptx 檔案。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

接受包含 Office 檔案和 JSON 欄位的 multipart 表單資料 `settings` 。

## Parameters {#parameters}

| 參數 | 類型 | 必填 | 預設值 | 說明 |
|-----------|------|----------|---------|-------------|
| password | string | No | - | 用於解密加密檔案的密碼（1-256 個字元） |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- 工作表和活頁簿保護不是加密。將密碼留空即可在沒有密碼的情況下移除保護。
- 對於使用開啟密碼加密的檔案，請在設定欄位中輸入該密碼。
- 只會移除保護元素。儲存格值、公式、樣式和關聯都保持不變。
- 密碼錯誤會傳回 400 錯誤，且不產生輸出檔案。
- 舊版 .xls、.doc 和 .ppt 檔案使用不同的二進位格式，暫不支援。
