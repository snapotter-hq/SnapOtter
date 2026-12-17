---
description: Permanently remove text, or any area you draw, from a PDF (verified true redaction).
---

# Redact PDF {#redact-pdf}

Permanently remove specified text, or any region of a page you mark, from a PDF using verified true redaction. The redacted content is completely removed from the file, not just covered with a black box.

In the app, click **Draw areas** to open the pages and drag boxes over anything that has to go: text, images, scanned content, signatures. Drag a box to move it, or its corner to resize it. Marked areas apply to one file at a time.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Accepts multipart form data with a PDF file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| terms | string[] | One of `terms` or `areas` | `[]` | Text strings to redact (up to 50 terms, each up to 200 characters) |
| areas | object[] | One of `terms` or `areas` | `[]` | Regions to redact, up to 200. Each is `{page, x, y, w, h}`: `page` is 0-based, and `x`, `y`, `w`, `h` are fractions of the page as displayed (top-left origin, page rotation and crop box applied) |
| fill | string | No | `"black"` | Colour of the box left behind: `black` or `white` |
| caseSensitive | boolean | No | `false` | Whether term matching is case-sensitive |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Black out a region by position (here, a box near the top of page 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notes {#notes}

- Accepted input format: `.pdf`.
- This is a fast (synchronous) tool that returns the result directly.
- This performs true redaction: matched text is removed from the PDF content stream, not merely obscured visually.
- The `found` field in the response indicates how many term occurrences were redacted; `areas` is how many regions were applied.
- Text and image content under a region is removed: text in the area is deleted from the page and image pixels there are blanked. The result is re-opened and checked, and the request fails if any text in a region is still extractable.
- You can redact up to 50 terms and 200 areas in a single request. A request needs at least one of the two.
