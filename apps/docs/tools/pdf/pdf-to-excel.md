---
description: Extract a PDF's tables into an Excel workbook or CSV files.
---

# PDF to Excel {#pdf-to-excel}

Pull the tables out of a PDF into a spreadsheet. By default each detected table becomes its own sheet in one `.xlsx` workbook, named after the page it came from (for example `Page 3 Table 1`).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Accepts multipart form data with a PDF file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extracts detected tables only. `text` writes one sheet per page with one row per text line. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` returns one workbook with one sheet per table or page. `csv` returns a single `.csv` when there is one sheet, and a `.zip` of one file per sheet otherwise. |
| `pages` | string | every page | Pages to read, in the same syntax as the other page tools: `1-3, 5, 8-10`. `z` is the last page. |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Example Response {#example-response}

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

## Notes {#notes}

- Accepted input format: `.pdf`.
- This is a long-running tool: a single file returns `202` with a `jobId`, and progress streams from `/api/v1/jobs/{jobId}/progress`.
- Table detection reads the ruling lines a PDF draws around cells. A table separated only by whitespace can come back with merged or split cells, or not at all; `text` mode is the honest fallback for those pages. OCR is not part of this tool, so a scanned page has to go through [PDF OCR](./ocr-pdf) first.
- Cells are written as text, so leading zeros and long account numbers survive. Excel may offer to convert numeric-looking cells after the file opens.
- With `csv` output, a cell that starts with `=`, `+`, `-` or `@` is written with a leading apostrophe, so Excel and LibreOffice show it as text instead of running it as a formula. Plain numbers such as `-3` are left as they are. The `xlsx` output stores every cell as text already.
- Only pages with a text layer and detected tables become sheets. When every page is a scan the request fails with a `NO_TEXT_LAYER` 422 that offers OCR, and when the pages have text but no ruled tables it fails with a 422 naming `text` mode. Pages that were skipped in a mixed document are counted in the `scannedPages` field.
- The response's `sheets`, `tables` and `pages` fields say how much was extracted.
