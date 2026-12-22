---
description: Edit a PDF in the browser or through the API: change text, annotate, fill forms, sign, redact and rearrange pages.
---

# PDF Editor {#edit-pdf}

A full PDF editor. In the web app it opens at `/pdf-editor` and covers editing existing text, adding text and images, annotations and comments, form filling and form building, visual and certificate signatures, redaction, page management, bookmarks, metadata, headers, footers, Bates numbers, watermarks, export options and comparing two PDFs. See the [PDF Editor guide](/guide/pdf-editor) for every feature, the keyboard shortcuts and the limits.

Every save is built on the server from an edit document, so the downloaded PDF never comes from the browser.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Accepts multipart form data. This is a custom route: the edits go in an `ops` JSON field instead of the standard `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| ops | JSON string or file part | Yes | - | The edit document (version 1). Send it as a file part when it is over 1 MB |
| sessionId | string | One of `sessionId` or `file` | - | An editor session created with `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | file | One of `sessionId` or `file` | - | A PDF for a one-off edit, with no session. Edits that need added images, PDFs or certificates need a session |
| password | string | No | - | Open password of an encrypted `file` |
| clientJobId | string | No | - | Optional ID for progress tracking via SSE |
| fileId | string | No | - | Optional file library ID to save the edited result to |
| saveMode | string | No | - | `new` or `overwrite`, used with `fileId` |

The session routes, the full edit document schema and an example are in the [REST API reference](/api/rest#pdf-editor).

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Example Response {#example-response}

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

A save that can't finish inside the synchronous wait window returns `202` with a `jobId` and `progressUrl`. Connect to `/api/v1/jobs/<jobId>/progress` and read the same fields from the completion result.

## Notes {#notes}

- Accepted input format: `.pdf`.
- `warnings` lists things the save couldn't do exactly, such as a font fallback or an existing digital signature that the edits invalidate. Each has a `code`, the `objectId` it concerns and a message.
- Limits (pages, objects, edit document size, added files, open sessions) come from the `PDF_EDITOR_*` variables in [Configuration](/guide/configuration#processing-limits).
