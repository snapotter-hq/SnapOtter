---
description: Add text boxes, rectangles and lines anywhere on a PDF.
---

# Annotate PDF {#annotate-pdf}

Add new text, rectangles and lines to the pages of a PDF. In the app, click **Add text and shapes**, pick a tool, and drag on the page. Select an item to change its text, font, size, colour, fill or line width.

This tool adds new content only. Editing text that is already in the PDF is not supported. To remove existing text, use [Redact PDF](/tools/pdf/redact-pdf).

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Accepts multipart form data with a PDF file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| items | object[] | Yes | - | 1-200 items to draw. Each has a `kind` of `text`, `rect` or `line`, plus the placement fields below |

Every item carries a placement, using the same page fractions as [Sign PDF](/tools/pdf/sign-pdf):

| Field | Type | Description |
|-------|------|-------------|
| page | integer | Zero-based PDF page index |
| x, y | number | Top-left corner as fractions of the page as displayed (page rotation and crop box applied) |
| w, h | number | Width and height as fractions of the page |

Text items (`kind: "text"`):

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| text | string | - | Up to 2000 characters. Latin letters, digits and common punctuation only |
| fontSize | number | `12` | Size in points, 4-144. Text that would overflow its box shrinks until it fits |
| font | string | `"helv"` | `helv` (sans-serif), `tiro` (serif) or `cour` (monospace) |
| bold | boolean | `false` | Use the bold face |
| color | string | `"#000000"` | Hex colour |

Rectangle items (`kind: "rect"`): `color` (outline, default `#000000`), `fill` (hex colour or `null`, default `null`) and `strokeWidth` (points, 0-24, default `2`).

Line items (`kind: "line"`): `color`, `strokeWidth` (points, 0.25-24, default `2`) and `flip`. A line runs from the top-left corner of its box to the bottom-right; `flip: true` runs it from bottom-left to top-right.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notes {#notes}

- Accepted input format: `.pdf`.
- This is a fast (synchronous) tool that returns the result directly.
- Items are written into the page content, so they cannot be edited afterwards in a PDF viewer.
- Text uses the standard PDF fonts, so nothing depends on fonts installed on the server. Characters outside the Latin range are rejected with a 400.
- Rotated pages and pages with an offset crop box are handled: placements are fractions of the page as a viewer shows it.
