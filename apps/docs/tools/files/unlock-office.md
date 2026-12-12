---
description: Remove sheet and workbook protection from Office files, or decrypt a file with a known password.
---

# Unlock Office File {#unlock-office}

Remove sheet and workbook protection from an Excel file, or decrypt a .xlsx, .docx, or .pptx file when you know its password.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Accepts multipart form data with an Office file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Password to decrypt an encrypted file (1-256 characters) |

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

- Sheet and workbook protection is not encryption. Leave the password blank to remove it without a password.
- For a file encrypted with an open password, supply that password in the settings field.
- Only the protection elements are removed. Cell values, formulas, styles, and relationships stay as they were.
- A wrong password returns a 400 error and no output file.
- Legacy .xls, .doc, and .ppt files use a different binary format and are not supported.
