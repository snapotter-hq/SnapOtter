---
description: Convert a Word document to Markdown, with images kept in a media folder.
---

# Word to Markdown {#word-to-markdown}

Turn a Word document (DOCX) into Markdown you can keep in a wiki, a docs site, or a Git repo.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Accepts multipart form data with a `.docx` file.

## Parameters {#parameters}

This tool has no configurable parameters. Upload a Word document and get Markdown back.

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

## What you get back {#what-you-get-back}

A document with no images comes back as a single `.md` file. A document with images comes back as a `.zip` holding `<name>.md` and a `media/` folder. The image links in the Markdown are relative, so keep the folder beside the file.

Headings, lists, bold, italic, links, code blocks and tables come through as Markdown. Conversion runs on the server in Pandoc.

## Notes {#notes}

- Accepted input format: `.docx`.
- A corrupt or unreadable DOCX is rejected with the code `DOCUMENT_UNREADABLE` and a `400` instead of returning an empty file.
- For the round trip, [Markdown to Word](./markdown-to-docx) reads `.md` files.
- [PDF to Markdown](../pdf/pdf-to-markdown) does the same job for PDFs.
